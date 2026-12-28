import { mapChannels } from '../../../shared/color/map-channels'
import { isMember } from '../../../shared/guards'
import { splitTopLevel, clamp } from './arguments'
import { type CalculatedComponent, evaluateColorCalc } from './calc'
import {
  type CssColorSpace,
  type CssColorValue,
  normalizeHue,
  createCssColor,
} from './space'

/**
 * Numeric channel that distinguishes a missing value from an explicit zero.
 */
interface ParsedComponent {
  /**
   * Whether the component was specified as none.
   */
  readonly missing: boolean

  /**
   * Channel magnitude, with zero as the placeholder for a missing component.
   */
  readonly value: number
}

/**
 * Component with its CSS unit category retained for grammar checks.
 */
interface ParsedNumericComponent extends ParsedComponent {
  /**
   * Distinguishes a bare number, a percentage, and an angle in degrees.
   */
  readonly unit: CalculatedComponent['unit']
}

/**
 * Signed decimal syntax with an optional exponent, before any CSS unit.
 */
const NUMBER_SOURCE = String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?`

/**
 * Split a complete numeric component into magnitude and optional percentage or
 * angle unit.
 */
export const COMPONENT_REGEX = new RegExp(
  `^(?<value>${NUMBER_SOURCE})(?<unit>%|deg|grad|rad|turn)?$`,
  'iu',
)

/**
 * Empty keyword lookup for calculations without an origin color.
 */
const NO_CHANNEL_KEYWORDS: ReadonlyMap<string, number> = new Map()

/**
 * RGB and XYZ spaces supported by the CSS color() function.
 */
const COLOR_FUNCTION_SPACES: ReadonlySet<CssColorSpace> = new Set([
  'a98-rgb',
  'display-p3',
  'display-p3-linear',
  'prophoto-rgb',
  'rec2020',
  'srgb',
  'srgb-linear',
  'xyz-d50',
  'xyz-d65',
])

/**
 * Parse modern or legacy RGB function arguments.
 */
export function parseRgbFunction(args: string): CssColorValue | null {
  const parts = splitTopLevel(args, ',')

  if (parts.length > 1) {
    return parseLegacyRgb(parts)
  }

  const parsed = parseModernArguments(args)

  if (!parsed) {
    return null
  }

  const channels = parsed.channels.map(parseRgbComponent)

  return createColorFromComponents('srgb', channels, parsed.alpha)
}

/**
 * Parse comma-separated RGB arguments with consistent channel units.
 */
function parseLegacyRgb(parts: readonly string[]): CssColorValue | null {
  if (parts.length !== 3 && parts.length !== 4) {
    return null
  }

  const components = parts
    .slice(0, 3)
    .map(part => parseNumericComponent(part.trim(), false))
  const unit = components[0]?.unit

  if (
    (unit !== 'number' && unit !== 'percentage') ||
    components.some(component => !component || component.unit !== unit)
  ) {
    return null
  }

  const channels = components.map(component =>
    component
      ? {
          missing: false,
          value: clamp(component.value / (unit === 'number' ? 255 : 100), 0, 1),
        }
      : null,
  )
  const alpha =
    parts.length === 4 ? parseAlpha(parts[3].trim(), false) : defaultAlpha()

  return alpha ? createColorFromComponents('srgb', channels, alpha) : null
}

/**
 * Parse modern or legacy HSL function arguments.
 */
export function parseHslFunction(args: string): CssColorValue | null {
  const parts = splitTopLevel(args, ',')

  if (parts.length > 1) {
    return parseLegacyHsl(parts)
  }

  const parsed = parseModernArguments(args)

  if (!parsed) {
    return null
  }

  const channels = [
    parseAngle(parsed.channels[0]),
    clampComponent(parsePercentLikeComponent(parsed.channels[1]), 0),
    parsePercentLikeComponent(parsed.channels[2]),
  ]

  return createColorFromComponents('hsl', channels, parsed.alpha)
}

/**
 * Parse comma-separated HSL arguments with percentage saturation and lightness.
 */
function parseLegacyHsl(parts: readonly string[]): CssColorValue | null {
  if (parts.length !== 3 && parts.length !== 4) {
    return null
  }

  const channels = [
    parseAngle(parts[0].trim(), false),
    clampComponent(parsePercentage(parts[1].trim(), false), 0),
    parsePercentage(parts[2].trim(), false),
  ]
  const alpha =
    parts.length === 4 ? parseAlpha(parts[3].trim(), false) : defaultAlpha()

  return alpha ? createColorFromComponents('hsl', channels, alpha) : null
}

/**
 * Parse modern HWB arguments with optional alpha.
 */
export function parseHwbArguments(args: string): CssColorValue | null {
  const parsed = parseModernArguments(args)

  if (!parsed) {
    return null
  }

  const channels = [
    parseAngle(parsed.channels[0]),
    parsePercentLikeComponent(parsed.channels[1]),
    parsePercentLikeComponent(parsed.channels[2]),
  ]

  return createColorFromComponents('hwb', channels, parsed.alpha)
}

/**
 * Parse Lab-family arguments using channel-specific percentage scales.
 */
export function parseLabLikeFunction(
  space: 'lab' | 'lch' | 'oklab' | 'oklch',
  args: string,
): CssColorValue | null {
  const parsed = parseModernArguments(args)

  if (!parsed) {
    return null
  }

  const channels = parsed.channels.map((channel, index) => {
    if ((space === 'lch' || space === 'oklch') && index === 2) {
      return parseAngle(channel)
    }

    const percentageScale = getLabPercentageScale(space, index)
    const component = parseNumberOrPercentage(channel, percentageScale)

    if (index === 0) {
      return clampComponent(component, 0, percentageScale)
    }

    return space === 'lch' || space === 'oklch'
      ? clampComponent(component, 0)
      : component
  })

  return createColorFromComponents(space, channels, parsed.alpha)
}

/**
 * Return the value represented by 100 percent for a Lab-family channel.
 */
function getLabPercentageScale(
  space: 'lab' | 'lch' | 'oklab' | 'oklch',
  index: number,
): number {
  if (index === 0) {
    return space === 'lab' || space === 'lch' ? 100 : 1
  }

  if (space === 'lab') {
    return 125
  }

  if (space === 'lch') {
    return 150
  }

  return 0.4
}

/**
 * Parse color() arguments in a supported explicit color space.
 */
export function parseColorSpaceFunction(args: string): CssColorValue | null {
  const normalizedArgs = args.trim()
  const firstWhitespace = normalizedArgs.search(/\s/u)

  if (firstWhitespace === -1) {
    return null
  }

  const rawSpace = normalizedArgs.slice(0, firstWhitespace).toLowerCase()
  const space = rawSpace === 'xyz' ? 'xyz-d65' : rawSpace

  if (!isMember(COLOR_FUNCTION_SPACES, space)) {
    return null
  }

  const parsed = parseModernArguments(
    normalizedArgs.slice(firstWhitespace).trim(),
  )

  if (!parsed) {
    return null
  }

  const channels = parsed.channels.map(channel =>
    parseNumberOrPercentage(channel, 1),
  )

  return createColorFromComponents(space, channels, parsed.alpha)
}

/**
 * Parse three whitespace-separated channels and optional slash alpha.
 */
function parseModernArguments(args: string): {
  readonly alpha: ParsedComponent
  readonly channels: readonly [string, string, string]
} | null {
  const slashParts = splitTopLevel(args, '/')

  if (slashParts.length > 2) {
    return null
  }

  const channels = splitTopLevel(slashParts[0], 'whitespace')

  if (channels.length !== 3) {
    return null
  }

  if (slashParts.length === 2 && !slashParts[1].trim()) {
    return null
  }

  const alpha =
    slashParts.length === 2
      ? parseAlpha(slashParts[1].trim(), true)
      : defaultAlpha()

  if (!alpha) {
    return null
  }

  return {
    alpha,
    channels: [channels[0], channels[1], channels[2]],
  }
}

/**
 * Parse an RGB number or percentage into a normalized component.
 */
function parseRgbComponent(source: string): ParsedComponent | null {
  const component = parseNumericComponent(source)

  return component && component.unit !== 'angle'
    ? {
        missing: component.missing,
        value: clamp(
          component.value / (component.unit === 'percentage' ? 100 : 255),
          0,
          1,
        ),
      }
    : null
}

/**
 * Parse a hue angle into degrees while preserving allowed missing values.
 */
function parseAngle(source: string, allowNone = true): ParsedComponent | null {
  const component = parseNumericComponent(source, allowNone)

  return component && component.unit !== 'percentage'
    ? { missing: component.missing, value: normalizeHue(component.value) }
    : null
}

/**
 * Parse literals directly and evaluate static math without relative keywords.
 */
function parseNumericComponent(
  source: string,
  allowNone = true,
): ParsedNumericComponent | null {
  if (allowNone && source.toLowerCase() === 'none') {
    return {
      missing: true,
      unit: 'number',
      value: 0,
    }
  }

  const match = source.match(COMPONENT_REGEX)

  if (!match?.groups) {
    const calculated = evaluateColorCalc(source, NO_CHANNEL_KEYWORDS)

    return calculated ? { ...calculated, missing: false } : null
  }

  return parseMatchedNumber(match.groups)
}

function parseMatchedNumber(groups: Record<string, string>) {
  let value = Number(groups.value)
  const unit = (groups.unit || '').toLowerCase()

  if (unit && unit !== '%') {
    value *= { turn: 360, grad: 0.9, rad: 180 / Math.PI, deg: 1 }[unit] ?? 1
  }

  let componentUnit: CalculatedComponent['unit'] = 'number'

  if (unit === '%') {
    componentUnit = 'percentage'
  } else if (unit) {
    componentUnit = 'angle'
  }

  return Number.isFinite(value)
    ? {
        missing: false,
        unit: componentUnit,
        value,
      }
    : null
}

/**
 * Parse a percentage as a fraction while preserving allowed missing values.
 */
export function parsePercentage(
  source: string,
  allowNone = true,
): ParsedComponent | null {
  const component = parseNumericComponent(source, allowNone)

  return component && (component.missing || component.unit === 'percentage')
    ? { missing: component.missing, value: component.value / 100 }
    : null
}

/**
 * Parse a number or scale a percentage to the channel's reference range.
 */
function parseNumberOrPercentage(
  source: string,
  percentageScale: number,
  allowNone = true,
): ParsedComponent | null {
  const component = parseNumericComponent(source, allowNone)

  if (!component || component.unit === 'angle') {
    return null
  }

  const value =
    component.unit === 'percentage'
      ? component.value * (percentageScale / 100)
      : component.value

  return Number.isFinite(value) ? { missing: component.missing, value } : null
}

/**
 * Normalize a percentage-like component expressed as a number or percentage.
 */
function parsePercentLikeComponent(source: string): ParsedComponent | null {
  const component = parseNumericComponent(source)

  return component && component.unit !== 'angle'
    ? { missing: component.missing, value: component.value / 100 }
    : null
}

/**
 * Parse and clamp alpha while preserving allowed missing values.
 */
function parseAlpha(
  source: string,
  allowNone: boolean,
): ParsedComponent | null {
  return clampComponent(parseNumberOrPercentage(source, 1, allowNone), 0, 1)
}

/**
 * Apply an absolute channel's parse-time bounds without losing missing flags.
 */
function clampComponent(
  component: ParsedComponent | null,
  minimum: number,
  maximum = Number.POSITIVE_INFINITY,
): ParsedComponent | null {
  return component
    ? { ...component, value: clamp(component.value, minimum, maximum) }
    : null
}

/**
 * Create a fully opaque alpha component that is not missing.
 */
function defaultAlpha(): ParsedComponent {
  return {
    missing: false,
    value: 1,
  }
}

/**
 * Create a color from finite parsed channels and their missing-value flags.
 */
function createColorFromComponents(
  space: CssColorSpace,
  components: readonly (ParsedComponent | null)[],
  alpha: ParsedComponent,
): CssColorValue | null {
  if (
    components.length !== 3 ||
    !components.every(component => component !== null)
  ) {
    return null
  }

  const parsed = components

  if (
    !parsed.every(component => Number.isFinite(component.value)) ||
    !Number.isFinite(alpha.value)
  ) {
    return null
  }

  return createCssColor(
    space,
    mapChannels(parsed, component => component.value),
    alpha.value,
    [parsed[0].missing, parsed[1].missing, parsed[2].missing, alpha.missing],
  )
}
