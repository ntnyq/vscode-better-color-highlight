import { STYLE_LANGUAGES } from '../../../shared/constants'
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
import type { WorkspaceReadBudget } from '../../../shared/workspace/read-budget'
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
  fileCount: number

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
  if (!context.workspaceIsTrusted || !context.filePath || paths.length === 0) {
    return [currentSource]
  }
  if (context.signal?.isCancellationRequested) {
    return []
  }

  const seen = new Set<string>()
  if (supportsCurrentDocumentDirectives(context)) {
    seen.add(getWorkspacePathIdentity(context.filePath))
  }
  const state: ThemeLoadState = { context, fileCount: 0, seen, sources }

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
  for (const directive of source.directives) {
    if (context.signal?.isCancellationRequested) {
      return true
    }
    const dependency = resolveRelativeCssSpecifier(
      context.filePath ?? '',
      directive.specifier,
    )
    if (dependency) {
      await visitTailwindThemeSource(state, dependency, 1)
    }
  }
  return context.signal?.isCancellationRequested === true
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
  for (const configuredPath of paths) {
    if (
      context.signal?.isCancellationRequested ||
      state.fileCount >= MAX_THEME_FILES
    ) {
      return context.signal?.isCancellationRequested === true
    }
    const candidates = await expandConfiguredPath(
      baseFilePath,
      configuredPath,
      MAX_THEME_FILES - state.fileCount,
      context.workspaceReadBudget,
      context.signal,
    )
    for (const candidate of candidates) {
      if (context.signal?.isCancellationRequested) {
        return true
      }
      await visitTailwindThemeSource(state, candidate, 0)
    }
  }
  return context.signal?.isCancellationRequested === true
}

/**
 * Visit a theme source and its dependencies within depth and read limits.
 */
async function visitTailwindThemeSource(
  state: ThemeLoadState,
  filePath: string,
  depth: number,
): Promise<void> {
  const { context } = state
  if (context.signal?.isCancellationRequested) {
    return
  }
  const identity = getWorkspacePathIdentity(filePath)
  if (
    state.fileCount >= MAX_THEME_FILES ||
    state.seen.has(identity) ||
    !isCssPath(filePath)
  ) {
    return
  }
  state.seen.add(identity)
  state.fileCount++

  const sourceText = await readCachedSource(
    filePath,
    context.workspaceReadBudget,
    context.signal,
  )
  if (context.signal?.isCancellationRequested || sourceText === null) {
    return
  }
  const source = {
    ...parseTailwindThemeSource(sourceText, filePath),
    sourceText,
  }
  if (depth < MAX_IMPORT_DEPTH) {
    for (const directive of source.directives) {
      if (context.signal?.isCancellationRequested) {
        return
      }
      if (state.fileCount >= MAX_THEME_FILES) {
        break
      }
      const dependency = resolveRelativeCssSpecifier(
        filePath,
        directive.specifier,
      )
      if (dependency) {
        await visitTailwindThemeSource(state, dependency, depth + 1)
      }
    }
  }
  if (!context.signal?.isCancellationRequested) {
    state.sources.push(source)
  }
}

/**
 * Expand a configured file, directory, or glob into bounded CSS source paths.
 */
async function expandConfiguredPath(
  baseFilePath: string,
  configuredPath: string,
  limit: number,
  workspaceReadBudget?: WorkspaceReadBudget,
  signal?: CancellationSignal,
): Promise<string[]> {
  if (signal?.isCancellationRequested) {
    return []
  }
  try {
    if (isWorkspaceGlob(configuredPath)) {
      const matches = await findWorkspaceFiles(
        resolveWorkspaceGlob(configuredPath, baseFilePath),
        limit,
      )
      return signal?.isCancellationRequested ? [] : matches
    }

    const resolved = isAbsoluteWorkspacePath(configuredPath)
      ? configuredPath
      : resolveWorkspacePath(baseFilePath, configuredPath)
    if (workspaceReadBudget && !workspaceReadBudget.tryClaim(resolved)) {
      return []
    }
    const isDirectory = await workspacePathIsDirectory(resolved)
    if (signal?.isCancellationRequested) {
      return []
    }
    if (isDirectory) {
      const matches = await findWorkspaceFiles(
        { basePath: resolved, pattern: '**/*.css' },
        limit,
      )
      return signal?.isCancellationRequested ? [] : matches
    }
    return [resolved]
  } catch {
    return []
  }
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
  if (signal?.isCancellationRequested) {
    return null
  }
  if (workspaceReadBudget && !workspaceReadBudget.tryClaim(filePath)) {
    return null
  }

  try {
    const identity = getWorkspacePathIdentity(filePath)
    const stat = await statWorkspaceFile(filePath)
    if (signal?.isCancellationRequested) {
      return null
    }
    if (stat.size > MAX_THEME_FILE_SIZE) {
      return null
    }
    const cached = sourceTextCache.get(identity)
    if (
      cached &&
      cached.documentSession === stat.documentSession &&
      cached.documentVersion === stat.documentVersion &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size
    ) {
      return cached.text
    }

    if (signal?.isCancellationRequested) {
      return null
    }
    const text = await readWorkspaceFile(filePath)
    if (signal?.isCancellationRequested) {
      return null
    }
    sourceTextCache.set(identity, { ...stat, text })
    if (sourceTextCache.size > MAX_CACHE_SIZE) {
      const oldest = sourceTextCache.keys().next().value
      if (oldest) {
        sourceTextCache.delete(oldest)
      }
    }
    return text
  } catch {
    return null
  }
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
    Boolean(context.filePath && isEmbeddedStyleFilePath(context.filePath))
  )
}
