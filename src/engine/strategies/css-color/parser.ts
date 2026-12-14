import { hexToRgb, rgbString } from '../../../shared/color'
import { NAMED_COLORS } from '../../../shared/constants'
import { evaluateColorCalc, type CalculatedComponent } from './calc'
import { parseRelativeColor } from './relative'
import {
  convertCssColor,
  createCssColor,
  getHueChannelIndex,
  isPolarColorSpace,
  normalizeHue,
  type ColorChannels,
  type CssColorSpace,
  type CssColorValue,
  type MissingColorComponents,
} from './space'

/**
 * Direction or arc used to interpolate hue in a polar color space.
 */
type HueInterpolationMethod = 'decreasing' | 'increasing' | 'longer' | 'shorter'

/**
 * Balanced color function awaiting validation of its arguments.
 */
interface FunctionCandidate {
  /**
   * Offset immediately after the matching closing parenthesis.
   */
  readonly end: number

  /**
   * Lowercase function name used to select a parser.
   */
  readonly name: string

  /**
   * Complete call in its original spelling, including parentheses.
   */
  readonly source: string

  /**
   * Offset of the function name in the scanned text.
   */
  readonly start: number
}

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
 * Recursion limit for nested color expressions and function candidates.
 */
const MAX_COLOR_EXPRESSION_DEPTH = 32

/**
 * Split a complete numeric component into magnitude and optional percentage or
 * angle unit.
 */
const COMPONENT_REGEX = new RegExp(
  `^(?<value>${NUMBER_SOURCE})(?<unit>%|deg|grad|rad|turn)?$`,
  'iu',
)

/**
 * Empty keyword lookup for calculations without an origin color.
 */
const NO_CHANNEL_KEYWORDS: ReadonlyMap<string, number> = new Map()

/**
 * Function names recognized by the balanced color expression scanner.
 */
const SUPPORTED_COLOR_FUNCTIONS: ReadonlySet<string> = new Set([
  'alpha',
  'color',
  'color-mix',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'rgb',
  'rgba',
])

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
 * Scan complete, balanced CSS color function ranges.
 *
 * @param text - Source to scan for supported function names.
 * @returns Balanced candidates, including nested calls, before validating their
 *   arguments.
 */
export function scanCssColorFunctions(text: string): FunctionCandidate[] {
  const candidates: FunctionCandidate[] = []
  const stack: {
    readonly name?: string
    readonly start?: number
    readonly supportedDepth: number
  }[] = []
  let supportedDepth = 0

  for (let index = 0; index < text.length; index++) {
    if (text[index] === '(') {
      const head = getFunctionHead(text, index)
      if (head && SUPPORTED_COLOR_FUNCTIONS.has(head.name)) {
        supportedDepth++
      }
      stack.push({ ...head, supportedDepth })
      continue
    }
    if (text[index] !== ')') {
      continue
    }
    const entry = stack.pop()
    if (entry?.name && SUPPORTED_COLOR_FUNCTIONS.has(entry.name)) {
      supportedDepth--
    }
    if (
      !entry?.name ||
      entry.start === undefined ||
      !SUPPORTED_COLOR_FUNCTIONS.has(entry.name) ||
      entry.supportedDepth > MAX_COLOR_EXPRESSION_DEPTH
    ) {
      continue
    }
    candidates.push({
      end: index + 1,
      name: entry.name,
      source: text.slice(entry.start, index + 1),
      start: entry.start,
    })
  }

  return candidates
}

/**
 * Read a CSS function name immediately before an opening parenthesis.
 */
function getFunctionHead(
  text: string,
  openIndex: number,
): { readonly name: string; readonly start: number } | undefined {
  let start = openIndex
  while (start > 0 && /[-\w]/u.test(text[start - 1])) {
    start--
  }
  const name = text.slice(start, openIndex)
  if (/[.$]/u.test(text[start - 1] ?? '')) {
    return undefined
  }
  return /^[a-z][\w-]*$/iu.test(name)
    ? { name: name.toLowerCase(), start }
    : undefined
}

/**
 * Parse one complete static CSS color expression.
 *
 * @param source - A single color literal or function with optional outer
 *   whitespace.
 * @returns The original color coordinates, or null for invalid input or a
 *   non-finite sRGB preview.
 */
