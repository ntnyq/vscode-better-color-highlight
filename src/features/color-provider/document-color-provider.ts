import {
  Color,
  ColorInformation,
  ColorPresentation,
  Range,
  TextEdit,
  workspace,
} from 'vscode'
import type { CancellationToken, TextDocument } from 'vscode'
import type { ColorMatch, StrategyContext } from '../../engine/detection'
import {
  getStrategies,
  shouldProcessLanguage,
} from '../../engine/detection/registry'
import { runColorDetectors } from '../../engine/detection/run-detectors'
import {
  formatColorForSource,
  resolveColorSourceKind,
} from '../../engine/presentation/source-color'
import { preserveHexStyle } from '../../extension/commands/source-format'
import { config } from '../../extension/config'
import {
  formatColorPresentation,
  getColorPresentationsFromRgba,
  parseResolvedColor,
} from '../../shared/color/presentation'
import type { ColorPresentationFormat } from '../../shared/color/presentation'
import { readObjectConfigValue } from '../../shared/config-value'
import { logger } from '../../shared/logger'

/**
 * Display order of generic color replacements in the native picker.
 */
const PRESENTATION_FORMATS: readonly ColorPresentationFormat[] = [
  'hex',
  'rgb',
  'hsl',
  'oklch',
]

/**
 * Upper bound on native color entries returned for one document.
 */
const MAX_DOCUMENT_COLOR_COUNT = 10_000

/**
 * Detect colors for VS Code's native document color provider.
 *
 * @param document - Document requested by VS Code
 * @param cancellationToken - Provider request cancellation token
 * @returns Native color information for supported matches
 */
export async function provideDocumentColors(
  document: TextDocument,
  cancellationToken: CancellationToken,
): Promise<ColorInformation[]> {
  if (
    !config.enable ||
    !config.enableColorPicker ||
    cancellationToken.isCancellationRequested ||
    !shouldProcessLanguage(document.languageId, config.languages)
  ) {
    return []
  }

  const text = document.getText()
  const version = document.version
  if (config.maxFileSize > 0 && text.length > config.maxFileSize) {
    return []
  }

  const context: StrategyContext = {
    ansiPalette: readObjectConfigValue(config, 'ansiPalette', {}),
    languageId: document.languageId,
    signal: cancellationToken,
    filePath: document.uri.toString(),
    namedColorMatchMode: config.namedColorMatchMode,
    tailwindColorMode: config.tailwindColorMode,
    tailwindStylesheetPaths: config.tailwindStylesheetPaths,
    resolveScssVariablesAcrossFiles: config.resolveScssVariablesAcrossFiles,
    scssLoadPaths: config.scssLoadPaths,
    resolveCssVariablesAcrossFiles: config.resolveCssVariablesAcrossFiles,
    cssVariablePaths: config.cssVariablePaths,
    cssVariableTrustedSelectors: config.cssVariableTrustedSelectors,
    designTokenJsonMode: config.designTokenJsonMode,
    resolveDesignTokensAcrossFiles: config.resolveDesignTokensAcrossFiles,
    useARGB: config.useARGB,
    workspaceIsTrusted: workspace.isTrusted,
  }
  const matches = await runColorDetectors({
    context,
    detectors: getStrategies(
      document.languageId,
      config,
      document.uri.toString(),
    ),
    onDetectorError: message => logger.error(message),
    text,
  })

  if (
    cancellationToken.isCancellationRequested ||
    document.isClosed ||
    document.version !== version
  ) {
    return []
  }

  return createColorInformation(document, matches)
}

/**
 * Convert resolved detector matches to deduplicated native color information.
 *
 * @param document - Source document used for offset conversion
 * @param matches - Resolved detector matches
 * @returns Native color information with normalized channels
 */
export function createColorInformation(
  document: TextDocument,
  matches: readonly ColorMatch[],
): ColorInformation[] {
  const seen = new Set<string>()
  const result: ColorInformation[] = []

  for (const match of matches) {
    if (match.editMode === 'read-only') {
      continue
    }

    const key = `${match.start}:${match.end}:${match.color}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)

    const color = parseResolvedColor(match.color)
    if (!color) {
      continue
    }

    const start = document.positionAt(match.start)
    const end = document.positionAt(match.end)
    const range = new Range(start, end)
    const nativeColor = new Color(
      color.r / 255,
      color.g / 255,
      color.b / 255,
      color.a,
    )
    result.push(new ColorInformation(range, nativeColor))

    if (result.length >= MAX_DOCUMENT_COLOR_COUNT) {
      break
    }
  }

  return result
}

/**
 * Build native replacement presentations for a selected color.
 *
 * @param color - VS Code color with normalized channels
 * @param context - Document and source range selected by VS Code
 * @returns HEX, RGB, HSL, and OKLCH replacement presentations
 */
export function provideColorPresentations(
  color: Color,
  context: { readonly document: TextDocument; readonly range: Range },
): ColorPresentation[] {
  const normalized = {
    r: clampNormalizedChannel(color.red),
    g: clampNormalizedChannel(color.green),
    b: clampNormalizedChannel(color.blue),
    a: clampNormalizedChannel(color.alpha),
  }
  const rgba = {
    r: normalizedChannelToByte(normalized.r),
    g: normalizedChannelToByte(normalized.g),
    b: normalizedChannelToByte(normalized.b),
    a: normalized.a,
  }
  const sourceText = context.document.getText(context.range)
  const sourceKind = resolveColorSourceKind({
    filePath: context.document.uri.toString(),
    languageId: context.document.languageId,
    sourceText,
  })
  if (sourceKind) {
    const value = formatColorForSource(
      {
        r: normalized.r * 255,
        g: normalized.g * 255,
        b: normalized.b * 255,
        a: normalized.a,
      },
      sourceText,
      sourceKind,
      context.document.languageId,
    )
    return value ? [createColorPresentation(value, context.range)] : []
  }

  const presentations = getColorPresentationsFromRgba(rgba, {
    useARGB: config.useARGB,
  })

  if (/^0x[\da-f]{6}(?:[\da-f]{2})?$/iu.test(sourceText)) {
    return [
      createColorPresentation(
        preserveHexStyle(presentations.hex, sourceText),
        context.range,
      ),
    ]
  }

  return PRESENTATION_FORMATS.map(format =>
    createColorPresentation(
      formatColorPresentation(presentations, format),
      context.range,
    ),
  )
}

/**
 * Build one native color presentation that replaces the selected range.
 */
function createColorPresentation(
  value: string,
  range: Range,
): ColorPresentation {
  const presentation = new ColorPresentation(value)
  presentation.textEdit = TextEdit.replace(range, value)
  return presentation
}

/**
 * Convert a normalized channel to the nearest byte.
 *
 * @param value - Channel in the nominal 0-1 range
 * @returns Integer byte in the 0-255 range
 */
function normalizedChannelToByte(value: number): number {
  return Math.round(clampNormalizedChannel(value) * 255)
}

/**
 * Clamp a normalized color channel.
 *
 * @param value - Channel value
 * @returns Value in the inclusive 0-1 range
 */
function clampNormalizedChannel(value: number): number {
  return Math.min(Math.max(value, 0), 1)
}
