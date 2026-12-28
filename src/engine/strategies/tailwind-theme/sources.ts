import { STYLE_LANGUAGES } from '../../../shared/constants'
import { isNonEmptyString, isCancelled } from '../../../shared/guards'
import { visitInOrder } from '../../../shared/sequential'
import {
  extnameWorkspacePath,
  findWorkspaceFiles,
  getWorkspacePathIdentity,
  isAbsoluteWorkspacePath,
  isWorkspaceGlob,
  readWorkspaceFile,
  resolveWorkspaceGlob,
  resolveWorkspacePath,
  statWorkspaceFile,
  workspacePathIsDirectory,
} from '../../../shared/workspace/file-system'
import { exceedsReadBudget } from '../../../shared/workspace/read-budget'
import type { WorkspaceReadBudget } from '../../../shared/workspace/read-budget'
import type { WorkspaceFileStat } from '../../../shared/workspace/types'
import type { CancellationSignal, StrategyContext } from '../../detection'
import {
  isEmbeddedStyleFilePath,
  parseTailwindThemeSource,
  type ParsedTailwindThemeSource,
} from './parser'

/**
 * Maximum distinct external source files attempted in a theme scan.
 */
const MAX_THEME_FILES = 32

/**
 * Maximum dependency depth reached from a configured theme source.
 */
const MAX_IMPORT_DEPTH = 5

/**
 * Maximum external stylesheet size in bytes before loading.
 */
const MAX_THEME_FILE_SIZE = 512 * 1024

/**
 * Maximum number of theme source snapshots retained between scans.
 */
const MAX_CACHE_SIZE = 256

/**
 * Cached theme source and its editor and filesystem metadata.
 */
interface SourceCacheEntry {
  /**
   * Editor version that supplied the text when the file was open.
   */
  readonly documentVersion?: number

  /**
   * Identity of the open document, which changes when a file is reopened.
   */
  readonly documentSession?: number

  /**
   * File modification timestamp in milliseconds at the last read.
   */
  readonly mtimeMs: number

  /**
   * Size in bytes of the file or UTF-8 editor snapshot.
   */
  readonly size: number

  /**
   * Source text retained for reuse while the metadata matches.
   */
  readonly text: string
}

/**
 * Traversal state shared across configured stylesheets and their dependencies.
 */
interface ThemeLoadState {
  /**
   * Document identity, workspace permissions, cancellation, and read limits.
   */
  readonly context: StrategyContext

  /**
   * Number of external files claimed for traversal, including failed reads.
   */
  readonly fileCount: number

  /**
   * Canonical paths already visited or reserved to prevent repeated traversal.
   */
  readonly seen: Set<string>

  /**
   * Parsed sources in cascade order, with dependencies before their importers.
   */
  readonly sources: ParsedTailwindThemeSource[]
}

/**
 * Theme snapshots keyed by canonical workspace path identity.
 */
const sourceTextCache = new Map<string, SourceCacheEntry>()

/**
 * Load the current document and configured, trusted Tailwind CSS sources.
 *
 * @param text - Current document snapshot, including unsaved changes.
 * @param context - Source paths, workspace permissions, and cancellation state.
 * @returns Dependencies before importers and the current document last, or an
 *   empty list if loading is cancelled.
 */
export async function loadTailwindThemeSources(
  text: string,
  context: StrategyContext,
): Promise<ParsedTailwindThemeSource[]> {
  const currentSource = parseTailwindThemeSource(text, context.filePath)
  const sources: ParsedTailwindThemeSource[] = []
  const paths = context.tailwindStylesheetPaths ?? []

  if (
    context.workspaceIsTrusted !== true ||
    !isNonEmptyString(context.filePath) ||
    paths.length === 0
  ) {
    return [currentSource]
  }

  if (isCancelled(context.signal)) {
    return []
  }

  const seen = new Set<string>()

  if (supportsCurrentDocumentDirectives(context)) {
    seen.add(getWorkspacePathIdentity(context.filePath))
  }

  const initialCount = seen.size
  const state: ThemeLoadState = {
    context,
    get fileCount() {
      return seen.size - initialCount
    },
    seen,
    sources,
  }

  if (
    supportsCurrentDocumentDirectives(context) &&
    (await loadCurrentTailwindDirectives(state, currentSource))
  ) {
    return []
  }

  if (await loadConfiguredTailwindPaths(state, context.filePath, paths)) {
    return []
  }

  sources.push(currentSource)

  return sources
}

