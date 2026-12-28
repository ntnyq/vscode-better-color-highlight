import {
  type Ref,
  ref,
  watch,
  useVisibleTextEditors,
  effectScope,
  onDeactivate,
} from 'reactive-vscode'
import { type TextDocument, type TextEditor, workspace } from 'vscode'
import { shouldProcessLanguage } from '../../engine/detection/registry'
import { config } from '../../extension/config'
import { shouldTrackEditor } from '../../extension/editor-filter'
import { readObjectConfigValue } from '../../shared/config-value'
import { isNonEmptyString } from '../../shared/guards'
import { logger } from '../../shared/logger'
import { cancelSwatchQuery } from '../color-provider/swatch-coverage'
import { trackVisibleScan } from '../color-provider/visible-scan'
import { DocumentView } from './document-view'
import {
  type HighlightRunCancellation,
  createHighlightRunSignature,
  createHighlightRunCancellation,
  runStrategies,
  handleHighlightRunError,
  retainActiveCancellation,
} from './highlight-run'
import { createRenderer, type RenderSettings } from './renderer'
import type { Disposable } from './types'
import { useNativeDotLimit } from './use-native-dot-limit'

/**
 * Debounce helper: delays updating a ref until after `ms` milliseconds
 * of silence following the last invocation.
 *
 * @param source - The reactive ref to debounce
 * @param ms - The debounce delay in milliseconds
 * @returns A debounced ref that updates after the specified delay
 */
