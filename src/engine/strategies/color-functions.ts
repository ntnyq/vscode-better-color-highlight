import { hexToRgb, rgbString } from '../../shared/color'
import { isNonEmptyString } from '../../shared/guards'
import type { ColorMatch } from '../detection'
import { arbitrateColorMatches } from '../detection/color-match'
import {
  formatCssColor,
  parseCssColorExpression,
  scanCssColorFunctions,
} from './css-color/parser'

/**
 * Hyprland rgba() syntax with six or eight unprefixed HEX digits.
 */
const HYPRLAND_RGBA_HEX_REGEX =
  /(?<hyprlandRgba>rgba\(\s*(?<hex>[a-f\d]{6}(?:[a-f\d]{2})?)\s*\))/giu

/**
 * Short, semicolon-terminated custom property values to test for bare color
 * channels. The first value character must be non-whitespace so the bounded
 * value cannot repeatedly consume the leading whitespace on a missing ';'.
 */
const CSS_VAR_SHORTHAND_REGEX =
  /(?<![-\w])(?<propName>--[\w-]+)\s*:\s*(?<value>[^\s;{}][^;{}]{0,255});/giu

/**
 * Color functions that can supply the missing wrapper around a channel list.
 */
type ShorthandSpace = 'hsl' | 'lab' | 'lch' | 'oklab' | 'oklch' | 'rgb'

/**
 * Detect balanced, statically resolvable CSS color functions.
 *
 * @param text - Source containing CSS calls, shorthand declarations, or
 *   Hyprland colors.
 * @returns Complete color expressions with nested matches removed.
 */
export function findColorFunctions(text: string): ColorMatch[] {
  const matches: ColorMatch[] = []

  // Visit closing parentheses right to left so a parent precedes its children.
  // Only a valid parent can suppress the nested calls inside its range.
  const candidates = scanCssColorFunctions(text)
  let acceptedStart = text.length

  for (let index = candidates.length - 1; index >= 0; index--) {
    const candidate = candidates[index]

    if (candidate.start >= acceptedStart) {
      continue
    }

    const parsed = parseCssColorExpression(candidate.source)

    if (!parsed) {
      continue
    }

    acceptedStart = candidate.start
    matches.push({
      start: candidate.start,
      end: candidate.end,
      color: formatCssColor(parsed),
    })
  }

  const hyprland = findHyprlandRgbaHexColors(text)
  const shorthands = findCssVariableShorthands(text)

  if (hyprland.length === 0 && shorthands.length === 0) {
    matches.reverse()

    return matches
  }

  return arbitrateColorMatches([...matches, ...hyprland, ...shorthands])
}

/**
 * Resolve raw shorthand values such as "255 0 0" or "0 100% 50%".
 *
 * @param value - Channel list with an optional priority annotation.
 * @param hint - Property name whose suffix can identify the color space.
 * @returns A resolved CSS color, or null if the space or channels are invalid.
 */
export function resolveShorthandColor(
  value: string,
  hint?: string,
): string | null {
  const normalized = value.replaceAll(/!important\b/gu, '').trim()
  const parts = normalized.split(/\s+/u).filter(Boolean)

  if (parts.length < 3) {
    return null
  }

  let space = inferShorthandSpace(hint)

  if (!space) {
    const looksLikeHsl = parts[1]?.endsWith('%') && parts[2]?.endsWith('%')
    const looksLikeRgb = parts.slice(0, 3).every(part => !part.endsWith('%'))

    if (looksLikeHsl) {
      space = 'hsl'
    } else if (looksLikeRgb) {
      space = 'rgb'
    }
  }

  return space ? parseShorthandValue(normalized, space) : null
}

/**
 * Parse a CSS custom-property channel shorthand.
 *
 * @param value - Component list without its enclosing function.
 * @param space - Function name used to interpret the components.
 * @returns Formatted color, or null if the wrapped expression fails to parse.
 */
export function parseShorthandValue(
  value: string,
  space: ShorthandSpace,
): string | null {
  const parsed = parseCssColorExpression(`${space}(${value.trim()})`)

  return parsed ? formatCssColor(parsed) : null
}

/**
 * Detect Hyprland rgba() functions containing packed hexadecimal channels.
 */
function findHyprlandRgbaHexColors(text: string): ColorMatch[] {
  const matches: ColorMatch[] = []

  for (const match of text.matchAll(HYPRLAND_RGBA_HEX_REGEX)) {
    const fullMatch = match.groups?.hyprlandRgba
    const hex = match.groups?.hex

    if (!isNonEmptyString(fullMatch) || !isNonEmptyString(hex)) {
      continue
    }

    const start = match.index

    if (start > 0 && /[-\w]/u.test(text[start - 1])) {
      continue
    }

    const result = hexToRgb(`#${hex}`)

    if (!result) {
      continue
    }

    matches.push({
      start,
      end: start + fullMatch.length,
      color: rgbString(result.r, result.g, result.b, result.a),
    })
  }

  return matches
}

/**
 * Detect channel shorthand declarations whose property names identify a space.
 */
function findCssVariableShorthands(text: string): ColorMatch[] {
  const matches: ColorMatch[] = []

  for (const match of text.matchAll(CSS_VAR_SHORTHAND_REGEX)) {
    const propertyName = match.groups?.propName
    const value = match.groups?.value

    if (!isNonEmptyString(propertyName) || !isNonEmptyString(value)) {
      continue
    }

    // Bound candidate lengths here; the CSS parser validates numeric syntax.
    const space = inferShorthandSpace(propertyName)

    if (!space) {
      continue
    }

    const color = parseShorthandValue(value, space)

    if (!isNonEmptyString(color)) {
      continue
    }

    const start = match.index

    matches.push({
      start,
      end: start + match[0].length,
      color,
      editMode: 'read-only',
    })
  }

  return matches
}

/**
 * Infer a shorthand color space from a variable name suffix.
 */
function inferShorthandSpace(name?: string): ShorthandSpace | null {
  if (!isNonEmptyString(name)) {
    return null
  }

  const match = name
    .toLowerCase()
    .match(/(?:^|[-_])(?<space>oklch|oklab|rgb|hsl|lch|lab)$/u)

  const space = match?.groups?.space

  return space === 'hsl' ||
    space === 'lab' ||
    space === 'lch' ||
    space === 'oklab' ||
    space === 'oklch' ||
    space === 'rgb'
    ? space
    : null
}
