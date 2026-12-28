import { isNonEmptyString } from '../../../shared/guards'
import { splitTopLevel, splitTopLevelOnce } from './delimiters'

/**
 * Supported utility prefixes, with more specific forms before their shorter
 * matches.
 */
const COLOR_UTILITY_PREFIXES = [
  'inset-shadow',
  'drop-shadow',
  'text-shadow',
  'ring-offset',
  'inset-ring',
  'decoration',
  'placeholder',
  'border-x',
  'border-y',
  'border-s',
  'border-e',
  'border-t',
  'border-r',
  'border-b',
  'border-l',
  'outline',
  'shadow',
  'accent',
  'border',
  'caret',
  'divide',
  'stroke',
  'text',
  'ring',
  'fill',
  'from',
  'via',
  'bg',
  'to',
] as const

/**
 * Every utility body contains a literal prefix and hyphen, even in an
 * escaped selector or behind variants. Only the token parser decides validity.
 */
const COLOR_UTILITY_MARKER_REGEX = new RegExp(
  `(?:${COLOR_UTILITY_PREFIXES.join('|')})-`,
  'u',
)

/**
 * Unescaped delimiters that end a utility even inside square brackets.
 */
const HARD_TOKEN_BOUNDARY_REGEX = /[\s"'`{}]/u

/**
 * Punctuation that ends a utility only outside square brackets.
 */
const OUTER_TOKEN_BOUNDARY_REGEX = /[<>=;,]/u

/**
 * Separators skipped before a potential class token or CSS selector.
 */
const START_BOUNDARY_REGEX = /[\s"'`<>{}=;,.#]/u

/**
 * Decimal digit used to distinguish an opacity fraction from a new class
 * selector.
 */
const DIGIT_REGEX = /\d/u

/**
 * Unwrapped palette key beginning with an ASCII letter.
 */
const NAMED_VALUE_REGEX = /^[a-z][\w-]*$/iu

/**
 * Variable identifier accepted inside a parenthesized utility value.
 */
const CUSTOM_PROPERTY_REGEX = /^--[\w-]+$/u

/**
 * Value syntax used to choose between theme lookup and literal color parsing.
 */
export type TailwindColorUtilityKind = 'arbitrary' | 'named' | 'property'

/**
 * One structurally valid Tailwind color utility and its complete token range.
 */
export interface TailwindColorUtility {
  /**
   * Exclusive document offset after the utility and any opacity modifier.
   */
  readonly end: number

  /**
   * Whether the color is a named value, arbitrary expression, or custom
   * property.
   */
  readonly kind: TailwindColorUtilityKind

  /**
   * Whether the utility body carries a leading or trailing exclamation mark.
   * @default false
   */
  readonly important?: boolean

  /**
   * Modifier after the slash, retaining brackets or parentheses when present.
   */
  readonly opacity?: string

  /**
   * Utility family without the separating hyphen, such as text or ring-offset.
   */
  readonly prefix: (typeof COLOR_UTILITY_PREFIXES)[number]

  /**
   * Document offset of the first variant or the utility itself.
   */
  readonly start: number

  /**
   * Palette key, decoded arbitrary color, or unwrapped custom property name.
   */
  readonly value: string

  /**
   * Ordered variant prefixes without the separating colons.
   */
  readonly variants: readonly string[]
}

/**
 * Find complete Tailwind color utility tokens in one bounded forward scan.
 *
 * @param text - Source containing class tokens or CSS selectors.
 * @returns Parsed candidates with document offsets, before theme or opacity
 *   resolution.
 */
export function findTailwindColorUtilities(
  text: string,
): TailwindColorUtility[] {
  if (!COLOR_UTILITY_MARKER_REGEX.test(text)) {
    return []
  }

  const utilities: TailwindColorUtility[] = []
  let start = 0

  while (start < text.length) {
    let isClassSelector = false

    while (start < text.length && START_BOUNDARY_REGEX.test(text[start])) {
      isClassSelector = text[start] === '.'
      start++
    }

    if (start >= text.length) {
      break
    }

    const end = findTokenEnd(text, start, isClassSelector)

    const utility = parseCandidate(
      text.slice(start, end),
      start,
      end,
      isClassSelector,
    )

    if (utility) {
      utilities.push(utility)
    }

    start = end
  }

  return utilities
}

/**
 * Find a utility token boundary while respecting brackets and escapes.
 */
function findTokenEnd(
  text: string,
  start: number,
  isClassSelector: boolean,
): number {
  let squareDepth = 0
  let escaped = false

  for (let index = start; index < text.length; index++) {
    const char = text[index]

    if (escaped) {
      escaped = false
      continue
    }

    if (char === '\\') {
      escaped = true
    } else if (char === '[') {
      squareDepth++
    } else if (char === ']') {
      squareDepth = Math.max(squareDepth - 1, 0)
    } else if (
      HARD_TOKEN_BOUNDARY_REGEX.test(char) ||
      (squareDepth === 0 &&
        (isTokenBoundary(isClassSelector, char) ||
          isSelectorRestart(text, start, index)))
    ) {
      return index
    }
  }

  return text.length
}

function isTokenBoundary(isClassSelector: boolean, char: string): boolean {
  return (
    (isClassSelector && char === ':') || OUTER_TOKEN_BOUNDARY_REGEX.test(char)
  )
}

/**
 * Detect a new selector without splitting decimal opacity modifiers.
 */
function isSelectorRestart(
  text: string,
  start: number,
  index: number,
): boolean {
  const char = text[index]

  if (char === '#') {
    return true
  }

  if (char !== '.') {
    return false
  }

  const previous = index > start ? text[index - 1] : ''
  const next = text[index + 1] ?? ''

  return (
    !DIGIT_REGEX.test(next) || (previous !== '/' && !DIGIT_REGEX.test(previous))
  )
}

/**
 * Parse a color utility candidate with valid surrounding variants.
 */
function parseCandidate(
  candidate: string,
  start: number,
  end: number,
  isClassSelector = false,
): TailwindColorUtility | null {
  if (invalidCandidate(candidate)) {
    return null
  }

  const value = decodeSelector(isClassSelector, candidate)
  const segments = splitTopLevel(value, ':')

  if (!segments || segments.some(segment => !segment)) {
    return null
  }

  if (segments.length === 1) {
    const parsed = parseBody(value)

    return plainUtility(parsed, end, start)
  }

  const validSuffix = variantSuffixes(segments)

  return parseVariantUtility(segments, validSuffix, start, end)
}

function plainUtility(
  parsed: Omit<TailwindColorUtility, 'end' | 'start' | 'variants'> | null,
  end: number,
  start: number,
): TailwindColorUtility | null {
  return parsed ? { ...parsed, end, start, variants: [] } : null
}

function decodeSelector(isClassSelector: boolean, candidate: string) {
  return isClassSelector ? candidate.replaceAll(String.raw`\:`, ':') : candidate
}

function invalidCandidate(candidate: string) {
  return (
    !candidate.includes('-') ||
    candidate.startsWith('-') ||
    candidate.includes('${') ||
    candidate.includes('\\${')
  )
}

/**
 * Parse a utility prefix and value after validating important markers.
 */
function parseBody(
  input: string,
): Omit<TailwindColorUtility, 'end' | 'start' | 'variants'> | null {
  let body = input
  const hasLeadingImportant = body.startsWith('!')
  const hasTrailingImportant = body.endsWith('!')

  if (hasLeadingImportant && hasTrailingImportant) {
    return null
  }

  if (hasLeadingImportant) {
    body = body.slice(1)
  }

  if (hasTrailingImportant) {
    body = body.slice(0, -1)
  }

  if (!body || body.startsWith('!') || body.endsWith('!')) {
    return null
  }

  return parsePrefixedUtility(body, hasLeadingImportant, hasTrailingImportant)
}

function parsePrefixedUtility(
  body: string,
  hasLeadingImportant: boolean,
  hasTrailingImportant: boolean,
): ReturnType<typeof parseBody> {
  for (const prefix of COLOR_UTILITY_PREFIXES) {
    const marker = `${prefix}-`

    if (!body.startsWith(marker)) {
      continue
    }

    const parsed = parseValueAndOpacity(body.slice(marker.length))

    return parsed
      ? {
          ...parsed,
          prefix,
          ...(hasLeadingImportant || hasTrailingImportant
            ? { important: true }
            : {}),
        }
      : null
  }

  return null
}

/**
 * Parse a named, arbitrary, or custom-property color and optional opacity.
 */
function parseValueAndOpacity(
  input: string,
): Pick<TailwindColorUtility, 'kind' | 'opacity' | 'value'> | null {
  const split = splitTopLevelOnce(input, '/')

  if (!split) {
    return null
  }

  const [rawValue, opacity] = split

  if (!rawValue || (opacity !== undefined && !isValidOpacity(opacity))) {
    return null
  }

  if (isWrapped(rawValue, '[', ']')) {
    const decoded = decodeArbitraryValue(rawValue.slice(1, -1))

    return parseArbitraryValue(decoded, opacity)
  }

  if (isWrapped(rawValue, '(', ')')) {
    const value = rawValue.slice(1, -1)

    return propertyValue(value, opacity)
  }

  return NAMED_VALUE_REGEX.test(rawValue)
    ? {
        kind: 'named',
        ...(isNonEmptyString(opacity) ? { opacity } : {}),
        value: rawValue,
      }
    : null
}

function propertyValue(
  value: string,
  opacity: string | undefined,
): Pick<TailwindColorUtility, 'value' | 'kind' | 'opacity'> | null {
  return CUSTOM_PROPERTY_REGEX.test(value)
    ? {
        kind: 'property',
        ...(isNonEmptyString(opacity) ? { opacity } : {}),
        value,
      }
    : null
}

function parseArbitraryValue(
  decoded: string,
  opacity: string | undefined,
): ReturnType<typeof parseValueAndOpacity> {
  const value = decoded.startsWith('color:')
    ? decoded.slice('color:'.length)
    : decoded

  return value && !value.includes('theme(')
    ? {
        kind: 'arbitrary',
        ...(isNonEmptyString(opacity) ? { opacity } : {}),
        value,
      }
    : null
}

/**
 * Validate a Tailwind variant and its optional modifier.
 */
function isValidVariant(variant: string): boolean {
  const split = splitTopLevelOnce(variant, '/')

  if (!split) {
    return false
  }

  const [base, modifier] = split

  if (modifier !== undefined && !isValidVariantPart(modifier, false)) {
    return false
  }

  return isValidVariantPart(base, true)
}

/**
 * Validate a named, arbitrary, or permitted compound variant part.
 */
function isValidVariantPart(value: string, allowCompound: boolean): boolean {
  if (isWrapped(value, '[', ']')) {
    return value.length > 2
  }

  if (allowCompound) {
    const arbitraryStart = value.indexOf('-[')

    if (arbitraryStart > 0) {
      return (
        /^[a-z][\w-]*$/iu.test(value.slice(0, arbitraryStart)) &&
        isWrapped(value.slice(arbitraryStart + 1), '[', ']') &&
        value.length > arbitraryStart + 3
      )
    }
  }

  return /^[a-z][\w-]*$/iu.test(value)
}

/**
 * Validate numeric, arbitrary, and custom-property opacity syntax.
 */
function isValidOpacity(value: string): boolean {
  if (!value) {
    return false
  }

  if (isWrapped(value, '[', ']')) {
    return value.length > 2
  }

  if (isWrapped(value, '(', ')')) {
    return CUSTOM_PROPERTY_REGEX.test(value.slice(1, -1))
  }

  return /^(?:\d+(?:\.\d+)?|\.\d+)%?$/u.test(value)
}

/**
 * Check whether a value has the requested opening and closing delimiters.
 */
function isWrapped(value: string, open: string, close: string): boolean {
  return value.startsWith(open) && value.endsWith(close)
}

/**
 * Decode arbitrary-value underscores while preserving escaped underscores.
 */
function decodeArbitraryValue(value: string): string {
  let decoded = ''

  for (let index = 0; index < value.length; index++) {
    const char = value[index]

    if (char === '\\' && value[index + 1] === '_') {
      decoded += '_'
      index++
    } else {
      decoded += char === '_' ? ' ' : char
    }
  }

  return decoded
}

function variantSuffixes(segments: string[]) {
  const validSuffix = Array.from({ length: segments.length + 1 }, () => false)

  validSuffix[segments.length] = true

  for (let index = segments.length - 1; index >= 0; index--) {
    validSuffix[index] =
      validSuffix[index + 1] && isValidVariant(segments[index])
  }

  return validSuffix
}

function parseVariantUtility(
  segments: string[],
  validSuffix: boolean[],
  start: number,
  end: number,
): TailwindColorUtility | null {
  let offset = 0
  let validPrefix = true

  for (let index = 0; index < segments.length; index++) {
    const body = segments[index]
    const parsed = parseBody(body)

    if (parsed && validPrefix && validSuffix[index + 1]) {
      return {
        ...parsed,
        end: index === segments.length - 1 ? end : start + offset + body.length,
        start,
        variants: segments.slice(0, index),
      }
    }

    validPrefix &&= isValidVariant(body)
    offset += body.length + 1
  }

  return null
}