function useDebouncedRef(
  source: Ref<number>,
  ms: number,
): Disposable<Ref<number>> {
  const debounced = ref(source.value)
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

function groupEditors(editors: readonly TextEditor[]) {
  const groups = new Map<TextDocument, Set<TextEditor>>()

  for (const editor of editors.filter(shouldTrackEditor)) {
    const group = groups.get(editor.document) ?? new Set<TextEditor>()

    group.add(editor)
    groups.set(editor.document, group)
  }

  return groups
}

/** Share the text watcher, debounce, detection and native query across splits. */
export function useColorHighlight(
  dependencyRevision: Readonly<Ref<number>> = ref(0),
  refreshPicker?: RefreshPicker,
) {
  const documents = new Map<
    TextDocument,
    { view: DocumentView; dispose: () => void }
  >()
  const stop = watch(
    useVisibleTextEditors(),
    editors => {
      const groups = groupEditors(editors)

      for (const [doc, state] of documents) {
        if (!groups.has(doc)) {
          state.dispose()
          documents.delete(doc)
        }
      }

      for (const [doc, group] of groups) {
        const existing = documents.get(doc)

        if (existing) {
          existing.view.sync(group)
          continue
        }

        const view = new DocumentView(doc)
        const scope = effectScope(true)
        const disposables: (() => void)[] = []

        view.sync(group)
        scope.run(() =>
          setupDocumentTracking(
            view,
            disposables,
            dependencyRevision,
            refreshPicker,
          ),
        )
        documents.set(doc, {
          view,
          dispose() {
            for (const dispose of disposables) {
              dispose()
            }

            scope.stop()
            view.dispose()
          },
        })
      }
    },
    { immediate: true },
  )

  onDeactivate(() => {
    stop()

    for (const state of documents.values()) {
      state.dispose()
    }

    documents.clear()
  })
}

interface HighlightRequest extends RenderSettings {
  runSignature: string
  settled: boolean
}

type RefreshPicker = (current: () => boolean) => void

class DocumentScan {
  private disposed = false
  private pendingVersion = 0
  private lastRunSignature?: string
  private activeCancellation?: HighlightRunCancellation
  private readonly view: DocumentView
  private readonly scan: ReturnType<typeof trackVisibleScan>
  public render?: ReturnType<typeof createRenderer>
  public constructor(view: DocumentView, refreshPicker?: RefreshPicker) {
    this.view = view
    this.scan = trackVisibleScan(view.document, () => {
      if (config.enable && config.enableColorPicker) {
        const version = view.document.version

        refreshPicker?.(
          () => !this.disposed && version === view.document.version,
        )
      }
    })
  }
  private cancel() {
    cancelSwatchQuery(this.view.document)
    this.pendingVersion++
    this.activeCancellation?.cancel()
    this.activeCancellation = undefined
    this.render?.dispose()
    this.render = undefined
    this.view.invalidate()
  }
  public invalidate() {
    this.scan.invalidate()
    this.cancel()
  }
  public dispose() {
    this.disposed = true
    this.cancel()
    this.scan.dispose()
  }
  public async update(request: HighlightRequest) {
    const { view, scan } = this
    const { runSignature, settled } = request
    const doc = view.document

    if (!this.beginHighlight(runSignature, doc)) {
      return
    }

    const thisVersion = this.pendingVersion
    const isStale = () => this.disposed || thisVersion !== this.pendingVersion

    // Read the full document only after the editing burst has settled.
    if (!settled) {
      return
    }

    const text = doc.getText()

    if (!isNonEmptyString(text) || !canHighlight(doc, text)) {
      scan.publish([])
      view.clear()

      return
    }

    scan.begin()
    const runCancellation = createHighlightRunCancellation()

    this.activeCancellation = runCancellation

    try {
      const matches = await scanDocument(doc, text, runCancellation)

      if (isStale()) {
        return
      }

      // The aggregate command calls our provider, which must already have matches.
      scan.publish(matches)
      this.render = createRenderer(view, matches, request, isStale)
      await this.render()
    } catch (error) {
      if (!isStale()) {
        scan.publish([])
      }

      // Allow retry for the same text/config if a run fails unexpectedly.
      this.lastRunSignature = handleHighlightRunError(
        error,
        runCancellation,
        this.lastRunSignature,
      )
    } finally {
      this.activeCancellation = retainActiveCancellation(
        this.activeCancellation,
        runCancellation,
      )
    }
  }

  private beginHighlight(runSignature: string, doc: TextEditor['document']) {
    if (this.disposed) {
      return false
    }

    if (runSignature === this.lastRunSignature) {
      if (config.debug) {
        logger.info(
          `[debug] Skipping unchanged run for ${doc.uri.fsPath} (language: ${doc.languageId})`,
        )
      }

      return false
    }

    this.lastRunSignature = runSignature

    // Any changed run signature invalidates older async strategy results,
    // even if this run exits early after clearing decorations.
    this.cancel()

    return true
  }
}

function setupDocumentTracking(
  view: DocumentView,
  disposables: (() => void)[],
  dependencyRevision: Readonly<Ref<number>>,
  refreshPicker?: RefreshPicker,
) {
  const doc = view.document

  const state = new DocumentScan(view, refreshPicker)
  // Invalidate immediately; debounce only the next scan, including A -> B -> A.
  const textRevision = ref(0)
  const debouncedTextRevision = useDebouncedRef(textRevision, 100)
  const changes = workspace.onDidChangeTextDocument(event => {
    if (event.document === doc && event.contentChanges.length > 0) {
      view.changed(event.contentChanges)
      state.invalidate()
      textRevision.value++
    }
  })

  const swatchSettings = useNativeDotLimit(doc, disposables)

  const presentation = () =>
    JSON.stringify({
      ...swatchSettings(),
      marker: config.markerType,
      ruler: config.markRuler,
    })
  const stopPresentation = watch(presentation, () => state.render?.())

  // Watch debounced text and apply decorations
  const stopWatch = watch(
    () =>
      createHighlightRunSignature(
        debouncedTextRevision.value,
        dependencyRevision.value,
        doc.languageId,
        config,
      ),
    runSignature =>
      state.update({
        runSignature,
        swatchSettings,
        settled: textRevision.value === debouncedTextRevision.value,
      }),
    { immediate: true },
  )

  disposables.push(
    () => {
      state.dispose()
    },
    stopPresentation,
    debouncedTextRevision.dispose,
    () => {
      changes.dispose()
    },
    stopWatch,
  )
}

function canHighlight(doc: TextEditor['document'], text: string) {
  if (isTooLarge(text)) {
    if (config.debug) {
      logger.info(
        `[debug] Skipping ${doc.uri.fsPath} — text length ${text.length} exceeds configured maxFileSize ${config.maxFileSize}`,
      )
    }

    return false
  }

  // Check if this language should be processed
  if (!shouldProcessLanguage(doc.languageId, config.languages)) {
    if (config.debug) {
      logger.info(
        `[debug] Skipping ${doc.uri.fsPath} — language "${doc.languageId}" not in configured languages: ${JSON.stringify(config.languages)}`,
      )
    }

    return false
  }

  if (!config.enable) {
    if (config.debug) {
      logger.info(
        `[debug] Skipping ${doc.uri.fsPath} — highlighting is disabled`,
      )
    }

    return false
  }

  return true
}

function scanDocument(
  doc: TextEditor['document'],
  text: string,
  runCancellation: HighlightRunCancellation,
) {
  return runStrategies({
    signal: runCancellation.signal,
    ansiPalette: readObjectConfigValue(config, 'ansiPalette', {}),
    text,
    languageId: doc.languageId,
    filePath: doc.uri.toString(),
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
    debug: config.debug,
  })
}

function isTooLarge(text: string) {
  return config.maxFileSize > 0 && text.length > config.maxFileSize
}
