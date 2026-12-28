import {
  type TextEditorDecorationType,
  type TextEditor,
  type Range,
  Range as VscodeRange,
} from 'vscode'
import type {
  CancellationSignal,
  ColorMatch,
  ColorMatchGroup,
} from '../../engine/detection'
import { getStrategies } from '../../engine/detection/registry'
import { runColorDetectors } from '../../engine/detection/run-detectors'
import { config } from '../../extension/config'
import { readObjectConfigValue } from '../../shared/config-value'
import { isCancelled } from '../../shared/guards'
import { logger } from '../../shared/logger'
import type { DecorationTypeCache } from './decorations/decoration-type'
import { clearHighlightState } from './state'
import type {
  HighlightRunConfig,
  StrategyRunOptions,
  MarkerType,
} from './types'

/**
 * Maximum distinct colors decorated in one editor scan.
 */
export const MAX_HIGHLIGHT_COLOR_COUNT = 256

/**
 * Maximum decorated ranges across all colors in one editor scan.
 */
export const MAX_HIGHLIGHT_MATCH_COUNT = 10_000

/**
 * Cancellation handle and read-only signal shared by a single highlight run.
 */
export interface HighlightRunCancellation {
  /**
   * Mark the associated strategy run as superseded.
   */
  readonly cancel: () => void

  /**
   * Cancellation state passed to color detectors.
   */
  readonly signal: CancellationSignal
}

/**
 * Create a cancellable signal for one color highlight run.
 */
export function createHighlightRunCancellation(): HighlightRunCancellation {
  let isCancellationRequested = false

  return {
    cancel() {
      isCancellationRequested = true
    },
    signal: {
      get isCancellationRequested() {
        return isCancellationRequested
      },
    },
  }
}

/**
 * Log active detection failures and invalidate their completed-run signature.
 */
export function handleHighlightRunError(
  error: unknown,
  cancellation: HighlightRunCancellation,
  currentSignature: string | undefined,
): string | undefined {
  if (isCancelled(cancellation.signal)) {
    return currentSignature
  }

  logger.error(
    `Color detection failed: ${error instanceof Error ? error.toString() : String(error)}`,
  )

  return undefined
}

/**
 * Clear a completed run's cancellation handle while preserving newer runs.
 */
export function retainActiveCancellation(
  activeCancellation: HighlightRunCancellation | undefined,
  completedCancellation: HighlightRunCancellation,
): HighlightRunCancellation | undefined {
  return activeCancellation === completedCancellation
    ? undefined
    : activeCancellation
}

/**
 * Log retained match and color counts when highlight results were truncated.
 */
export function logHighlightTruncation(
  filePath: string,
  {
    detectedMatchCount,
    retainedMatchCount,
    retainedColorCount,
    truncated,
  }: {
    detectedMatchCount: number
    retainedMatchCount: number
    retainedColorCount: number
    truncated: boolean
  },
) {
  if (!truncated) {
    return
  }

  logger.info(
    `[debug] Truncated ${detectedMatchCount} detected matches to ${retainedMatchCount} matches and ${retainedColorCount} colors for ${filePath}`,
  )
}

/**
 * Create a stable signature for the current text revision, language, and
 * config.
 *
 * @param textRevision - The current debounced document text revision
 * @param dependencyRevision - Revision of external color sources used by the
 *   scan
 * @param languageId - The document language
 * @param highlightConfig - The highlight configuration snapshot
 * @returns Serialized signature for detecting unchanged highlight runs
 */
export function createHighlightRunSignature(
  textRevision: number,
  dependencyRevision: number,
  languageId: string,
  highlightConfig: HighlightRunConfig,
): string {
  return JSON.stringify({
    languageId,
    textRevision,
    dependencyRevision,

    enable: highlightConfig.enable,
    languages: highlightConfig.languages,
    useARGB: highlightConfig.useARGB,
    matchAnsiEscapeCodes: highlightConfig.matchAnsiEscapeCodes,
    ansiPalette: readObjectConfigValue(highlightConfig, 'ansiPalette', {}),
    matchWords: highlightConfig.matchWords,
    namedColorMatchMode: highlightConfig.namedColorMatchMode,
    tailwindColorMode: highlightConfig.tailwindColorMode,
    tailwindStylesheetPaths: highlightConfig.tailwindStylesheetPaths,
    resolveScssVariablesAcrossFiles:
      highlightConfig.resolveScssVariablesAcrossFiles,
    scssLoadPaths: highlightConfig.scssLoadPaths,
    resolveCssVariablesAcrossFiles:
      highlightConfig.resolveCssVariablesAcrossFiles,
    cssVariablePaths: highlightConfig.cssVariablePaths,
    cssVariableTrustedSelectors: highlightConfig.cssVariableTrustedSelectors,
    maxFileSize: highlightConfig.maxFileSize,
    designTokenJsonMode: highlightConfig.designTokenJsonMode,
    resolveDesignTokensAcrossFiles:
      highlightConfig.resolveDesignTokensAcrossFiles,
    matchRgbWithNoFunction: highlightConfig.matchRgbWithNoFunction,
    rgbWithNoFunctionLanguages: highlightConfig.rgbWithNoFunctionLanguages,
    matchHslWithNoFunction: highlightConfig.matchHslWithNoFunction,
    hslWithNoFunctionLanguages: highlightConfig.hslWithNoFunctionLanguages,
  })
}