/**
 * Load relative CSS directives from the current source and report cancellation.
 */
async function loadCurrentTailwindDirectives(
  state: ThemeLoadState,
  source: ParsedTailwindThemeSource,
): Promise<boolean> {
  const { context } = state

  const directiveResult = await visitInOrder(
    source.directives,
    async directive => {
      if (isCancelled(context.signal)) {
        return true
      }

      const dependency = resolveRelativeCssSpecifier(
        context.filePath ?? '',
        directive.specifier,
      )

      if (isNonEmptyString(dependency)) {
        await visitTailwindThemeSource(state, dependency, 1)
      }

      return undefined
    },
  )

  if (directiveResult !== undefined) {
    return directiveResult
  }

  return isCancelled(context.signal)
}

/**
 * Load configured theme paths within file limits and report cancellation.
 */
async function loadConfiguredTailwindPaths(
  state: ThemeLoadState,
  baseFilePath: string,
  paths: readonly string[],
): Promise<boolean> {
  const { context } = state

  const configuredPathResult = await visitInOrder(
    paths,
    async configuredPath => {
      if (isCancelled(context.signal) || state.fileCount >= MAX_THEME_FILES) {
        return isCancelled(context.signal)
      }

      const candidates = await expandConfiguredPath(
        baseFilePath,
        configuredPath,
        {
          limit: MAX_THEME_FILES - state.fileCount,
          workspaceReadBudget: context.workspaceReadBudget,
          signal: context.signal,
        },
      )

      const candidateResult = await visitInOrder(
        candidates,
        async candidate => {
          if (isCancelled(context.signal)) {
            return true
          }

          await visitTailwindThemeSource(state, candidate, 0)

          return undefined
        },
      )

      if (candidateResult !== undefined) {
        return candidateResult
      }

      return undefined
    },
  )

  if (configuredPathResult !== undefined) {
    return configuredPathResult
  }

  return isCancelled(context.signal)
}

/**
 * Visit a theme source and its dependencies within depth and read limits.
 */
async function visitTailwindThemeSource(
  state: ThemeLoadState,
  filePath: string,
  depth: number,
) {
  const { context } = state

  if (isCancelled(context.signal)) {
    return
  }

  const identity = getWorkspacePathIdentity(filePath)

  if (skipThemeSource(state, identity, filePath)) {
    return
  }

  state.seen.add(identity)

  const sourceText = await readCachedSource(
    filePath,
    context.workspaceReadBudget,
    context.signal,
  )

  if (isCancelled(context.signal) || sourceText === null) {
    return
  }

  const source = {
    ...parseTailwindThemeSource(sourceText, filePath),
    sourceText,
  }

  if (depth < MAX_IMPORT_DEPTH) {
    const directiveResult = await visitInOrder(
      source.directives,
      async directive => {
        if (isCancelled(context.signal)) {
          return true
        }

        if (state.fileCount >= MAX_THEME_FILES) {
          return 'stop' as const
        }

        const dependency = resolveRelativeCssSpecifier(
          filePath,
          directive.specifier,
        )

        if (isNonEmptyString(dependency)) {
          await visitTailwindThemeSource(state, dependency, depth + 1)
        }

        return undefined
      },
    )

    if (directiveResult !== undefined && directiveResult !== 'stop') {
      return
    }
  }

  if (!isCancelled(context.signal)) {
    state.sources.push(source)
  }
}

function skipThemeSource(
  state: ThemeLoadState,
  identity: string,
  filePath: string,
) {
  return (
    state.fileCount >= MAX_THEME_FILES ||
    state.seen.has(identity) ||
    !isCssPath(filePath)
  )
}

/**
 * Expand a configured file, directory, or glob into bounded CSS source paths.
 */
