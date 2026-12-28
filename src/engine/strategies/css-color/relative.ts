import { isMember } from '../../../shared/guards'
import { evaluateColorCalc } from './calc'
import {
  convertCssColor,
  createCssColor,
  normalizeHue,
  type ColorChannels,
  type CssColorSpace,
  type CssColorValue,
  type MissingColorComponents,
} from './space'

/**
 * Explicit RGB and XYZ processing spaces accepted by relative color().
 */
const SPACES = new Set<CssColorSpace>([
  'srgb',
  'srgb-linear',
  'display-p3',
  'display-p3-linear',
  'a98-rgb',
  'prophoto-rgb',
  'rec2020',
  'xyz-d50',
  'xyz-d65',
])

/**
 * Separate relative-color components while keeping nested functions intact.
 */
function tokenizeArguments(source: string): string[] | null {
  const tokens: string[] = []
  let depth = 0
  let start = 0

  for (let index = 0; index <= source.length; index++) {
    const char = source[index]

    if (char === '(') {
      depth++
    }

    if (char === ')' && --depth < 0) {
      return null
    }

    if (isArgumentBoundary(depth, index, source, char)) {
      if (index > start) {
        tokens.push(source.slice(start, index))
      }

      if (char === '/') {
        tokens.push('/')
      }

      start = index + 1
    }
  }

  return depth === 0 ? tokens : null
}

function isArgumentBoundary(
  depth: number,
  index: number,
  source: string,
  char: string,
) {
  return (
    depth === 0 && (index === source.length || /\s/u.test(char) || char === '/')
  )
}

/**
 * Resolve static relative CSS colors in the function's processing space.
 *
 * @param name - Lowercase name of the outer color function.
 * @param args - Argument text beginning with the from keyword.
 * @param parseOrigin - Parser for the origin expression at the next nesting
 *   level.
 * @returns A color in the requested space, or null for an unsupported origin or
 *   channel calculation.
 */
export function parseRelativeColor(
  name: string,
  args: string,
  parseOrigin: (source: string) => CssColorValue | null,
): CssColorValue | null {
  const tokens = tokenizeArguments(args)

  if (!tokens || tokens.shift()?.toLowerCase() !== 'from') {
    return null
  }

  const origin = parseOrigin(tokens.shift() ?? '')

  if (!origin) {
    return null
  }

  const space = relativeSpace(name, tokens, origin)

  if (!space) {
    return null
  }

  // A relative color may restore saturation/chroma, so a specified hue must
  // survive even when it was powerless in the origin color.
  const prepared = prepareChannels(name, origin, space)
  const { count } = prepared

  if (
    tokens.length !== count &&
    (tokens.length !== count + 2 || tokens[count] !== '/')
  ) {
    return null
  }

  return resolveChannels(tokens, space, prepared)
}

function prepareChannels(
  name: string,
  origin: CssColorValue,
  space: CssColorSpace,
) {
  const converted =
    name === 'alpha'
      ? origin
      : convertCssColor(origin, space, { preservePowerless: true })
  const names = getChannelNames(space)
  const scales = getChannelScales(name, space)
  const values = new Map<string, number>()
  const missingNames = new Set<string>()

  if (name !== 'alpha') {
    for (const [index, channel] of names.entries()) {
      let value = converted.channels[index] * scales[index]

      if (channel === 'h') {
        value = normalizeHue(value)
      }

      if (converted.missing[index]) {
        value = 0
        missingNames.add(channel)
      }

      values.set(channel, value)
    }
  }

  values.set(
    'alpha',
    converted.missing[3] ? 0 : Math.min(1, Math.max(0, converted.alpha)),
  )

  if (converted.missing[3]) {
    missingNames.add('alpha')
  }

  const count = name === 'alpha' ? 0 : 3

  return {
    count,
    converted,
    missingNames,
    values,
    names,
    scales,
  }
}

/**
 * Channel identifiers and scales in CSS relative processing spaces.
 */
function getChannelNames(space: CssColorSpace): readonly string[] {
  if (space === 'hsl') {
    return ['h', 's', 'l']
  }

  if (space === 'hwb') {
    return ['h', 'w', 'b']
  }

  if (space === 'lab' || space === 'oklab') {
    return ['l', 'a', 'b']
  }

  if (space === 'lch' || space === 'oklch') {
    return ['l', 'c', 'h']
  }

  if (space.startsWith('xyz')) {
    return ['x', 'y', 'z']
  }

  return ['r', 'g', 'b']
}