export function parseCssColorExpression(source: string): CssColorValue | null {
  const color = parseCssColorExpressionAtDepth(source, 0)
  if (!color) {
    return null
  }
  // Finite channels can still overflow during color-space conversion. Check
  // the final preview without clamping the original channels used by callers.
  const preview = convertCssColor(color, 'srgb')
  return Number.isFinite(preview.alpha) &&
    preview.channels.every(channel => Number.isFinite(channel))
    ? color
    : null
}

/**
 * Parse a static CSS color expression within the nesting depth limit.
 */
function parseCssColorExpressionAtDepth(
  source: string,
  depth: number,
): CssColorValue | null {
  if (depth > MAX_COLOR_EXPRESSION_DEPTH) {
    return null
  }
  const normalized = source.trim()
  if (!normalized) {
    return null
  }

  const hex = parseHexColor(normalized)
  if (hex) {
    return hex
  }

  const keyword = parseColorKeyword(normalized)
  if (keyword) {
    return keyword
  }

  const envelope = parseFunctionEnvelope(normalized)
  if (!envelope) {
    return null
  }

  if (/^from\s/iu.test(envelope.args.trim())) {
    return parseRelativeColor(envelope.name, envelope.args, origin =>
      parseCssColorExpressionAtDepth(origin, depth + 1),
    )
  }

  switch (envelope.name) {
    case 'rgb':
    case 'rgba': {
      return parseRgbFunction(envelope.args)
    }
    case 'hsl':
    case 'hsla': {
      return parseHslFunction(envelope.args)
    }
    case 'hwb': {
      return parseHwbArguments(envelope.args)
    }
    case 'lab':
    case 'lch':
    case 'oklab':
    case 'oklch': {
      return parseLabLikeFunction(envelope.name, envelope.args)
    }
    case 'color': {
      return parseColorSpaceFunction(envelope.args)
    }
    case 'color-mix': {
      return parseColorMixFunction(envelope.args, depth)
    }
    default: {
      return null
    }
  }
}

/**
 * Parse one complete hwb() expression.
 *
 * @param source - Entire function call including its name and parentheses.
 * @returns Parsed HWB coordinates, or null for another function or invalid
 *   syntax.
 */
export function parseHwbColor(source: string): CssColorValue | null {
  const envelope = parseFunctionEnvelope(source.trim())
  return envelope?.name === 'hwb' ? parseCssColorExpression(source) : null
}

/**
 * Format a parsed color for the extension's decoration contract.
 *
 * @param color - Parsed coordinates and missing-component flags.
 * @returns An sRGB preview string with missing channels represented by zero.
 */
export function formatCssColor(color: CssColorValue): string {
  const srgb = convertCssColor(color, 'srgb')
  const channels = srgb.channels.map((channel, index) =>
    srgb.missing[index] ? 0 : channel,
  ) as ColorChannels
  const alpha = srgb.missing[3] ? 0 : srgb.alpha
  return rgbString(
    channels[0] * 255,
    channels[1] * 255,
    channels[2] * 255,
    alpha,
  )
}

/**
 * Extract a function name and arguments from one complete balanced expression.
 */
