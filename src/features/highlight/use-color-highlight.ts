import {
  effectScope,
  useVisibleTextEditors,
  useDocumentText,
  onDeactivate,
  watch,
  ref,
} from 'reactive-vscode'
import type { Ref } from 'reactive-vscode'
import type { TextEditor, Range } from 'vscode'
import { Range as VscodeRange, workspace } from 'vscode'
import type {
  CancellationSignal,
  ColorMatch,
  ColorMatchGroup,
} from '../../engine/detection'
import { groupColorMatchesWithinLimits } from '../../engine/detection/color-match'
import {
  getStrategies,
  shouldProcessLanguage,
} from '../../engine/detection/registry'
import { runColorDetectors } from '../../engine/detection/run-detectors'
import { config } from '../../extension/config'
import { shouldTrackEditor } from '../../extension/editor-filter'
import { readObjectConfigValue } from '../../shared/config-value'
import { logger } from '../../shared/logger'
import { DecorationTypeCache } from './decorations/decoration-type'
import { clearHighlightState, setHighlightState } from './state'
import type {
  Disposable,
  HighlightRunConfig,
  MarkerType,
  StrategyRunOptions,
} from './types'

/**
 * Maximum distinct colors decorated in one editor scan.
 */
const MAX_HIGHLIGHT_COLOR_COUNT = 256

/**
 * Maximum decorated ranges across all colors in one editor scan.
 */
const MAX_HIGHLIGHT_MATCH_COUNT = 10_000

/**
 * Cancellation handle and read-only signal shared by a single highlight run.
 */
