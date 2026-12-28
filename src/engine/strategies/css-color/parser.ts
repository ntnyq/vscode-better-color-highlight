import { rgbString, hexToRgb } from '../../../shared/color'
import { mapChannels } from '../../../shared/color/map-channels'
import { NAMED_COLORS } from '../../../shared/constants'
import { isNonEmptyString } from '../../../shared/guards'
import { advanceQuote } from './arguments'
import {
  parseRgbFunction,
  parseHslFunction,
  parseHwbArguments,
  parseLabLikeFunction,
  parseColorSpaceFunction,
} from './components'
import { parseColorMixFunction } from './mix'
import { parseRelativeColor } from './relative'
import { type CssColorValue, convertCssColor, createCssColor } from './space'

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
 * Recursion limit for nested color expressions and function candidates.
 */
const MAX_COLOR_EXPRESSION_DEPTH = 32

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
 * Scan complete, balanced CSS color function ranges.
 *
 * @param text - Source to scan for supported function names.
 * @returns Balanced candidates in closing parenthesis order, including nested
 *   calls, before validating their arguments.
 */
export function scanCssColorFunctions(text: string): FunctionCandidate[] {
  if (!text.includes('(')) {
    return []
  }

  const candidates: FunctionCandidate[] = []
  // An unsupported call still consumes a closing parenthesis, but needs no
  // source metadata and does not count toward the color nesting limit.
  const stack: ReturnType<typeof getFunctionHead>[] = []
  let supportedDepth = 0

  for (let index = 0; index < text.length; index++) {
    if (text[index] === '(') {
      const head = getFunctionHead(text, index)

      if (head) {
        supportedDepth++
      }

      stack.push(head)
      continue
    }

    if (text[index] !== ')') {
      continue
    }

    const entry = stack.pop()

    if (!entry) {
      continue
    }

    supportedDepth--

    if (supportedDepth >= MAX_COLOR_EXPRESSION_DEPTH) {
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
 * Read a supported color function name immediately before an opening parenthesis.
 */
function getFunctionHead(
  text: string,
  openIndex: number,
): { readonly name: string; readonly start: number } | undefined {
  let start = openIndex

  while (start > 0 && /[-\w]/u.test(text[start - 1])) {
    start--
  }

  if (
    start === openIndex ||
    text[start - 1] === '.' ||
    text[start - 1] === '$'
  ) {
    return undefined
  }

  const name = text.slice(start, openIndex).toLowerCase()

  return SUPPORTED_COLOR_FUNCTIONS.has(name) ? { name, start } : undefined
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

  return parseAbsoluteFunction(envelope, depth)
}

function parseAbsoluteFunction(
  envelope: { readonly args: string; readonly name: string },
  depth: number,
) {
  if (/^rgba?$/u.test(envelope.name)) {
    return parseRgbFunction(envelope.args)
  }

  if (/^hsla?$/u.test(envelope.name)) {
    return parseHslFunction(envelope.args)
  }

  switch (envelope.name) {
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
      return parseColorMixFunction(
        envelope.args,
        depth,
        parseCssColorExpressionAtDepth,
      )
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
  const channels = mapChannels(srgb.channels, (channel, index) =>
    srgb.missing[index] ? 0 : channel,
  )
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
  const name = head?.groups?.name.toLowerCase()

  if (!head || !isNonEmptyString(name)) {
    return null
  }

  const openIndex = head[0].length - 1
  const closeIndex = findMatchingParenthesis(source, openIndex)

  if (closeIndex !== source.length - 1) {
    return null
  }

  return {
    args: source.slice(openIndex + 1, closeIndex),
    name,
  }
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
      ;({ escaped, quote } = advanceQuote(escaped, character, quote))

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
