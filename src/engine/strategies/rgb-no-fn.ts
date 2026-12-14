import { rgbString } from '../../shared/color'
import type { ColorMatch } from '../detection'
import { createCssMathContextChecker } from './shared/css-math-context'

/**
 * Unsigned channel with at most five characters including the decimal point.
 */
const RGB_CHANNEL = String.raw`(?=[.\d]{1,5}(?![.\d]))(?:\d+(?:\.\d*)?|\.\d+)`

/**
 * Comma with optional whitespace on the same line.
 */
const COMMA_SEPARATOR = String.raw`[^\S\r\n]*,[^\S\r\n]*`

/**
 * Whitespace between bare RGB channels that excludes CR and LF.
 */
const SPACE_SEPARATOR = String.raw`[^\S\r\n]+`

/**
 * Match three channels with consistent separators and numeric token boundaries.
 */
const RGB_NO_FN_REGEX = new RegExp(
  String.raw`(?<![\w.+-])${RGB_CHANNEL}(?:${COMMA_SEPARATOR}${RGB_CHANNEL}${COMMA_SEPARATOR}|${SPACE_SEPARATOR}${RGB_CHANNEL}${SPACE_SEPARATOR})${RGB_CHANNEL}(?=[;\s<]|$)`,
  'gu',
)

/**
 * Detect bare RGB triplets not wrapped in rgb() function.
 * e.g. "255, 0, 128" or "255 0 128"
 *
 * @param text - The document text to scan for bare RGB triplets
 * @returns Array of color matches found in the text
 */
export function findRgbNoFunction(text: string): ColorMatch[] {
  const matches: ColorMatch[] = []
  const isInMath = createCssMathContextChecker(text)

  for (const m of text.matchAll(RGB_NO_FN_REGEX)) {
    if (isInMath(m.index ?? 0)) {
      continue
    }
    const [red, green, blue] = m[0].split(/[,\s]+/u)
    const r = Number(red)
    const g = Number(green)
    const b = Number(blue)

    // Validate RGB range
    if (![r, g, b].every(channel => channel >= 0 && channel <= 255)) {
      continue
    }
    // Skip likely non-color numbers (e.g. version numbers, dates)
    if (r === 0 && g === 0 && b === 0) {
      continue
    }

    const start = m.index ?? 0
    const end = start + m[0].length

    matches.push({
      start,
      end,
      color: rgbString(Math.round(r), Math.round(g), Math.round(b)),
      editMode: 'read-only',
    })
  }

  return matches
}
