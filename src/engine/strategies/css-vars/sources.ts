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
import type { CancellationSignal } from '../../detection'
import type { CssVarDeclaration } from './parser'
import { collectCssVarDeclarations } from './parser'

/**
 * Stylesheet extensions accepted as external custom property sources.
 */
const CSS_VAR_SOURCE_EXTENSIONS = new Set(['.css', '.scss', '.less'])

/**
 * Maximum source files selected across all configured paths in one scan.
 */
const MAX_CSS_VAR_SOURCE_FILES = 64

/**
 * Maximum size in bytes of an external stylesheet before reading its text.
 */
const MAX_CSS_VAR_SOURCE_FILE_SIZE = 512 * 1024

/**
 * Maximum stylesheet snapshots retained before evicting the oldest entry.
 */
const MAX_CSS_VAR_SOURCE_CACHE_SIZE = 256

/**
 * Cached stylesheet and metadata used to detect changes on disk or in an
 * editor.
 */
interface CssVarSourceCacheEntry {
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
 * Search paths, trust rules, and read limits for external custom properties.
 */
export interface LoadCssVarSourceDeclarationsOptions {
  /**
   * Requesting document path or URI used to resolve relative sources.
   */
  readonly filePath: string

  /**
   * Configured files, directories, and globs in lookup order.
   */
  readonly paths: readonly string[]

  /**
   * Selectors whose properties may supply cross-file values.
   */
  readonly trustedSelectors: readonly string[]

  /**
   * Optional reporter for skipped sources and read failures.
   */
  readonly debug?: (message: string) => void

  /**
   * Cancellation shared by source discovery and file reads.
   */
  readonly signal?: CancellationSignal

