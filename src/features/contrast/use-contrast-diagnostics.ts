import { onDeactivate, watch } from 'reactive-vscode'
import type { Ref } from 'reactive-vscode'
import {
  CancellationTokenSource,
  CodeActionKind,
  languages,
  workspace,
} from 'vscode'
import type { TextDocument } from 'vscode'
import { shouldProcessLanguage } from '../../engine/detection/registry'
import { config } from '../../extension/config'
import { shouldTrackDocument } from '../../extension/editor-filter'
import { isCancelled } from '../../shared/guards'
import { logger } from '../../shared/logger'
import { createContrastCodeActionProvider } from './code-actions'
import {
  contrastDiagnosticStore,
  createContrastDiagnosticEntries,
} from './diagnostics'
import { findContrastPairs } from './find-contrast-pairs'

/**
 * Delay in milliseconds before recomputing diagnostics after a change.
 */
const DIAGNOSTIC_DEBOUNCE_MS = 200

/**
 * Maintain opt-in low-contrast diagnostics for currently open documents.
 *
 * @param dependencyRevision - Reactive revision that triggers a new check when
 *   external colors change.
 */
export function useContrastDiagnostics(
  dependencyRevision: Readonly<Ref<number>>,
) {
  const runtime = createDiagnosticRuntime()
  const { state, collection, clearDocument, cancelPending } = runtime
  const { schedule, scheduleAll, clearAll } = createScheduler(runtime)
  const stopWatch = watch(
    () => diagnosticConfigKey(dependencyRevision.value),
    scheduleAll,
    { immediate: true },
  )
  const openDisposable = workspace.onDidOpenTextDocument(schedule)
  const changeDisposable = workspace.onDidChangeTextDocument(event =>
    schedule(event.document),
  )
  const closeDisposable = workspace.onDidCloseTextDocument(document => {
    cancelPending(document.uri.toString())
    clearDocument(document)
  })
  const providerDisposable = languages.registerCodeActionsProvider(
    [{ language: '*' }],
    createContrastCodeActionProvider(contrastDiagnosticStore),
    { providedCodeActionKinds: [CodeActionKind.QuickFix] },
  )

  onDeactivate(() => {
    if (state.disposed) {
      return
    }

    state.disposed = true
    stopWatch()
    openDisposable.dispose()
    changeDisposable.dispose()
    closeDisposable.dispose()
    providerDisposable.dispose()
    clearAll()
    collection.dispose()
  })
}

/**
 * Invalidate pending diagnostics when detection settings or dependencies change.
 */
function diagnosticConfigKey(dependencyRevision: number) {
  return JSON.stringify({
    dependencyRevision,
    enable: config.enable,
    enableContrastDiagnostics: config.enableContrastDiagnostics,
    languages: config.languages,
    maxFileSize: config.maxFileSize,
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
  })
}

type DiagnosticRuntime = ReturnType<typeof createDiagnosticRuntime>

function createDiagnosticRuntime() {
  const collection = languages.createDiagnosticCollection(
    'better-color-highlight',
  )
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const tokens = new Map<string, CancellationTokenSource>()
  const activeGenerations = new Map<string, number>()
  const state = { nextGeneration: 0, disposed: false }

  const clearDocument = (document: TextDocument) => {
    collection.delete(document.uri)
    contrastDiagnosticStore.delete(document.uri)
  }

  const cancelPending = (key: string) => {
    const timer = timers.get(key)

    if (timer) {
      clearTimeout(timer)
      timers.delete(key)
    }

    const token = tokens.get(key)

    if (token) {
      token.cancel()
      token.dispose()
      tokens.delete(key)
    }

    activeGenerations.delete(key)
  }

  return {
    collection,
    timers,
    tokens,
    activeGenerations,
    state,
    clearDocument,
    cancelPending,
  }
}

