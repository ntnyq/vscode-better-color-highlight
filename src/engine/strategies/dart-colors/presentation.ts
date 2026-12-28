import type { RgbaColor } from '../../../shared/color/presentation'
import { parseDartColorSource, type ParsedDartColorSource } from './parser'

/**
 * Check whether source text is a supported Dart color expression.
 *
 * @param text - Complete Dart expression selected for editing.
 * @returns True for supported constructors and read-only Material names.
 */
export function isDartColorSource(text: string): boolean {
  return parseDartColorSource(text) !== null
}

/**
 * Format a color using the editable Dart constructor style of the source.
 *
 * @param color - Replacement channels for the picker edit.
 * @param sourceText - Original Dart expression used to select a constructor.
 * @returns A replacement constructor, or null for Material names and
 *   unsupported input.
 */
export function formatDartColor(
  color: RgbaColor,
  sourceText: string,
): string | null {
  const source = parseDartColorSource(sourceText)

  if (!source || source.kind === 'material') {
    return null
  }

  return formatParsedDartColor(color, source)
}

/**
 * Format an alpha adjustment while preserving source floating-point channels.
 *
 * @param delta - Signed change in opacity on the 0–1 scale.
 * @param sourceText - Complete expression to reparse before adjusting opacity.
 * @returns A constructor with clamped alpha, or null for a read-only or invalid
 *   source.
 */
export function formatDartColorWithAlphaDelta(
  delta: number,
  sourceText: string,
): string | null {
  const source = parseDartColorSource(sourceText)

  if (!source || source.kind === 'material') {
    return null
  }

  return formatParsedDartColor(
    { ...source.color, a: source.color.a + delta },
    source,
  )
}

/**
 * Format a color in its parsed Dart constructor form, excluding material names.
 */
function formatParsedDartColor(
  color: RgbaColor,
  source: ParsedDartColorSource,
): string | null {
  const alpha = toByte(color.a * 255)
  const red = toByte(color.r)
  const green = toByte(color.g)
  const blue = toByte(color.b)

  switch (source.kind) {
    case 'hex': {
      return `Color(0x${toHexByte(alpha)}${toHexByte(red)}${toHexByte(green)}${toHexByte(blue)})`
    }
    case 'fromARGB': {
      return `Color.fromARGB(${alpha}, ${red}, ${green}, ${blue})`
    }
    case 'fromRGBO': {
      return `Color.fromRGBO(${red}, ${green}, ${blue}, ${formatNormalizedComponent(color.a)})`
    }
    case 'from': {
      const colorSpace = source.hasExplicitSrgbColorSpace
        ? ', colorSpace: ColorSpace.sRGB'
        : ''

      return (
        'Color.from(' +
        `alpha: ${formatNormalizedComponent(color.a)}, ` +
        `red: ${formatNormalizedComponent(color.r / 255)}, ` +
        `green: ${formatNormalizedComponent(color.g / 255)}, ` +
        `blue: ${formatNormalizedComponent(color.b / 255)}${colorSpace})`
      )
    }
    case 'material': {
      return null
    }
  }

  throw new Error('Unsupported color format')
}

/**
 * Clamp and round a color channel to an integer byte.
 */
function toByte(value: number): number {
  return Math.round(Math.min(Math.max(value, 0), 255))
}

/**
 * Serialize a byte as two hexadecimal digits.
 */
function toHexByte(value: number): string {
  return value.toString(16).padStart(2, '0')
}

/**
 * Clamp a normalized channel and format it with limited floating-point noise.
 */
function formatNormalizedComponent(value: number): string {
  const normalized = Math.min(Math.max(value, 0), 1)

  return String(Number(normalized.toPrecision(15)))
}