  /**
   * Optional limit on distinct workspace paths claimed by the scan.
   */
  readonly workspaceReadBudget?: WorkspaceReadBudget
}

/**
 * Stylesheet snapshots keyed by source path and checked against current
 * metadata.
 */
const cssVarSourceTextCache = new Map<string, CssVarSourceCacheEntry>()

/**
 * Load CSS custom property declarations from configured source paths.
 *
 * @param options - Source paths, current file path, and trusted selectors
 * @returns Parsed external custom property declarations
 */
export async function loadCssVarSourceDeclarations(
  options: LoadCssVarSourceDeclarationsOptions,
): Promise<CssVarDeclaration[]> {
  const declarations: CssVarDeclaration[] = []

  if (isCancelled(options.signal)) {
    return declarations
  }

  const filePaths = await collectCssVarSourceFilePaths(options)

  if (isCancelled(options.signal)) {
    return declarations
  }

  let sourceOrderOffset = 0

  await visitInOrder(filePaths, async filePath => {
    if (isCancelled(options.signal)) {
      return 'stop' as const
    }

    const text = await readCachedCssVarSourceFile(
      filePath,
      options.debug,
      options.workspaceReadBudget,
      options.signal,
    )

    if (isCancelled(options.signal)) {
      return 'stop' as const
    }

    if (text === null) {
      return undefined
    }

    const fileDeclarations = collectCssVarDeclarations(text, {
      filePath,
      includeSourceText: true,
      sourceOrderOffset,
      trustedSelectors: options.trustedSelectors,
    })

    for (const declaration of fileDeclarations) {
      declarations.push(declaration)
    }

    sourceOrderOffset += fileDeclarations.length

    return undefined
  })

  return isCancelled(options.signal) ? [] : declarations
}

/**
 * Expand configured CSS variable source paths to concrete file paths.
 *
 * @param options - Source loading options
 * @returns Deduplicated CSS-like source file paths
 */
async function collectCssVarSourceFilePaths(
  options: LoadCssVarSourceDeclarationsOptions,
): Promise<string[]> {
  const filePaths: string[] = []
  const seen = new Set([getWorkspacePathIdentity(options.filePath)])

  await visitInOrder(options.paths, async sourcePath => {
    if (isCancelled(options.signal)) {
      return 'stop' as const
    }

    if (filePaths.length >= MAX_CSS_VAR_SOURCE_FILES) {
      return 'stop' as const
    }

    const candidates = await expandCssVarSourcePath(
      options.filePath,
      sourcePath,
      {
        debug: options.debug,
        workspaceReadBudget: options.workspaceReadBudget,
        signal: options.signal,
      },
    )

    if (isCancelled(options.signal)) {
      return 'stop' as const
    }

    for (const candidate of candidates) {
      if (filePaths.length >= MAX_CSS_VAR_SOURCE_FILES) {
        debugLog(options.debug, 'Skipped CSS variable source files after limit')
        break
      }

      const identity = getWorkspacePathIdentity(candidate)

      if (!isCssLikeSourcePath(candidate) || seen.has(identity)) {
        continue
      }

      seen.add(identity)
      filePaths.push(candidate)
    }

    return undefined
  })

  return filePaths
}

/**
 * Resolve a configured CSS variable source path against the current file.
 *
 * @param filePath - Current document file path or URI
 * @param sourcePath - Configured source path
 * @returns Absolute source path or URI
 */
function resolveCssVarSourcePath(filePath: string, sourcePath: string): string {
  return isAbsoluteWorkspacePath(sourcePath)
    ? sourcePath
    : resolveWorkspacePath(filePath, sourcePath)
}

/**
 * Expand one configured source path, directory, or glob.
 *
 * @param baseFilePath - Current document file path or URI
 * @param sourcePath - Configured source path
 * @param debug - Optional debug logger
 * @param workspaceReadBudget - Shared allowance for probing configured paths
 * @param signal - Cancellation state of the current scan
 * @returns Candidate source file paths
 */
async function expandCssVarSourcePath(
  baseFilePath: string,
  sourcePath: string,
  {
    debug,
    workspaceReadBudget,
    signal,
  }: {
    debug?: (message: string) => void
    workspaceReadBudget?: WorkspaceReadBudget
    signal?: CancellationSignal
  } = {},
): Promise<string[]> {
  if (isCancelled(signal)) {
    return []
  }

  if (isWorkspaceGlob(sourcePath)) {
    try {
      const matches = await findWorkspaceFiles(
        resolveWorkspaceGlob(sourcePath, baseFilePath),
        MAX_CSS_VAR_SOURCE_FILES,
      )

      return isCancelled(signal) ? [] : matches
    } catch {
      return skipPath(sourcePath, debug)
    }
  }

  const filePath = resolveCssVarSourcePath(baseFilePath, sourcePath)

  if (exceedsReadBudget(workspaceReadBudget, filePath)) {
    return skipPath(filePath, debug)
  }

  const isDirectory = await workspacePathIsDirectory(filePath)

  if (isCancelled(signal)) {
    return []
  }

  if (isDirectory) {
    return collectDirectoryCssVarSourceFilePaths(filePath, debug, signal)
  }

  return [filePath]
}

/**
 * Collect CSS-like source files from a configured directory.
 *
 * @param dirPath - Directory path or URI
 * @param debug - Optional debug logger
 * @param signal - Cancellation state of the current scan
 * @returns Matching CSS, SCSS, and Less files
 */
async function collectDirectoryCssVarSourceFilePaths(
  dirPath: string,
  debug?: (message: string) => void,
  signal?: CancellationSignal,
): Promise<string[]> {
  if (isCancelled(signal)) {
    return []
  }

  try {
    const matches = await findWorkspaceFiles(
      {
        basePath: dirPath,
        pattern: '**/*.{css,scss,less}',
      },
      MAX_CSS_VAR_SOURCE_FILES,
    )

    return isCancelled(signal) ? [] : matches
  } catch {
    return skipPath(dirPath, debug)
  }
}

/**
 * Read and cache a CSS variable source file.
 *
 * @param filePath - Source file path or URI
 * @param debug - Optional debug logger
 * @param workspaceReadBudget - Shared allowance for distinct source paths
 * @param signal - Cancellation state of the current scan
 * @returns File text, or null when skipped/unreadable
 */
async function readCachedCssVarSourceFile(
  filePath: string,
  debug?: (message: string) => void,
  workspaceReadBudget?: WorkspaceReadBudget,
  signal?: CancellationSignal,
): Promise<string | null> {
  if (isCancelled(signal)) {
    return null
  }

  if (exceedsReadBudget(workspaceReadBudget, filePath)) {
    debugLog(
      debug,
      `Skipped CSS variable source file after budget: ${filePath}`,
    )

    return null
  }

  try {
    const stats = await statWorkspaceFile(filePath)

    if (isCancelled(signal)) {
      return null
    }

    if (stats.size > MAX_CSS_VAR_SOURCE_FILE_SIZE) {
      debugLog(debug, `Skipped large CSS variable source file: ${filePath}`)

      return null
    }

    const cached = cssVarSourceTextCache.get(filePath)

    if (cached && matchesCssVersion(cached, stats)) {
      return cached.text
    }

    if (isCancelled(signal)) {
      return null
    }

    const text = await readWorkspaceFile(filePath)

    if (isCancelled(signal)) {
      return null
    }

    cssVarSourceTextCache.set(filePath, {
      documentSession: stats.documentSession,
      documentVersion: stats.documentVersion,
      mtimeMs: stats.mtimeMs,
      size: stats.size,
      text,
    })
    pruneCssVarSourceTextCache()

    return text
  } catch {
    debugLog(debug, `Skipped unreadable CSS variable source file: ${filePath}`)

    return null
  }
}

function matchesCssVersion(
  cached: CssVarSourceCacheEntry,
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
 * Keep the CSS variable source text cache under its size limit.
 */
function pruneCssVarSourceTextCache() {
  if (cssVarSourceTextCache.size <= MAX_CSS_VAR_SOURCE_CACHE_SIZE) {
    return
  }

  const oldestKey = cssVarSourceTextCache.keys().next().value

  if (isNonEmptyString(oldestKey)) {
    cssVarSourceTextCache.delete(oldestKey)
  }
}

/**
 * Check whether a path has a supported stylesheet extension.
 *
 * @param filePath - Candidate file path or URI
 * @returns Whether the path points to a CSS-like source file
 */
function isCssLikeSourcePath(filePath: string): boolean {
  return CSS_VAR_SOURCE_EXTENSIONS.has(
    extnameWorkspacePath(filePath).toLowerCase(),
  )
}

/**
 * Report and skip a source path.
 *
 * @param filePath - Skipped path
 * @param debug - Optional debug logger
 * @returns Empty candidate list
 */
function skipPath(
  filePath: string,
  debug?: (message: string) => void,
): string[] {
  debugLog(debug, `Skipped CSS variable source path: ${filePath}`)

  return []
}

/**
 * Emit a best-effort debug message.
 *
 * @param debug - Optional debug logger
 * @param message - Message to log
 */
function debugLog(
  debug: ((message: string) => void) | undefined,
  message: string,
) {
  debug?.(message)
}