async function expandConfiguredPath(
  baseFilePath: string,
  configuredPath: string,
  {
    limit,
    workspaceReadBudget,
    signal,
  }: {
    limit: number
    workspaceReadBudget?: WorkspaceReadBudget
    signal?: CancellationSignal
  },
): Promise<string[]> {
  if (isCancelled(signal)) {
    return []
  }

  try {
    if (isWorkspaceGlob(configuredPath)) {
      const matches = await findWorkspaceFiles(
        resolveWorkspaceGlob(configuredPath, baseFilePath),
        limit,
      )

      return activeMatches(signal, matches)
    }

    const resolved = isAbsoluteWorkspacePath(configuredPath)
      ? configuredPath
      : resolveWorkspacePath(baseFilePath, configuredPath)

    if (workspaceReadBudget && !workspaceReadBudget.tryClaim(resolved)) {
      return []
    }

    const isDirectory = await workspacePathIsDirectory(resolved)

    if (isCancelled(signal)) {
      return []
    }

    if (isDirectory) {
      const matches = await findWorkspaceFiles(
        { basePath: resolved, pattern: '**/*.css' },
        limit,
      )

      return isCancelled(signal) ? [] : matches
    }

    return [resolved]
  } catch {
    return []
  }
}

function activeMatches(
  signal: CancellationSignal | undefined,
  matches: string[],
): string[] {
  return isCancelled(signal) ? [] : matches
}

/**
 * Resolve a relative CSS import specifier against its containing file.
 */
function resolveRelativeCssSpecifier(
  filePath: string,
  specifier: string,
): string | null {
  if (
    (!specifier.startsWith('./') && !specifier.startsWith('../')) ||
    extnameWorkspacePath(specifier).toLowerCase() !== '.css'
  ) {
    return null
  }

  return resolveWorkspacePath(filePath, specifier)
}

/**
 * Read a bounded theme source, reusing cache entries with matching metadata.
 */
async function readCachedSource(
  filePath: string,
  workspaceReadBudget?: WorkspaceReadBudget,
  signal?: CancellationSignal,
): Promise<string | null> {
  if (isCancelled(signal)) {
    return null
  }

  if (exceedsReadBudget(workspaceReadBudget, filePath)) {
    return null
  }

  try {
    const identity = getWorkspacePathIdentity(filePath)
    const stat = await statWorkspaceFile(filePath)

    if (isCancelled(signal)) {
      return null
    }

    if (stat.size > MAX_THEME_FILE_SIZE) {
      return null
    }

    const cached = sourceTextCache.get(identity)

    if (cached && matchesThemeVersion(cached, stat)) {
      return cached.text
    }

    if (isCancelled(signal)) {
      return null
    }

    const text = await readWorkspaceFile(filePath)

    if (isCancelled(signal)) {
      return null
    }

    cacheSource(identity, stat, text)

    return text
  } catch {
    return null
  }
}

function matchesThemeVersion(
  cached: SourceCacheEntry,
  stat: WorkspaceFileStat,
) {
  return (
    cached.documentSession === stat.documentSession &&
    cached.documentVersion === stat.documentVersion &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.size === stat.size
  )
}

/**
 * Check whether a workspace path has a CSS extension.
 */
function isCssPath(filePath: string): boolean {
  return extnameWorkspacePath(filePath).toLowerCase() === '.css'
}

/**
 * Check whether the current document supports CSS theme directives.
 */
function supportsCurrentDocumentDirectives(context: StrategyContext): boolean {
  return (
    STYLE_LANGUAGES.has(context.languageId) ||
    (isNonEmptyString(context.filePath) &&
      isEmbeddedStyleFilePath(context.filePath))
  )
}

function cacheSource(identity: string, stat: WorkspaceFileStat, text: string) {
  sourceTextCache.set(identity, { ...stat, text })

  if (sourceTextCache.size > MAX_CACHE_SIZE) {
    const oldest = sourceTextCache.keys().next().value

    if (isNonEmptyString(oldest)) {
      sourceTextCache.delete(oldest)
    }
  }
}
