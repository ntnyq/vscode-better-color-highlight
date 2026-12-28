import { isNonEmptyString, isCancelled } from '../../../shared/guards'
import { visitInOrder } from '../../../shared/sequential'
import {
  basenameWorkspacePath,
  extnameWorkspacePath,
  dirnameWorkspacePath,
  joinWorkspacePath,
  isAbsoluteWorkspacePath,
  resolveWorkspacePath,
  statWorkspaceFile,
  readWorkspaceFile,
  getWorkspacePathIdentity,
  workspacePathExists,
} from '../../../shared/workspace/file-system'
import { exceedsReadBudget } from '../../../shared/workspace/read-budget'
import type { WorkspaceReadBudget } from '../../../shared/workspace/read-budget'
import type { WorkspaceFileStat } from '../../../shared/workspace/types'
import type { CancellationSignal, StrategyContext } from '../../detection'

/**
 * Maximum unique module-path metadata probes, including missing files.
 */
const MAX_SCSS_MODULE_PROBES = 1024

/**
 * Maximum number of SCSS dependency file contents kept in memory.
 */
const MAX_SCSS_FILE_CONTENT_CACHE_SIZE = 256

/**
 * Maximum SCSS dependency file size read during cross-file resolution.
 */
const MAX_SCSS_FILE_SIZE = 512 * 1024

/**
 * Cached SCSS dependency file content and metadata used for invalidation.
 */
interface ScssFileContentCacheEntry {
  /**
   * Open text-document version when the dependency has unsaved changes.
   */
  readonly documentVersion?: number

  /**
   * Open document identity used to distinguish matching versions after a
   * reopen.
   */
  readonly documentSession?: number

  /**
   * Last known file modification timestamp.
   */
  readonly mtimeMs: number

  /**
   * Last known file size in bytes.
   */
  readonly size: number

  /**
   * File text read with UTF-8 encoding.
   */
  readonly text: string
}

/**
 * Process-wide cache for dependency file contents.
 */
const scssFileContentCache = new Map<string, ScssFileContentCacheEntry>()

/**
 * Mutable state shared while resolving a bounded SCSS dependency graph.
 */
export interface ScssResolveState {
  /**
   * Request-local existence results also bound failed module discovery.
   */
  readonly moduleProbes: Map<string, boolean>

  /**
   * Cancellation shared through dependency traversal.
   */
  readonly signal?: CancellationSignal

  /**
   * Files currently on the recursion stack.
   */
  readonly resolvingFiles: Set<string>

  /**
   * Additional Sass load paths for non-relative module specifiers.
   */
  readonly loadPaths: readonly string[]

  /**
   * Shared bound for unique workspace dependency reads.
   */
  readonly workspaceReadBudget?: WorkspaceReadBudget

  /**
   * Number of files read during the current resolution run.
   */
  readonly filesRead: number
  recordRead: () => void
}

/**
 * Initialize SCSS dependency resolution state from the strategy context.
 */
export function createScssResolveState(
  context?: StrategyContext,
): ScssResolveState {
  let filesRead = 0

  return {
    moduleProbes: new Map(),
    resolvingFiles: new Set(
      isNonEmptyString(context?.filePath) ? [context.filePath] : [],
    ),
    loadPaths: context?.scssLoadPaths ?? [],
    signal: context?.signal,
    workspaceReadBudget: context?.workspaceReadBudget,
    get filesRead() {
      return filesRead
    },
    recordRead() {
      filesRead++
    },
  }
}

/**
 * Build file, partial, and index candidates for one Sass module path.
 *
 * @param specPath - Module path resolved against an importer or load path.
 * @returns Candidate file paths in lookup order.
 */
function getScssModuleCandidatesForPath(specPath: string): string[] {
  const specBase = basenameWorkspacePath(specPath)
  const ext = extnameWorkspacePath(specBase)
  const withoutExt = ext ? specPath.slice(0, -ext.length) : specPath
  const fileName = basenameWorkspacePath(withoutExt)
  const fileDir = dirnameWorkspacePath(withoutExt)

  return [
    `${withoutExt}.scss`,
    `${withoutExt}.sass`,
    joinWorkspacePath(fileDir, `_${fileName}.scss`),
    joinWorkspacePath(fileDir, `_${fileName}.sass`),
    joinWorkspacePath(withoutExt, 'index.scss'),
    joinWorkspacePath(withoutExt, '_index.scss'),
  ]
}

/**
 * Check whether a Sass module specifier is relative to the current file.
 *
 * @param specifier - The raw Sass module specifier
 * @returns Whether the specifier starts with `.` path syntax
 */
function isRelativeScssSpecifier(specifier: string): boolean {
  return /^\.{1,2}(?:[/\\]|$)/u.test(specifier)
}

/**
 * Collect nearest `node_modules` directories from the current file upward.
 *
 * @param fromFilePath - The file path containing the Sass statement
 * @returns Candidate `node_modules` directories from nearest to farthest
 */
function getNearestNodeModulesPaths(fromFilePath: string): string[] {
  const paths: string[] = []
  let currentDir = dirnameWorkspacePath(fromFilePath)

  for (;;) {
    paths.push(joinWorkspacePath(currentDir, 'node_modules'))

    const parentDir = dirnameWorkspacePath(currentDir)

    if (parentDir === currentDir) {
      break
    }

    currentDir = parentDir
  }

  return paths
}

