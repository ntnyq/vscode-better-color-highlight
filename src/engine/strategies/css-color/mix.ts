import { mapChannels } from '../../../shared/color/map-channels'
import { isNonEmptyString, isMember } from '../../../shared/guards'
import { splitTopLevel, clamp } from './arguments'
import { parsePercentage, COMPONENT_REGEX } from './components'
import {
  type CssColorValue,
  type CssColorSpace,
  createCssColor,
  convertCssColor,
  isPolarColorSpace,
  type ColorChannels,
  type MissingColorComponents,
  getHueChannelIndex,
  normalizeHue,
} from './space'

/**
 * Direction or arc used to interpolate hue in a polar color space.
 */
type HueInterpolationMethod = 'decreasing' | 'increasing' | 'longer' | 'shorter'

/**
 * One color-mix() input before distributing omitted percentages.
 */
interface MixItem {
  /**
   * Parsed color with its original space and missing components.
   */
  readonly color: CssColorValue

  /**
   * Explicit weight from 0 to 100, omitted when the input shares the remaining
   * weight.
   */
  readonly percentage?: number
}

/**
 * Color-mix input after assigning omitted weights and normalizing the total.
 */
interface WeightedColor {
  /**
   * Color to interpolate with the other weighted inputs.
   */
  readonly color: CssColorValue

  /**
   * Fraction of the total weight on the 0–1 scale.
   */
  readonly percentage: number
}

/**
 * Color spaces accepted for color-mix() interpolation.
 */
const PREDEFINED_COLOR_SPACES: ReadonlySet<CssColorSpace> = new Set([
  'a98-rgb',
  'display-p3',
  'display-p3-linear',
  'hsl',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'prophoto-rgb',
  'rec2020',
  'srgb',
  'srgb-linear',
  'xyz-d50',
  'xyz-d65',
])

/**
 * Resolve color-mix() items in the requested space with weighted alpha.
 */
export function parseColorMixFunction(
  args: string,
  depth: number,
  parseNested: NestedParser,
): CssColorValue | null {
  const parts = splitTopLevel(args, ',').map(part => part.trim())

  if (parts.some(part => !part)) {
    return null
  }

  const interpolation = parseInterpolationMethod(parts[0])
  const itemParts = interpolation ? parts.slice(1) : parts
  const space = interpolationSpace(interpolation)
  const hueMethod = interpolation?.hueMethod ?? 'shorter'

  if (itemParts.length < 2) {
    return null
  }

  const items = itemParts.map(item =>
    parseMixItem(item, depth + 1, parseNested),
  )

  if (!items.every(item => item !== null)) {
    return null
  }

  const weighted = normalizeMixPercentages(items)

  if (!weighted) {
    return null
  }

  if (weighted.items.length === 0) {
    return createCssColor(space, [0, 0, 0], 0)
  }

  let result = convertCssColor(weighted.items[0].color, space)
  let combinedPercentage = weighted.items[0].percentage

  for (const item of weighted.items.slice(1)) {
    const nextCombined = combinedPercentage + item.percentage

    result = interpolateColors(
      result,
      convertCssColor(item.color, space),
      item.percentage / nextCombined,
      hueMethod,
    )
    combinedPercentage = nextCombined
  }

  return {
    ...result,
    alpha: result.alpha * weighted.alphaMultiplier,
  }
}

function interpolationSpace(
  interpolation: {
    readonly hueMethod: HueInterpolationMethod
    readonly space: CssColorSpace
  } | null,
) {
  return interpolation?.space ?? 'oklab'
}

/**
 * Parse a supported interpolation space and optional polar hue method.
 */
function parseInterpolationMethod(source: string): {
  readonly hueMethod: HueInterpolationMethod
  readonly space: CssColorSpace
} | null {
  const match = source.match(
    /^(?:in)\s+(?<space>[\w-]+)(?:\s+(?<method>shorter|longer|increasing|decreasing)\s+hue)?$/iu,
  )
  const rawSpace = match?.groups?.space.toLowerCase()

  if (!isNonEmptyString(rawSpace)) {
    return null
  }

  const space = rawSpace === 'xyz' ? 'xyz-d65' : rawSpace

  if (!isMember(PREDEFINED_COLOR_SPACES, space)) {
    return null
  }

  const hueMethod = readHueMethod(match)

  if (invalidHueSpace(match, space)) {
    return null
  }

  if (!isHueMethod(hueMethod)) {
    return null
  }

  return {
    hueMethod,
    space,
  }
}

function invalidHueSpace(match: RegExpMatchArray | null, space: CssColorSpace) {
  return isNonEmptyString(match?.groups?.method) && !isPolarColorSpace(space)
}

function isHueMethod(hueMethod: string): hueMethod is HueInterpolationMethod {
  return !(
    hueMethod !== 'shorter' &&
    hueMethod !== 'longer' &&
    hueMethod !== 'increasing' &&
    hueMethod !== 'decreasing'
  )
}

function readHueMethod(match: RegExpMatchArray | null) {
  return (match?.groups?.method ?? 'shorter').toLowerCase()
}

/**
 * Parse a mix color with an optional leading or trailing percentage.
 */