interface HighlightRunCancellation {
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
function createHighlightRunCancellation(): HighlightRunCancellation {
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
function handleHighlightRunError(
  error: unknown,
  cancellation: HighlightRunCancellation,
  currentSignature: string | undefined,
): string | undefined {
  if (cancellation.signal.isCancellationRequested) {
    return currentSignature
  }

  logger.error(`Color detection failed: ${error}`)
  return undefined
}

/**
 * Clear a completed run's cancellation handle while preserving newer runs.
 */
function retainActiveCancellation(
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
function logHighlightTruncation(
  filePath: string,
  detectedMatchCount: number,
  retainedMatchCount: number,
  retainedColorCount: number,
  truncated: boolean,
): void {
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
 * @param languageId - The document language ID
 * @param highlightConfig - The highlight configuration snapshot
 * @returns Serialized signature for detecting unchanged highlight runs
 */
function createHighlightRunSignature(
  textRevision: number,
  dependencyRevision: number,
  languageId: string,
  highlightConfig: HighlightRunConfig,
): string {
  return JSON.stringify({
    textRevision,
    dependencyRevision,
    languageId,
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
    markerType: highlightConfig.markerType,
    markRuler: highlightConfig.markRuler,
  })
}

/**
 * Debounce helper: delays updating a ref until after `ms` milliseconds
 * of silence following the last invocation.
 *
 * @param source - The reactive ref to debounce
 * @param ms - The debounce delay in milliseconds
 * @returns A debounced ref that updates after the specified delay
 */
function useDebouncedRef<T>(source: Ref<T>, ms: number): Disposable<Ref<T>> {
  const debounced = ref(source.value) as Ref<T>
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  const stopWatch = watch(
    source,
    value => {
      if (disposed) {
        return
      }

      if (timer) {
        clearTimeout(timer)
      }

      timer = setTimeout(() => {
        debounced.value = value
      }, ms)
    },
    { immediate: true },
  )

  const dispose = () => {
    if (disposed) {
      return
    }

    disposed = true
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    stopWatch()
  }

  return Object.assign(debounced, { dispose })
}

/**
 * Run all applicable strategies on the given text.
 * Cooperatively stops detector work when a newer editor run supersedes it.
 *
 * @param options - Strategy run options
 * @returns Flat array of all color matches from all strategies
 */
async function runStrategies(
  options: StrategyRunOptions,
): Promise<ColorMatch[]> {
  const {
    signal,
    ansiPalette,
    text,
    languageId,
    filePath,
    namedColorMatchMode,
    tailwindColorMode,
    tailwindStylesheetPaths,
    resolveScssVariablesAcrossFiles,
    scssLoadPaths,
    resolveCssVariablesAcrossFiles,
    cssVariablePaths,
    cssVariableTrustedSelectors,
    designTokenJsonMode,
    resolveDesignTokensAcrossFiles,
    useARGB,
    workspaceIsTrusted,
    debug,
  } = options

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
    context: {
      signal,
      ansiPalette,
      languageId,
      filePath,
      namedColorMatchMode,
      tailwindColorMode,
      tailwindStylesheetPaths,
      resolveScssVariablesAcrossFiles,
      scssLoadPaths,
      resolveCssVariablesAcrossFiles,
      cssVariablePaths,
      cssVariableTrustedSelectors,
      designTokenJsonMode,
      resolveDesignTokensAcrossFiles,
      useARGB,
      workspaceIsTrusted,
    },
    detectors: strategies,
    onDetectorError: message => logger.error(message),
    onDetectorResult: (strategyName, matches) => {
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
 * Main composable: sets up color highlighting for all visible text editors.
 *
 * Reactive pipeline:
 * 1. `useVisibleTextEditors()` tracks which editors are visible
 * 2. For each editor, `useDocumentText()` provides reactive document text
 * 3. Text changes are debounced (100ms) to avoid processing every keystroke
 * 4. Strategies are run on the debounced text
 * 5. Results are grouped by color and applied as decorations
 *
 * @param dependencyRevision - Reactive revision used to rescan editors when an
 *   external color source changes.
 */
export function useColorHighlight(
  dependencyRevision: Readonly<Ref<number>> = ref(0),
) {
  const visibleEditors = useVisibleTextEditors()

  // Track per-editor state
  const editorStates = new Map<
    TextEditor,
    {
      cache: DecorationTypeCache
      dispose: () => void
    }
  >()

  // Watch for visible editor changes
  const stopEditorWatch = watch(
    visibleEditors,
    editors => {
      const trackedEditors = editors.filter(shouldTrackEditor)
      const currentEditors = new Set(trackedEditors)
      const currentUris = new Set(
        trackedEditors.map(editor => editor.document.uri.toString()),
      )

      // Remove stale editors
      for (const [editor, state] of editorStates) {
        if (!currentEditors.has(editor)) {
          state.cache.dispose()
          state.dispose()
          editorStates.delete(editor)
          const uri = editor.document.uri.toString()
          if (!currentUris.has(uri)) {
            clearHighlightState(uri)
          }
        }
      }

      // Set up new editors
      for (const editor of trackedEditors) {
        if (editorStates.has(editor)) {
          continue
        }

        const cache = new DecorationTypeCache()
        const disposables: (() => void)[] = []

        const scope = effectScope(true)
        scope.run(() => {
          setupEditorTracking(editor, cache, disposables, dependencyRevision)
        })

        editorStates.set(editor, {
          cache,
          dispose: () => {
            for (const fn of disposables) {
              fn()
            }
            scope.stop()
          },
        })
      }
    },
    { immediate: true },
  )

  onDeactivate(() => {
    stopEditorWatch()
    for (const [editor, state] of editorStates) {
      state.cache.dispose()
      state.dispose()
      clearHighlightState(editor.document.uri.toString())
    }
    editorStates.clear()
  })
}

/**
 * Set up reactive tracking for a single text editor.
 *
 * @param editor - The VS Code text editor to track
 * @param cache - The decoration type cache for this editor
 * @param disposables - Array to push cleanup functions into
 * @param dependencyRevision - Reactive counter for changes to external color
 *   sources
 */
function setupEditorTracking(
  editor: TextEditor,
  cache: DecorationTypeCache,
  disposables: (() => void)[],
  dependencyRevision: Readonly<Ref<number>>,
) {
  const doc = editor.document
  const textRef = useDocumentText(doc)

  // Track the current config for this editor
  let pendingVersion = 0
  let lastRunSignature: string | undefined
  let activeCancellation: HighlightRunCancellation | undefined
  let disposed = false

  // Invalidate immediately; debounce only the next scan, including A -> B -> A.
  const textRevision = ref(0)
  const debouncedTextRevision = useDebouncedRef(textRevision, 100)
  const stopRevisionWatch = watch(
    textRef,
    () => {
      pendingVersion++
      activeCancellation?.cancel()
      activeCancellation = undefined
      textRevision.value++
    },
    { flush: 'sync' },
  )

  // Watch debounced text and apply decorations
  const stopWatch = watch(
    () =>
      createHighlightRunSignature(
        debouncedTextRevision.value,
        dependencyRevision.value,
        doc.languageId,
        config,
      ),
    async runSignature => {
      if (disposed) {
        return
      }

      if (runSignature === lastRunSignature) {
        if (config.debug) {
          logger.info(
            `[debug] Skipping unchanged run for ${doc.uri.fsPath} (language: ${doc.languageId})`,
          )
        }

        return
      }
      lastRunSignature = runSignature

      // Any changed run signature invalidates older async strategy results,
      // even if this run exits early after clearing decorations.
      pendingVersion++
      const thisVersion = pendingVersion
      activeCancellation?.cancel()
      activeCancellation = undefined
      const text = textRef.value

      if (!text) {
        clearDecorations(editor, cache)
        return
      }

      if (config.maxFileSize > 0 && text.length > config.maxFileSize) {
        if (config.debug) {
          logger.info(
            `[debug] Skipping ${doc.uri.fsPath} — text length ${text.length} exceeds configured maxFileSize ${config.maxFileSize}`,
          )
        }

        clearDecorations(editor, cache)
        return
      }

      // Check if this language should be processed
      if (!shouldProcessLanguage(doc.languageId, config.languages)) {
        if (config.debug) {
          logger.info(
            `[debug] Skipping ${doc.uri.fsPath} — language "${doc.languageId}" not in configured languages: ${JSON.stringify(config.languages)}`,
          )
        }

        clearDecorations(editor, cache)
        return
      }

      if (!config.enable) {
        if (config.debug) {
          logger.info(
            `[debug] Skipping ${doc.uri.fsPath} — highlighting is disabled`,
          )
        }

        clearDecorations(editor, cache)
        return
      }

      // A configuration update must not scan until the current text settles.
      if (textRevision.value !== debouncedTextRevision.value) {
        return
      }

      if (config.debug) {
        logger.info(
          `[debug] Processing ${doc.uri.fsPath} (language: ${doc.languageId}, text length: ${text.length}, version: ${thisVersion})`,
        )
      }

      const runCancellation = createHighlightRunCancellation()
      activeCancellation = runCancellation

      try {
        const matches = await runStrategies({
          signal: runCancellation.signal,
          ansiPalette: readObjectConfigValue(config, 'ansiPalette', {}),
          text,
          languageId: doc.languageId,
          filePath: doc.uri.toString(),
          namedColorMatchMode: config.namedColorMatchMode,
          tailwindColorMode: config.tailwindColorMode,
          tailwindStylesheetPaths: config.tailwindStylesheetPaths,
          resolveScssVariablesAcrossFiles:
            config.resolveScssVariablesAcrossFiles,
          scssLoadPaths: config.scssLoadPaths,
          resolveCssVariablesAcrossFiles: config.resolveCssVariablesAcrossFiles,
          cssVariablePaths: config.cssVariablePaths,
          cssVariableTrustedSelectors: config.cssVariableTrustedSelectors,
          designTokenJsonMode: config.designTokenJsonMode,
          resolveDesignTokensAcrossFiles: config.resolveDesignTokensAcrossFiles,
          useARGB: config.useARGB,
          workspaceIsTrusted: workspace.isTrusted,
          debug: config.debug,
        })

        // Guard: discard stale results if document changed while strategies ran
        if (disposed || thisVersion !== pendingVersion) {
          if (config.debug) {
            logger.info(
              `[debug] Discarding stale results for ${doc.uri.fsPath} (version ${thisVersion} != ${pendingVersion})`,
            )
          }

          return
        }

        const groupedMatches = groupColorMatchesWithinLimits(matches, {
          maxColorCount: MAX_HIGHLIGHT_COLOR_COUNT,
          maxMatchCount: MAX_HIGHLIGHT_MATCH_COUNT,
        })
        const { groups, matchCount, truncated } = groupedMatches
        const colors = Object.keys(groups)

        if (config.debug) {
          const colorCount = colors.length
          logger.info(
            `[debug] Found ${matchCount} matches with ${colorCount} unique colors in ${doc.uri.fsPath}`,
          )
          logHighlightTruncation(
            doc.uri.fsPath,
            matches.length,
            matchCount,
            colorCount,
            truncated,
          )
          for (const [color, colorMatches] of Object.entries(groups)) {
            logger.info(
              `[debug]   ${color}: ${colorMatches.length} occurrence(s)`,
            )
          }
        }

        applyDecorations(
          editor,
          cache,
          groups,
          config.markerType,
          config.markRuler,
          config.debug,
        )
        setHighlightState({
          colorCount: colors.length,
          colors,
          languageId: doc.languageId,
          matchCount,
          uri: doc.uri.toString(),
        })
      } catch (error) {
        // Allow retry for the same text/config if a run fails unexpectedly.
        lastRunSignature = handleHighlightRunError(
          error,
          runCancellation,
          lastRunSignature,
        )
      } finally {
        activeCancellation = retainActiveCancellation(
          activeCancellation,
          runCancellation,
        )
      }
    },
    { immediate: true },
  )

  disposables.push(
    () => {
      disposed = true
      pendingVersion++
      activeCancellation?.cancel()
      activeCancellation = undefined
    },
    debouncedTextRevision.dispose,
    stopRevisionWatch,
    stopWatch,
  )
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
function applyDecorations(
  editor: TextEditor,
  cache: DecorationTypeCache,
  groups: ColorMatchGroup,
  markerType: MarkerType,
  markRuler: boolean,
  debug: boolean,
) {
  const doc = editor.document

  if (debug) {
    logger.info(
      `[debug] Applying decorations: markerType=${markerType}, markRuler=${markRuler}, colors=${Object.keys(groups).length}`,
    )
  }

  // Clear existing decorations first to avoid accumulation
  // Get all current decoration types from the cache
  const existingDecorationTypes = cache.getAll()

  // Clear each existing decoration type
  for (const decorationType of existingDecorationTypes) {
    editor.setDecorations(decorationType, [])
  }

  // Apply new decorations
  for (const [color, matches] of Object.entries(groups)) {
    const decorationType = cache.getOrCreate(color, markerType, markRuler)
    const ranges: Range[] = matches.map(
      m => new VscodeRange(doc.positionAt(m.start), doc.positionAt(m.end)),
    )
    editor.setDecorations(decorationType, ranges)
  }

  cache.disposeStale(Object.keys(groups), markerType, markRuler)
}

/**
 * Clear all decorations from an editor by disposing the decoration cache.
 *
 * @param editor - The VS Code text editor whose decorations should be cleared
 * @param cache - The decoration type cache to clear
 */
function clearDecorations(editor: TextEditor, cache: DecorationTypeCache) {
  clearHighlightState(editor.document.uri.toString())

  // Clear all currently tracked decoration types from the editor.
  for (const decorationType of cache.getAll()) {
    editor.setDecorations(decorationType, [])
  }

  // Then dispose and clear the cache.
  cache.clear()
}