/**
 * Convert stored channel values to the units exposed by relative color
 * keywords.
 *
 * @param name - Function name distinguishing rgb() from color(srgb ...).
 * @param space - Processing space of the converted origin.
 * @returns Multipliers for the three non-alpha channels in source order.
 */
function getChannelScales(name: string, space: CssColorSpace): ColorChannels {
  if (name === 'rgb' || name === 'rgba') {
    return [255, 255, 255]
  }

  if (space === 'hsl' || space === 'hwb') {
    return [1, 100, 100]
  }

  return [1, 1, 1]
}

/**
 * Find the numeric value corresponding to 100% for a relative channel.
 *
 * @param space - Color space whose percentage rules apply.
 * @param index - Zero-based channel index, with lightness first in Lab and LCH.
 * @param fallback - Keyword scale for spaces without a separate percentage
 *   scale.
 * @returns Reference magnitude used to convert the percentage to a number.
 */
function getPercentageScale(
  space: CssColorSpace,
  index: number,
  fallback: number,
): number {
  if (space === 'lab') {
    return index === 0 ? 100 : 125
  }

  if (space === 'lch') {
    return index === 0 ? 100 : 150
  }

  if (space === 'oklab' || space === 'oklch') {
    return index === 0 ? 1 : 0.4
  }

  return fallback
}

const RELATIVE_SPACES: ReadonlyMap<string, CssColorSpace> = new Map<
  string,
  CssColorSpace
>([
  ['rgb', 'srgb'],
  ['rgba', 'srgb'],
  ['hsl', 'hsl'],
  ['hsla', 'hsl'],
  ['hwb', 'hwb'],
  ['lab', 'lab'],
  ['lch', 'lch'],
  ['oklab', 'oklab'],
  ['oklch', 'oklch'],
])

function relativeSpace(name: string, tokens: string[], origin: CssColorValue) {
  if (name === 'alpha') {
    return origin.space
  }

  if (name !== 'color') {
    return RELATIVE_SPACES.get(name)
  }

  const specified = tokens.shift()?.toLowerCase()
  const candidate = specified === 'xyz' ? 'xyz-d65' : specified

  return candidate !== undefined && isMember(SPACES, candidate)
    ? candidate
    : null
}

function relativeValue(
  normalized: string,
  space: CssColorSpace,
  index: number,
  { values, names, scales, count }: ReturnType<typeof prepareChannels>,
) {
  const isAlpha = index === count
  let value = 0
  const parsed = evaluateColorCalc(normalized, values)

  if (!parsed) {
    return null
  }

  const isHue = !isAlpha && names[index] === 'h'

  if (
    (parsed.unit === 'angle' && !isHue) ||
    (parsed.unit === 'percentage' && isHue)
  ) {
    return null
  }

  value = parsed.value

  if (parsed.unit === 'percentage') {
    const percentageScale = isAlpha
      ? 1
      : getPercentageScale(space, index, scales[index])

    value = (value / 100) * percentageScale
  }

  if (!isAlpha) {
    value /= scales[index]
  }

  return value
}

function resolveChannels(
  tokens: string[],
  space: CssColorSpace,
  prepared: ReturnType<typeof prepareChannels>,
) {
  const { count, converted, missingNames } = prepared
  const components = tokens.slice(0, count)
  const alphaSource = tokens[count + 1] ?? 'alpha'
  const channels: ColorChannels = [...converted.channels]
  const missing: MissingColorComponents = [...converted.missing]
  let alpha = converted.alpha

  for (const [index, component] of [...components, alphaSource].entries()) {
    const isAlpha = index === count
    const channelIndex = isAlpha ? 3 : index
    const normalized = component.toLowerCase()

    missing[channelIndex] =
      normalized === 'none' || missingNames.has(normalized)
    let value = 0

    if (!missing[channelIndex]) {
      const resolved = relativeValue(normalized, space, index, prepared)

      if (resolved === null) {
        return null
      }

      value = resolved
    }

    if (isAlpha) {
      alpha = Math.min(1, Math.max(0, value))
    } else {
      channels[index] = value
    }
  }

  return createCssColor(space, channels, alpha, missing)
}