function parseMixItem(
  source: string,
  depth: number,
  parseNested: NestedParser,
): MixItem | null {
  const parts = splitTopLevel(source, 'whitespace')

  if (parts.length === 0 || parts.length > 2) {
    return null
  }

  let colorSource = parts[0]
  let percentageSource: string | undefined

  if (parts.length === 2) {
    if (parsePercentage(parts[0], false)) {
      percentageSource = parts[0]
      colorSource = parts[1]
    } else {
      percentageSource = parts[1]
    }
  }

  const color = parseNested(colorSource, depth)

  if (!color) {
    return null
  }

  if (!isNonEmptyString(percentageSource)) {
    return {
      color,
    }
  }

  const percentage = parsePercentage(percentageSource, false)?.value

  if (
    percentage === undefined ||
    invalidPercentage(percentage, percentageSource)
  ) {
    return null
  }

  // Numeric functions clamp at the outer percentage boundary; literals must
  // already lie within the grammar's [0, 100] range.
  return {
    color,
    percentage: clamp(percentage, 0, 1) * 100,
  }
}

function invalidPercentage(percentage: number, percentageSource: string) {
  return (
    COMPONENT_REGEX.test(percentageSource) && (percentage < 0 || percentage > 1)
  )
}

/**
 * Distribute omitted mix weights and compute normalized weights and alpha.
 */
function normalizeMixPercentages(items: readonly MixItem[]): {
  readonly alphaMultiplier: number
  readonly items: readonly WeightedColor[]
} | null {
  const specifiedTotal = items.reduce(
    (total, item) => total + (item.percentage ?? 0),
    0,
  )
  const omittedCount = items.filter(
    item => item.percentage === undefined,
  ).length
  const omittedPercentage =
    omittedCount > 0 ? (100 - specifiedTotal) / omittedCount : 0

  if (omittedPercentage < 0) {
    return null
  }

  const percentages = items.map(item => item.percentage ?? omittedPercentage)
  const total = percentages.reduce((sum, percentage) => sum + percentage, 0)

  if (total === 0) {
    return {
      alphaMultiplier: 0,
      items: [],
    }
  }

  const alphaMultiplier = Math.min(total / 100, 1)

  return {
    alphaMultiplier,
    items: items
      .map((item, index) => ({
        color: item.color,
        percentage: percentages[index] / total,
      }))
      .filter(item => item.percentage > 0),
  }
}

/**
 * Interpolate colors with missing-component carryover and premultiplied alpha.
 */
function interpolateColors(
  first: CssColorValue,
  second: CssColorValue,
  progress: number,
  hueMethod: HueInterpolationMethod,
): CssColorValue {
  const firstChannels = [...first.channels] as ColorChannels
  const secondChannels = [...second.channels] as ColorChannels
  const firstMissing = [...first.missing] as MissingColorComponents
  const secondMissing = [...second.missing] as MissingColorComponents
  let firstAlpha = first.alpha
  let secondAlpha = second.alpha

  for (let index = 0; index < 3; index++) {
    if (needsFirstChannel(firstMissing, index, secondMissing)) {
      firstChannels[index] = secondChannels[index]
      firstMissing[index] = false
    } else if (secondMissing[index] && !firstMissing[index]) {
      secondChannels[index] = firstChannels[index]
      secondMissing[index] = false
    }
  }

  if (firstMissing[3] && !secondMissing[3]) {
    firstAlpha = secondAlpha
    firstMissing[3] = false
  } else if (secondMissing[3] && !firstMissing[3]) {
    secondAlpha = firstAlpha
    secondMissing[3] = false
  }

  const hueIndex = getHueChannelIndex(first.space)

  const alpha = interpolate(firstAlpha, secondAlpha, progress)
  const channels = mapChannels(firstChannels, (firstChannel, index) => {
    if (index === hueIndex) {
      return interpolateHue(
        firstChannel,
        secondChannels[index],
        progress,
        hueMethod,
      )
    }

    const premultiplied = interpolate(
      firstChannel * firstAlpha,
      secondChannels[index] * secondAlpha,
      progress,
    )

    return alpha === 0 ? premultiplied : premultiplied / alpha
  })

  return createCssColor(
    first.space,
    channels,
    alpha,
    missingChannels(firstMissing, secondMissing),
  )
}

function needsFirstChannel(
  firstMissing: MissingColorComponents,
  index: number,
  secondMissing: MissingColorComponents,
) {
  return firstMissing[index] && !secondMissing[index]
}

function missingChannels(
  firstMissing: MissingColorComponents,
  secondMissing: MissingColorComponents,
): MissingColorComponents | undefined {
  return [
    firstMissing[0] && secondMissing[0],
    firstMissing[1] && secondMissing[1],
    firstMissing[2] && secondMissing[2],
    firstMissing[3] && secondMissing[3],
  ]
}

/** Choose the angular path without modifying either source color. */
function interpolateHue(
  start: number,
  end: number,
  progress: number,
  method: HueInterpolationMethod,
) {
  const difference = end - start
  let first = start
  let second = end

  switch (method) {
    case 'shorter':
      if (difference > 180) {
        first += 360
      } else if (difference < -180) {
        second += 360
      }

      break
    case 'longer':
      return interpolateLongHue(first, second, progress)
    case 'increasing':
      if (second < first) {
        second += 360
      }

      break
    case 'decreasing':
      if (first < second) {
        first += 360
      }

      break
  }

  return normalizeHue(interpolate(first, second, progress))
}

/**
 * Linearly interpolate between two channel values.
 */
function interpolate(first: number, second: number, progress: number): number {
  return first + (second - first) * progress
}

type NestedParser = (source: string, depth: number) => CssColorValue | null

function interpolateLongHue(first: number, second: number, progress: number) {
  const difference = second - first

  if (difference > 0 && difference < 180) {
    return normalizeHue(interpolate(first + 360, second, progress))
  }

  if (difference <= 0 && difference > -180) {
    return normalizeHue(interpolate(first, second + 360, progress))
  }

  return normalizeHue(interpolate(first, second, progress))
}
