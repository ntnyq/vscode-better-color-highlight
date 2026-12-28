import { hexARGBToRgb } from '../../shared/color'
import type { RgbaColor } from '../../shared/color/presentation'
import { isNonEmptyString, isMember } from '../../shared/guards'
import type { ColorSourceKind } from '../detection'
import { parseAndroidColor } from '../strategies/android-colors'
import {
  formatDartColor,
  formatDartColorWithAlphaDelta,
  isDartColorSource,
} from '../strategies/dart-colors'
import { parseSwiftColor } from '../strategies/swift-colors'
import { parseUnityColor } from '../strategies/unity-colors'
import { isAndroidResourceXml } from './source-context'

/**
 * Whole-value HEX check for an Android XML color selected for editing.
 */
const ANDROID_XML_HEX_REGEX = /^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/iu

/**
 * Capture the packed ARGB literal inside a Kotlin Compose Color call.
 */
const COMPOSE_ARGB_HEX_REGEX = /^Color\(\s*(?<hex>0x[a-f\d]{8})(?:u?l)?\s*\)$/iu

/**
 * Document context and selected text used to choose a color formatter.
 */
interface ResolveColorSourceKindOptions {
  /**
   * Path or URI used to distinguish Android resources from other XML.
   */
  readonly filePath?: string

  /**
   * VS Code language identifier that selects the candidate parsers.
   */
  readonly languageId: string

  /**
   * Exact text of the color expression to reparse before editing.
   */
  readonly sourceText: string
}

/**
 * Source syntax identifiers accepted in color command arguments.
 */
const COLOR_SOURCE_KINDS: ReadonlySet<ColorSourceKind> = new Set([
  'android-xml-hex',
  'compose-argb-hex',
  'dart',
  'android-color',
  'swift-color',
  'unity-color',
])

/**
 * Validate source syntax metadata received from command payloads.
 *
 * @param value - Unvalidated command argument.
 * @returns True for a supported native formatter identifier.
 */
export function isColorSourceKind(value: unknown): value is ColorSourceKind {
  return typeof value === 'string' && isMember(COLOR_SOURCE_KINDS, value)
}

/**
 * Resolve source-specific presentation behavior from document context.
 *
 * @param options - Document language, resource path, and exact matched text.
 * @returns The native syntax to preserve, or undefined for generic editing.
 */
export function resolveColorSourceKind({
  filePath,
  languageId,
  sourceText,
}: ResolveColorSourceKindOptions): ColorSourceKind | undefined {
  if (languageId === 'dart' && isDartColorSource(sourceText)) {
    return 'dart'
  }

  if (isComposeLiteral(languageId, sourceText)) {
    return 'compose-argb-hex'
  }

  if (isAndroidSource(languageId, sourceText)) {
    return 'android-color'
  }

  if (languageId === 'swift' && parseSwiftColor(sourceText)) {
    return 'swift-color'
  }

  if (languageId === 'csharp' && parseUnityColor(sourceText)) {
    return 'unity-color'
  }

  if (isResourceColor(languageId, filePath, sourceText)) {
    return 'android-xml-hex'
  }

  return undefined
}

function isComposeLiteral(languageId: string, sourceText: string) {
  return languageId === 'kotlin' && COMPOSE_ARGB_HEX_REGEX.test(sourceText)
}

function isResourceColor(
  languageId: string,
  filePath: string | undefined,
  sourceText: string,
) {
  return (
    languageId === 'xml' &&
    isAndroidResourceXml(languageId, filePath) &&
    ANDROID_XML_HEX_REGEX.test(sourceText)
  )
}

function isAndroidSource(languageId: string, sourceText: string) {
  return (
    (languageId === 'kotlin' || languageId === 'java') &&
    parseAndroidColor(sourceText, languageId) !== null
  )
}

/**
 * Whether a source syntax serializes alpha before RGB channels.
 *
 * @param sourceKind - Syntax recorded by the detector, if any.
 * @returns Whether HEX presentations should use alpha-first byte order.
 */
export function isArgbSourceKind(sourceKind?: ColorSourceKind): boolean {
  return (
    sourceKind === 'android-xml-hex' ||
    sourceKind === 'compose-argb-hex' ||
    sourceKind === 'dart'
  )
}

/**
 * Format a resolved color using its original language-specific syntax.
 * Pass the document language to retain Kotlin/Java comment semantics.
 *
 * @param color - Replacement channels from the color picker.
 * @param sourceText - Original expression supplying the formatting style.
 * @param sourceKind - Syntax identified for this specific range.
 * @param languageId - Document language used to interpret Android comments.
 * @returns Replacement expression, or null if the native edit is unsupported.
 */
export function formatColorForSource(
  color: RgbaColor,
  sourceText: string,
  sourceKind: ColorSourceKind,
  languageId?: string,
): string | null {
  switch (sourceKind) {
    case 'android-color': {
      return formatAndroidSource(sourceText, languageId, color)
    }
    case 'swift-color': {
      return formatSwiftSource(sourceText, color)
    }
    case 'unity-color': {
      return parseUnityColor(sourceText)?.format(color) ?? null
    }
    case 'android-xml-hex': {
      return ANDROID_XML_HEX_REGEX.test(sourceText)
        ? formatAndroidXmlHex(color, sourceText)
        : null
    }
    case 'compose-argb-hex': {
      return formatComposeArgbHex(color, sourceText)
    }
    case 'dart': {
      return formatDartColor(color, sourceText)
    }
  }

  throw new Error('Unsupported color format')
}

