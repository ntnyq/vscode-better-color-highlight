import { hslToRgb, rgbString } from '../../shared/color'
import type { ColorMatch } from '../detection'
import { createCssMathContextChecker } from './shared/css-math-context'

/**
 * Regex for bare HSL triplets (not wrapped in hsl() function).
 * e.g. "210, 50%, 50%" or "210 50% 50%"
 *
 * Separators permit horizontal whitespace or a comma with optional whitespace.
 * Hue: number optionally with deg/grad/rad/turn unit
 * Saturation and lightness must end with %
 */
const HSL_NO_FN_REGEX =
  /(?<![\w.+-])(?<hue>[+-]?[\d.]+(?:deg|grad|rad|turn)?)(?<first>[^\S\r\n]*,[^\S\r\n]*|[^\S\r\n]+)(?<saturation>[\d.]+)%(?<second>[^\S\r\n]*,[^\S\r\n]*|[^\S\r\n]+)(?<lightness>[\d.]+)%(?=[;\s<]|$)/giu

/**
 * Detect bare HSL triplets not wrapped in hsl() function.
 * e.g. "210, 50%, 50%" or "210 50% 50%"
 *
 * @param text - The document text to scan for bare HSL triplets
 * @returns Array of color matches found in the text
 */
export function findHslNoFunction(text: string): ColorMatch[] {
  const matches: ColorMatch[] = []
  const isInMath = createCssMathContextChecker(text)

  for (const m of text.matchAll(HSL_NO_FN_REGEX)) {
    if (isInMath(m.index)) {
      continue
    }

    const { first, hue, lightness, saturation, second } = m.groups ?? {}

    if (!hue || !sameSeparator(first, second)) {
      continue
    }

    const h = parseAngle(hue.toLowerCase())
    const s = Number(saturation) / 100
    const l = Number(lightness) / 100

    // Validate HSL ranges
    if (invalidHsl(h, s, l)) {
      continue
    }

    const [r, g, b] = hslToRgb(h, s, l)

    if (r === 0 && g === 0 && b === 0) {
      continue
    }

    const start = m.index
    const end = start + m[0].length

    matches.push({
      start,
      end,
      color: rgbString(r, g, b),
      editMode: 'read-only',
    })
  }

  return matches
}

function invalidHsl(h: number, s: number, l: number) {
  return !Number.isFinite(h) || !(s >= 0 && s <= 1 && l >= 0 && l <= 1)
}

/**
 * Parse angle value in degrees from various CSS angle units.
 *
 * @param value - The angle string (e.g. "90deg", "100grad", "1.57rad", "0.25turn")
 * @returns The angle in degrees
 */
function parseAngle(value: string): number {
  const num = Number(value.replace(/(?:deg|grad|rad|turn)$/u, ''))

  if (value.endsWith('grad')) {
    return (num * 360) / 400
  }

  if (value.endsWith('rad')) {
    return (num * 180) / Math.PI
  }

  if (value.endsWith('turn')) {
    return num * 360
  }

  return num
}

function sameSeparator(first: string, second: string) {
  return (
    Boolean(first) &&
    Boolean(second) &&
    first.includes(',') === second.includes(',')
  )
}
