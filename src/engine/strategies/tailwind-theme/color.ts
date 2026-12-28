import { rgbString } from '../../../shared/color'
import { NAMED_COLORS } from '../../../shared/constants'
import { findColorFunctions } from '../color-functions'
import { findHexRGBA } from '../hex'

/**
 * Resolve one complete CSS color value using the extension's color parsers.
 *
 * @param value - A single theme expression or decoded arbitrary color.
 * @returns The resolved RGB string, or null if any non-whitespace text remains
 *   unmatched.
 */
export function resolveTailwindColorValue(
  value: string,
): Promise<string | null> {
  return Promise.resolve(resolveTailwindColorValueImmediately(value))
}

/**
 * Synchronous resolver for the static base-palette detector.
 *
 * @param value - A complete literal without a utility prefix or opacity
 *   modifier.
 * @returns An rgb() or rgba() string, or null for an unsupported expression.
 */
export function resolveTailwindColorValueImmediately(
  value: string,
): string | null {
  const normalized = value.trim()
  const functional = findColorFunctions(normalized).at(0)

  if (functional?.start === 0 && functional.end === normalized.length) {
    return functional.color
  }

  const hex = findHexRGBA(normalized).at(0)

  if (hex?.start === 0 && hex.end === normalized.length) {
    return hex.color
  }

  const named = NAMED_COLORS.get(normalized.toLowerCase())

  return named ? rgbString(named[0], named[1], named[2]) : null
}