/**
 * Run all applicable strategies on the given text.
 * Cooperatively stops detector work when a newer editor run supersedes it.
 *
 * @param options - Strategy run options
 * @returns Flat array of all color matches from all strategies
 */
export async function runStrategies(
  options: StrategyRunOptions,
): Promise<ColorMatch[]> {
  const { debug, text, ...context } = options
  const { languageId, filePath } = context

  if (!config.enable) {
    return []
  }

  const strategies = getStrategies(languageId, config, filePath)

  if (debug) {
    logger.info(
      `[debug] Running ${strategies.length} strategies for language: ${languageId}`,
    )
  }

  return await runColorDetectors({
    context,
    detectors: strategies,
    onDetectorError: message => logger.error(message),
    onDetectorResult(strategyName, matches) {
      if (debug && matches.length > 0) {
        logger.info(
          `[debug] Strategy "${strategyName}" found ${matches.length} matches`,
        )
      }
    },
    text,
  })
}

/**
 * Apply color match groups as decorations to the editor.
 * Each unique color gets its own TextEditorDecorationType.
 *
 * @param editor - The VS Code text editor to decorate
 * @param cache - The decoration type cache
 * @param groups - Color matches grouped by color string
 * @param markerType - The decoration style to use
 * @param markRuler - Whether to show markers in the overview ruler
 * @param debug - Whether to emit debug log messages
 */
export function applyDecorations(
  editor: TextEditor,
  cache: DecorationTypeCache,
  groups: ColorMatchGroup,
  {
    markerType,
    markRuler,
    debug,
    nativeMatches,
  }: {
    nativeMatches?: ReadonlySet<ColorMatch>
    markerType: MarkerType
    markRuler: boolean
    debug: boolean
  },
) {
  const doc = editor.document

  if (debug) {
    logger.info(
      `[debug] Applying decorations: markerType=${markerType}, markRuler=${markRuler}, colors=${Object.keys(groups).length}`,
    )
  }

  // setDecorations replaces all ranges for a type. Disposing stale types
  // below removes their ranges without an extra round trip per active type.
  const active = new Set<TextEditorDecorationType>()
  let inlineCount = 0

  for (const [color, matches] of Object.entries(groups)) {
    const { inline, ruler, inlineRuler } = splitRanges(
      doc,
      matches,
      markRuler,
      nativeMatches,
    )

    if (inline.length > 0) {
      const type = cache.getOrCreate(color, markerType, inlineRuler)

      active.add(type)
      editor.setDecorations(type, inline)
      inlineCount += inline.length
    }

    if (ruler.length > 0) {
      const type = cache.getOrCreate(color, 'ruler-only', true)

      active.add(type)
      editor.setDecorations(type, ruler)
    }
  }

  cache.disposeStale(active)

  return markerType === 'dot-before' || markerType === 'dot-after'
    ? inlineCount
    : 0
}

/**
 * Clear all decorations from an editor by disposing the decoration cache.
 *
 * @param editor - The VS Code text editor whose decorations should be cleared
 * @param cache - The decoration type cache to clear
 */
export function clearDecorations(
  editor: TextEditor,
  cache: DecorationTypeCache,
) {
  clearHighlightState(editor.document.uri.toString())

  // Clear all currently tracked decoration types from the editor.
  for (const decorationType of cache.getAll()) {
    editor.setDecorations(decorationType, [])
  }

  // Then dispose and clear the cache.
  cache.clear()
}

/** Keep overview marks independent of the inline swatch for each occurrence. */
function splitRanges(
  doc: TextEditor['document'],
  matches: readonly ColorMatch[],
  markRuler: boolean,
  nativeMatches?: ReadonlySet<ColorMatch>,
) {
  const overview = collectOverviewRanges(markRuler, matches.length)
  const inline: Range[] = []
  const ruler: Range[] = []

  for (const match of matches) {
    const native = nativeMatches?.has(match) === true

    if (native && !markRuler) {
      continue
    }

    const range = new VscodeRange(
      doc.positionAt(match.start),
      doc.positionAt(match.end),
    )

    overview?.push(range)

    if (native) {
      ruler.push(range)
    } else {
      inline.push(range)
    }
  }

  if (overview) {
    const merged = mergeRulerLines(overview)

    // Keep sparse marks on the inline type to avoid doubling the range count.
    if (merged.length * 2 <= matches.length) {
      return {
        inline,
        ruler: merged,
        inlineRuler: false,
      }
    }
  }

  return {
    inline,
    ruler,
    inlineRuler: markRuler,
  }
}

// For small groups, avoid a second decoration type and an extra host call.
function collectOverviewRanges(
  enabled: boolean,
  count: number,
): Range[] | undefined {
  return enabled && count >= 256 ? [] : undefined
}

/** VS Code recomputes every overview range on each keystroke. The ruler
 * only needs the union of covered lines for each color in source order.
 */
function mergeRulerLines(ranges: Range[]) {
  const merged: Range[] = []
  let first: Range | undefined
  let last: Range | undefined

  for (const range of ranges) {
    if (first && last && range.start.line > last.end.line + 1) {
      merged.push(
        first === last ? first : new VscodeRange(first.start, last.end),
      )
      first = undefined
    }

    first ??= range
    last = range
  }

  if (first && last) {
    merged.push(first === last ? first : new VscodeRange(first.start, last.end))
  }

  return merged
}