function formatAndroidSource(
  sourceText: string,
  languageId: string | undefined,
  color: RgbaColor,
): string | null {
  return parseAndroidColor(sourceText, languageId)?.format(color) ?? null
}

function formatSwiftSource(
  sourceText: string,
  color: RgbaColor,
): string | null {
  return parseSwiftColor(sourceText)?.format(color) ?? null
}

/**
 * Adjust alpha while preserving the original language-specific syntax.
 * Pass the document language to retain Kotlin/Java comment semantics.
 *
 * @param delta - Signed change in opacity on the 0–1 scale.
 * @param sourceText - Original expression to reparse at native precision.
 * @param sourceKind - Syntax used to parse and rewrite the expression.
 * @param languageId - Document language used to interpret Android comments.
 * @returns Updated expression with clamped alpha, or null if editing fails.
 */
export function formatColorForSourceWithAlphaDelta(
  delta: number,
  sourceText: string,
  sourceKind: ColorSourceKind,
  languageId?: string,
): string | null {
  if (sourceKind === 'dart') {
    return formatDartColorWithAlphaDelta(delta, sourceText)
  }

  if (
    sourceKind === 'android-color' ||
    sourceKind === 'swift-color' ||
    sourceKind === 'unity-color'
  ) {
    const parsers = {
      'android-color': (text: string) => parseAndroidColor(text, languageId),
      'swift-color': parseSwiftColor,
      'unity-color': parseUnityColor,
    }
    const parsed = parsers[sourceKind](sourceText)

    if (!parsed) {
      return null
    }

    const alpha = Math.min(1, Math.max(0, parsed.color.a + delta))

    return parsed.formatAlpha
      ? parsed.formatAlpha(alpha)
      : parsed.format({ ...parsed.color, a: alpha })
  }

  const color = parsePackedArgbSource(sourceText, sourceKind)

  if (!color) {
    return null
  }

  return formatColorForSource(
    { ...color, a: Math.min(Math.max(color.a + delta, 0), 1) },
    sourceText,
    sourceKind,
  )
}

/**
 * Parse packed Android or Compose ARGB source into RGBA channels.
 */
function parsePackedArgbSource(
  sourceText: string,
  sourceKind: ColorSourceKind,
): RgbaColor | null {
  let hex: string | undefined

  if (
    sourceKind === 'android-xml-hex' &&
    ANDROID_XML_HEX_REGEX.test(sourceText)
  ) {
    hex = sourceText
  } else if (sourceKind === 'compose-argb-hex') {
    hex = sourceText.match(COMPOSE_ARGB_HEX_REGEX)?.groups?.hex
  }

  if (!isNonEmptyString(hex)) {
    return null
  }

  const color = hexARGBToRgb(hex)

  return color ? { a: color.a ?? 1, b: color.b, g: color.g, r: color.r } : null
}

/**
 * Format Android XML HEX while retaining explicit alpha and letter case.
 */
function formatAndroidXmlHex(color: RgbaColor, sourceText: string): string {
  const channelCount = sourceText.length - 1
  const includeAlpha = color.a < 1 || channelCount === 4 || channelCount === 8

  return formatArgbHex(color, '#', includeAlpha, sourceText)
}

/**
 * Format a Compose Color constructor with packed ARGB channels.
 */
function formatComposeArgbHex(
  color: RgbaColor,
  sourceText: string,
): string | null {
  const sourceHex = sourceText.match(COMPOSE_ARGB_HEX_REGEX)?.groups?.hex

  if (!isNonEmptyString(sourceHex)) {
    return null
  }

  const hex = formatArgbHex(
    color,
    sourceHex.startsWith('0X') ? '0X' : '0x',
    true,
    sourceHex,
  )

  return sourceText.replace(sourceHex, hex)
}

/**
 * Serialize optional alpha before RGB using the source HEX letter case.
 */
function formatArgbHex(
  color: RgbaColor,
  prefix: '#' | '0x' | '0X',
  includeAlpha: boolean,
  sourceText: string,
): string {
  const alpha = includeAlpha ? toHexByte(color.a * 255) : ''
  const rgb = `${toHexByte(color.r)}${toHexByte(color.g)}${toHexByte(color.b)}`
  const channels = `${alpha}${rgb}`

  return `${prefix}${shouldUseUppercaseHex(sourceText) ? channels.toUpperCase() : channels}`
}

/**
 * Clamp and round a channel to a two-digit hexadecimal byte.
 */
function toHexByte(value: number): string {
  return Math.round(Math.min(Math.max(value, 0), 255))
    .toString(16)
    .padStart(2, '0')
}

/**
 * Check whether the source uses uppercase HEX letters exclusively.
 */
function shouldUseUppercaseHex(sourceText: string): boolean {
  const letters = sourceText.replaceAll(/[^a-f]/giu, '')

  return /[A-F]/u.test(letters) && !/[a-f]/u.test(letters)
}