/**
 * Normalize configured Sass load paths relative to the current file.
 *
 * @param fromFilePath - The file path containing the Sass statement
 * @param loadPaths - Raw configured Sass load paths
 * @returns Absolute load paths in declaration order
 */
function normalizeScssLoadPaths(
  fromFilePath: string,
  loadPaths: readonly string[],
): string[] {
  return loadPaths.map(loadPath =>
    isAbsoluteWorkspacePath(loadPath)
      ? loadPath
      : resolveWorkspacePath(fromFilePath, loadPath),
  )
}

/**
 * Check whether this strategy may read SCSS dependencies for the current file.
 *
 * @param context - Optional strategy context
 * @returns Whether cross-file SCSS resolution is enabled and trusted
 */
export function canResolveScssAcrossFiles(context?: StrategyContext): boolean {
  return (
    context?.resolveScssVariablesAcrossFiles === true &&
    context.workspaceIsTrusted !== false
  )
}

/**
 * Build local filesystem candidates for a Sass module specifier.
 *
 * @param fromFilePath - The file path containing the Sass statement
 * @param specifier - The raw Sass module specifier
 * @param loadPaths - Additional Sass load paths for bare specifiers
 * @returns Candidate file paths in Sass resolution order
 */
function getScssModuleCandidates(
  fromFilePath: string,
  specifier: string,
  loadPaths: readonly string[],
): string[] {
  const initialPaths = [
    isAbsoluteWorkspacePath(specifier)
      ? specifier
      : joinWorkspacePath(dirnameWorkspacePath(fromFilePath), specifier),
  ]

  if (
    !isAbsoluteWorkspacePath(specifier) &&
    !isRelativeScssSpecifier(specifier)
  ) {
    initialPaths.push(
      ...normalizeScssLoadPaths(fromFilePath, loadPaths).map(loadPath =>
        joinWorkspacePath(loadPath, specifier),
      ),
      ...getNearestNodeModulesPaths(fromFilePath).map(nodeModulesPath =>
        joinWorkspacePath(nodeModulesPath, specifier),
      ),
    )
  }

  return initialPaths.flatMap(getScssModuleCandidatesForPath)
}

/**
 * Reuse a Sass dependency snapshot while its file and editor metadata match.
 *
 * @param filePath - Resolved path or URI of the dependency.
 * @param workspaceReadBudget - Shared allowance for distinct dependencies.
 * @param signal - Cancellation state of the requesting scan.
 * @returns Source text, or null if cancelled, unreadable, or over budget.
 */
export async function readCachedScssFile(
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
    const stats = await statWorkspaceFile(filePath)

    if (isCancelled(signal)) {
      return null
    }

    if (stats.size > MAX_SCSS_FILE_SIZE) {
      return null
    }

    const cached = scssFileContentCache.get(filePath)

    if (cached && matchesScssVersion(cached, stats)) {
      return cached.text
    }

    if (isCancelled(signal)) {
      return null
    }

    const text = await readWorkspaceFile(filePath)

    if (isCancelled(signal)) {
      return null
    }

    cacheSource(filePath, stats, text)

    return text
  } catch {
    return null
  }
}

function matchesScssVersion(
  cached: ScssFileContentCacheEntry,
  stats: WorkspaceFileStat,
) {
  return (
    cached.documentSession === stats.documentSession &&
    cached.documentVersion === stats.documentVersion &&
    cached.mtimeMs === stats.mtimeMs &&
    cached.size === stats.size
  )
}

/**
 * Resolve a local Sass module specifier to a concrete file path.
 *
 * @param fromFilePath - The file path containing the Sass statement
 * @param specifier - The raw Sass module specifier
 * @param state - Shared load paths, probe limits, and cancellation state
 * @returns The resolved local file path, or null when unresolved/unsupported
 */
export async function resolveScssModulePath(
  fromFilePath: string,
  specifier: string,
  state: ScssResolveState,
): Promise<string | null> {
  const { loadPaths, workspaceReadBudget, signal, moduleProbes } = state

  if (isCancelled(signal)) {
    return null
  }

  if (/^(?:sass:|https?:|npm:)/u.test(specifier)) {
    return null
  }

  const candidateResult = await visitInOrder(
    getScssModuleCandidates(fromFilePath, specifier, loadPaths),
    async candidate => {
      if (isCancelled(signal)) {
        return null
      }

      if (workspaceReadBudget && !workspaceReadBudget.tryClaim(candidate)) {
        return undefined
      }

      const identity = getWorkspacePathIdentity(candidate)
      let exists = moduleProbes.get(identity)

      if (exists === undefined) {
        if (moduleProbes.size >= MAX_SCSS_MODULE_PROBES) {
          return null
        }

        exists = await workspacePathExists(candidate)
        moduleProbes.set(identity, exists)
      }

      if (isCancelled(signal)) {
        return null
      }

      if (exists) {
        return candidate
      }

      return undefined
    },
  )

  if (candidateResult !== undefined) {
    return candidateResult
  }

  return null
}

function cacheSource(filePath: string, stats: WorkspaceFileStat, text: string) {
  scssFileContentCache.set(filePath, {
    documentSession: stats.documentSession,
    documentVersion: stats.documentVersion,
    mtimeMs: stats.mtimeMs,
    size: stats.size,
    text,
  })

  if (scssFileContentCache.size > MAX_SCSS_FILE_CONTENT_CACHE_SIZE) {
    const oldestKey = scssFileContentCache.keys().next().value

    if (isNonEmptyString(oldestKey)) {
      scssFileContentCache.delete(oldestKey)
    }
  }
}