function parseFunctionEnvelope(
  source: string,
): { readonly args: string; readonly name: string } | null {
  const head = source.match(/^(?<name>[a-z][\w-]*)\(/iu)
  const name = head?.groups?.name?.toLowerCase()
  if (!head || !name) {
    return null
  }

  const openIndex = head[0].length - 1
  const closeIndex = findMatchingParenthesis(source, openIndex)
  if (closeIndex !== source.length - 1) {
    return null
  }

  return { args: source.slice(openIndex + 1, closeIndex), name }
}

/**
 * Find a matching closing parenthesis while respecting quoted strings.
 */
function findMatchingParenthesis(text: string, openIndex: number): number {
  let depth = 0
  let quote: '"' | "'" | null = null
  let escaped = false

  for (let index = openIndex; index < text.length; index++) {
    const character = text[index]
    if (quote) {
      if (escaped) {
        escaped = false
      } else if (character === '\\') {
        escaped = true
      } else if (character === quote) {
        quote = null
      }
      continue
    }

    if (character === '"' || character === "'") {
      quote = character
    } else if (character === '(') {
      depth++
    } else if (character === ')' && --depth === 0) {
      return index
    }
  }

  return -1
}

/**
 * Parse a CSS HEX literal into normalized sRGB channels and alpha.
 */
function parseHexColor(source: string): CssColorValue | null {
  if (!/^#[a-f\d]{3,4}(?:[a-f\d]{2}){0,2}$/iu.test(source)) {
    return null
  }
  const color = hexToRgb(source)
  return color
    ? createCssColor(
        'srgb',
        [color.r / 255, color.g / 255, color.b / 255],
        color.a ?? 1,
      )
    : null
}

/**
 * Resolve a named CSS color or the transparent keyword into sRGB.
 */
function parseColorKeyword(source: string): CssColorValue | null {
  const normalized = source.toLowerCase()
  if (normalized === 'transparent') {
    return createCssColor('srgb', [0, 0, 0], 0)
  }

  const channels = NAMED_COLORS.get(normalized)
  return channels
    ? createCssColor('srgb', [
        channels[0] / 255,
        channels[1] / 255,
        channels[2] / 255,
      ])
    : null
}

/**
 * Parse modern or legacy RGB function arguments.
 */
function parseRgbFunction(args: string): CssColorValue | null {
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
function parseHslFunction(args: string): CssColorValue | null {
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
function parseHwbArguments(args: string): CssColorValue | null {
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
function parseLabLikeFunction(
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
function parseColorSpaceFunction(args: string): CssColorValue | null {
  const normalizedArgs = args.trim()
  const firstWhitespace = normalizedArgs.search(/\s/u)
  if (firstWhitespace === -1) {
    return null
  }
  const rawSpace = normalizedArgs.slice(0, firstWhitespace).toLowerCase()
  const space = rawSpace === 'xyz' ? 'xyz-d65' : rawSpace
  if (!COLOR_FUNCTION_SPACES.has(space as CssColorSpace)) {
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
  return createColorFromComponents(
    space as CssColorSpace,
    channels,
    parsed.alpha,
  )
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
    channels: channels as [string, string, string],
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
    return { missing: true, unit: 'number', value: 0 }
  }
  const match = source.match(COMPONENT_REGEX)
  if (!match?.groups) {
    const calculated = evaluateColorCalc(source, NO_CHANNEL_KEYWORDS)
    return calculated ? { ...calculated, missing: false } : null
  }
  let value = Number(match.groups.value)
  const unit = match.groups.unit?.toLowerCase()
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
function parsePercentage(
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
  return { missing: false, value: 1 }
}

/**
 * Create a color from finite parsed channels and their missing-value flags.
 */
function createColorFromComponents(
  space: CssColorSpace,
  components: readonly (ParsedComponent | null)[],
  alpha: ParsedComponent,
): CssColorValue | null {
  if (components.length !== 3 || components.some(component => !component)) {
    return null
  }
  const parsed = components as ParsedComponent[]
  if (
    !parsed.every(component => Number.isFinite(component.value)) ||
    !Number.isFinite(alpha.value)
  ) {
    return null
  }
  return createCssColor(
    space,
    parsed.map(component => component.value) as ColorChannels,
    alpha.value,
    [parsed[0].missing, parsed[1].missing, parsed[2].missing, alpha.missing],
  )
}

/**
 * Resolve color-mix() items in the requested space with weighted alpha.
 */
function parseColorMixFunction(
  args: string,
  depth: number,
): CssColorValue | null {
  const parts = splitTopLevel(args, ',').map(part => part.trim())
  if (parts.some(part => !part)) {
    return null
  }

  const interpolation = parseInterpolationMethod(parts[0])
  const itemParts = interpolation ? parts.slice(1) : parts
  const space = interpolation?.space ?? 'oklab'
  const hueMethod = interpolation?.hueMethod ?? 'shorter'
  if (itemParts.length < 2) {
    return null
  }

  const items = itemParts.map(item => parseMixItem(item, depth + 1))
  if (items.some(item => !item)) {
    return null
  }
  const weighted = normalizeMixPercentages(items as MixItem[])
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
  const rawSpace = match?.groups?.space?.toLowerCase()
  if (!rawSpace) {
    return null
  }
  const space = rawSpace === 'xyz' ? 'xyz-d65' : rawSpace
  if (!PREDEFINED_COLOR_SPACES.has(space as CssColorSpace)) {
    return null
  }
  const hueMethod = (match?.groups?.method?.toLowerCase() ??
    'shorter') as HueInterpolationMethod
  if (match?.groups?.method && !isPolarColorSpace(space as CssColorSpace)) {
    return null
  }
  return { hueMethod, space: space as CssColorSpace }
}

/**
 * Parse a mix color with an optional leading or trailing percentage.
 */
function parseMixItem(source: string, depth: number): MixItem | null {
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
  const color = parseCssColorExpressionAtDepth(colorSource, depth)
  if (!color) {
    return null
  }

  if (!percentageSource) {
    return { color }
  }
  const percentage = parsePercentage(percentageSource, false)?.value
  if (
    percentage === undefined ||
    (COMPONENT_REGEX.test(percentageSource) &&
      (percentage < 0 || percentage > 1))
  ) {
    return null
  }
  // Numeric functions clamp at the outer percentage boundary; literals must
  // already lie within the grammar's [0, 100] range.
  return { color, percentage: clamp(percentage, 0, 1) * 100 }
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
    return { alphaMultiplier: 0, items: [] }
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
    if (firstMissing[index] && !secondMissing[index]) {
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
  if (hueIndex !== null) {
    fixupHues(firstChannels, secondChannels, hueIndex, hueMethod)
  }
  const alpha = interpolate(firstAlpha, secondAlpha, progress)
  const channels = firstChannels.map((firstChannel, index) => {
    if (index === hueIndex) {
      return normalizeHue(
        interpolate(firstChannel, secondChannels[index], progress),
      )
    }
    const premultiplied = interpolate(
      firstChannel * firstAlpha,
      secondChannels[index] * secondAlpha,
      progress,
    )
    return alpha === 0 ? premultiplied : premultiplied / alpha
  }) as ColorChannels

  return createCssColor(first.space, channels, alpha, [
    firstMissing[0] && secondMissing[0],
    firstMissing[1] && secondMissing[1],
    firstMissing[2] && secondMissing[2],
    firstMissing[3] && secondMissing[3],
  ])
}

/**
 * Adjust hue endpoints in place for the selected interpolation direction.
 */
function fixupHues(
  first: ColorChannels,
  second: ColorChannels,
  hueIndex: number,
  method: HueInterpolationMethod,
): void {
  const difference = second[hueIndex] - first[hueIndex]
  switch (method) {
    case 'shorter': {
      if (difference > 180) {
        first[hueIndex] += 360
      } else if (difference < -180) {
        second[hueIndex] += 360
      }
      break
    }
    case 'longer': {
      if (difference > 0 && difference < 180) {
        first[hueIndex] += 360
      } else if (difference <= 0 && difference > -180) {
        second[hueIndex] += 360
      }
      break
    }
    case 'increasing': {
      if (second[hueIndex] < first[hueIndex]) {
        second[hueIndex] += 360
      }
      break
    }
    case 'decreasing': {
      if (first[hueIndex] < second[hueIndex]) {
        first[hueIndex] += 360
      }
      break
    }
  }
}

/**
 * Split CSS arguments outside parentheses and quoted strings.
 */
function splitTopLevel(
  source: string,
  separator: ',' | '/' | 'whitespace',
): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: '"' | "'" | null = null
  let escaped = false
  let partStart = 0

  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    if (quote) {
      if (escaped) {
        escaped = false
      } else if (character === '\\') {
        escaped = true
      } else if (character === quote) {
        quote = null
      }
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
    } else if (character === '(') {
      depth++
    } else if (character === ')') {
      depth--
    } else if (
      depth === 0 &&
      (separator === 'whitespace'
        ? /\s/u.test(character)
        : character === separator)
    ) {
      if (separator !== 'whitespace' || index > partStart) {
        parts.push(source.slice(partStart, index))
      }
      partStart = index + 1
    }
  }
  if (separator !== 'whitespace' || partStart < source.length) {
    parts.push(source.slice(partStart))
  }
  return parts
}

/**
 * Linearly interpolate between two channel values.
 */
function interpolate(first: number, second: number, progress: number): number {
  return first + (second - first) * progress
}

/**
 * Constrain a number to the inclusive minimum and maximum bounds.
 */
function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}