function createScheduler(runtime: DiagnosticRuntime) {
  const {
    state,
    collection,
    timers,
    tokens,
    activeGenerations,
    clearDocument,
    cancelPending,
  } = runtime

  const schedule = (document: TextDocument) => {
    const key = document.uri.toString()

    cancelPending(key)

    if (!shouldDiagnose(document)) {
      clearDocument(document)

      return
    }

    const generation = ++state.nextGeneration

    activeGenerations.set(key, generation)
    timers.set(
      key,
      setTimeout(() => {
        diagnoseLatest(runtime, key, generation).catch((error: unknown) => {
          logger.error(
            `Contrast diagnostics scheduling failed: ${error instanceof Error ? error.toString() : String(error)}`,
          )
        })
      }, DIAGNOSTIC_DEBOUNCE_MS),
    )
  }

  const clearAll = () => {
    for (const key of new Set([
      ...activeGenerations.keys(),
      ...timers.keys(),
      ...tokens.keys(),
    ])) {
      cancelPending(key)
    }

    collection.clear()
    contrastDiagnosticStore.clear()
  }

  const scheduleAll = () => {
    if (!config.enableContrastDiagnostics) {
      clearAll()

      return
    }

    for (const document of workspace.textDocuments) {
      schedule(document)
    }
  }

  return {
    schedule,
    scheduleAll,
    clearAll,
  }
}

function scanContrast(
  document: TextDocument,
  source: CancellationTokenSource,
  key: string,
) {
  const text = document.getText()

  return findContrastPairs(text, {
    signal: source.token,
    languageId: document.languageId,
    filePath: key,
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
  })
}

function getEligibleDocument(runtime: DiagnosticRuntime, key: string) {
  const document = findOpenDocument(key)

  if (document && (!shouldDiagnose(document) || runtime.state.disposed)) {
    runtime.clearDocument(document)

    return undefined
  }

  return document
}

async function diagnoseLatest(
  runtime: DiagnosticRuntime,
  key: string,
  generation: number,
) {
  const { collection, timers, tokens, activeGenerations, clearDocument } =
    runtime

  if (activeGenerations.get(key) !== generation) {
    return
  }

  timers.delete(key)
  let source: CancellationTokenSource | undefined
  let version: number | undefined

  try {
    const document = getEligibleDocument(runtime, key)

    if (!document) {
      return
    }

    source = new CancellationTokenSource()
    tokens.set(key, source)
    version = document.version
    const pairs = await scanContrast(document, source, key)
    const latest = findOpenDocument(key)

    if (
      !latest ||
      !isCurrent(runtime, { key, generation, source, latest, version }) ||
      !shouldDiagnose(latest)
    ) {
      return
    }

    const entries = createContrastDiagnosticEntries(latest, pairs)

    contrastDiagnosticStore.set(latest.uri, version, entries)
    collection.set(
      latest.uri,
      entries.map(entry => entry.diagnostic),
    )
  } catch (error) {
    const latest = findOpenDocument(key)

    if (
      latest &&
      isCurrent(runtime, { key, generation, source, latest, version })
    ) {
      clearDocument(latest)
      logger.error(
        `Contrast diagnostics failed for ${key}: ${error instanceof Error ? error.toString() : String(error)}`,
      )
    }
  } finally {
    finishDiagnosis(runtime, key, generation, source)
  }
}

/** A superseded run must leave the newer token and generation intact. */
function finishDiagnosis(
  runtime: DiagnosticRuntime,
  key: string,
  generation: number,
  source?: CancellationTokenSource,
) {
  const { activeGenerations, tokens } = runtime

  if (source && tokens.get(key) === source) {
    tokens.delete(key)
    source.dispose()
  }

  if (activeGenerations.get(key) === generation) {
    activeGenerations.delete(key)
  }
}

function isCurrent(
  runtime: DiagnosticRuntime,
  {
    key,
    generation,
    source,
    latest,
    version,
  }: {
    key: string
    generation: number
    source: CancellationTokenSource | undefined
    latest: TextDocument | undefined
    version: number | undefined
  },
): boolean {
  const { state, activeGenerations } = runtime

  return (
    latest !== undefined &&
    !state.disposed &&
    !isCancelled(source?.token) &&
    activeGenerations.get(key) === generation &&
    latest.version === version
  )
}

function findOpenDocument(uri: string): TextDocument | undefined {
  return workspace.textDocuments.find(
    document => document.uri.toString() === uri,
  )
}

/**
 * Check diagnostic settings, document eligibility, language, and size limits.
 */
function shouldDiagnose(document: TextDocument): boolean {
  if (
    !config.enableContrastDiagnostics ||
    !config.enable ||
    !shouldTrackDocument(document) ||
    !shouldProcessLanguage(document.languageId, config.languages)
  ) {
    return false
  }

  const text = document.getText()

  return config.maxFileSize <= 0 || text.length <= config.maxFileSize
}
