import { isString } from '@ntnyq/utils'
import type { TextDocument } from 'vscode'
import { isNonEmptyString } from '../guards'
import type {
  WorkspaceDirectoryEntry,
  WorkspaceFileStat,
  WorkspacePathParts,
} from './types'

/**
 * Per-instance identifiers that distinguish documents reopened at the same
 * version.
 */
const documentSessions = new WeakMap<TextDocument, number>()

/**
 * Drive prefixes to exclude from URI scheme detection.
 */
const WINDOWS_DRIVE_PATH_REGEX = /^[a-z]:[/\\]/iu

/**
 * Characters that switch a configured path to a glob search.
 */
const GLOB_CHARACTER_REGEX = /[*?[\]{}]/u

/**
 * Separate the scheme and optional authority from the path, dropping query and
 * fragment.
 */
const URI_PATH_REGEX =
  /^(?<prefix>[a-z][\d+.a-z-]*:(?:\/\/[^/?#]*)?)(?<path>[^?#]*)/iu

/**
 * Last identifier assigned to an open text document.
 */
let nextDocumentSession = 0

/**
 * Relative glob search rooted at a local or virtual workspace directory.
 */
export interface WorkspaceFindFilesPattern {
  /**
   * Directory path or URI used as the search root.
   */
  readonly basePath: string

  /**
   * Glob matched relative to the search root.
   */
  readonly pattern: string
}

/**
 * Whether a configured path contains glob metacharacters.
 *
 * @param path - Configured workspace source before resolving relative paths.
 * @returns Whether the path contains a supported wildcard or grouping
 *   character.
 */
export function isWorkspaceGlob(path: string): boolean {
  return GLOB_CHARACTER_REGEX.test(path)
}

/**
 * Split a workspace glob into a directory and a relative pattern.
 *
 * @param value - Configured path or glob with either slash style.
 * @param baseFilePath - Document whose parent anchors a relative pattern.
 * @returns A directory path or URI and the pattern relative to that directory.
 */
export function resolveWorkspaceGlob(
  value: string,
  baseFilePath?: string,
): WorkspaceFindFilesPattern {
  const path = value.replaceAll('\\', '/')

  if (!isAbsoluteWorkspacePath(path) && baseFilePath !== undefined) {
    // RelativePattern matches descendants of its base directory. Resolve
    // leading dot segments here so the pattern starts below that directory.
    const prefix = /^(?:\.{1,2}\/)+/u.exec(path)?.[0] ?? ''

    return {
      basePath: joinWorkspacePath(dirnameWorkspacePath(baseFilePath), prefix),
      pattern: path.slice(prefix.length),
    }
  }

  const globIndex = path.search(GLOB_CHARACTER_REGEX)
  const slash = path.lastIndexOf(
    '/',
    globIndex === -1 ? path.length : globIndex,
  )
  const parts = parseWorkspacePath(path.slice(0, slash + 1))
  const root = getWorkspacePathRoot(parts)

  return {
    basePath: formatWorkspacePath(
      parts,
      normalizeWorkspacePath(parts.path, root),
    ),
    pattern: path.slice(slash + 1),
  }
}

/**
 * Check whether a path string is a VS Code URI string.
 *
 * @param value - The path or URI string to inspect
 * @returns Whether the value starts with a URI scheme
 */
export function isUriString(value: string): boolean {
  return !WINDOWS_DRIVE_PATH_REGEX.test(value) && URI_PATH_REGEX.test(value)
}

/**
 * Encode a URI path without treating `#` or `?` as URI syntax.
 *
 * @param path - Decoded path component
 * @returns Encoded path component
 */
function encodeUriPath(path: string): string {
  if (path === '/') {
    return '/'
  }

  const prefix = path.startsWith('/') ? '/' : ''
  const suffix = path.endsWith('/') ? '/' : ''
  const body = path
    .split('/')
    .filter(Boolean)
    .map(segment => encodeURIComponent(segment))
    .join('/')

  return `${prefix}${body}${body ? suffix : ''}`
}

/**
 * Parse a path or URI string into prefix and path parts.
 *
 * @param value - The path or URI string to parse
 * @returns Parsed workspace path parts
 */
function parseWorkspacePath(value: string): WorkspacePathParts {
  const uri = WINDOWS_DRIVE_PATH_REGEX.test(value)
    ? undefined
    : URI_PATH_REGEX.exec(value)?.groups

  if (!uri) {
    const path = value.replaceAll('\\', '/')

    return {
      prefix: '',
      path: normalizeWorkspacePath(path, getLocalPathRoot(path)),
      isUri: false,
    }
  }

  return {
    prefix: uri.prefix,
    path: decodeUriPath(uri.path) || '/',
    isUri: true,
  }
}

/**
 * Decode percent escapes in the path component of a workspace URI.
 *
 * @param path - URI path without its query or fragment.
 * @returns The decoded path, or the original string for malformed escapes.
 */
function decodeUriPath(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/**
 * Format parsed workspace path parts.
 *
 * @param parts - Parsed workspace path parts
 * @param path - Replacement path component
 * @returns Formatted path or URI string
 */
function formatWorkspacePath(parts: WorkspacePathParts, path: string): string {
  return parts.isUri ? `${parts.prefix}${encodeUriPath(path)}` : path
}

/**
 * Normalize slash-separated path segments.
 *
 * @param path - Path to normalize
 * @param root - Root prefix to preserve when resolving parent segments
 * @returns Normalized path
 */
function normalizeWorkspacePath(path: string, root = '/'): string {
  if (root !== '/' && path === root.slice(0, -1)) {
    return root
  }

  const prefix = path.startsWith(root) ? root : ''
  const segments: string[] = []

  for (const segment of path.slice(prefix.length).split('/')) {
    if (!segment || segment === '.') {
      continue
    }

    if (segment === '..') {
      segments.pop()
      continue
    }

    segments.push(segment)
  }

  return `${prefix}${segments.join('/')}`
}

/**
 * Identify the drive, UNC share, or POSIX root of a slash-separated path.
 *
 * @param path - Local path with forward slashes.
 * @returns Root prefix ending in a slash.
 */
function getLocalPathRoot(path: string): string {
  const root = /^(?:[a-z]:\/|\/\/[^/]+\/[^/]+(?:\/|$))/iu.exec(path)?.[0] ?? '/'

  return root.endsWith('/') ? root : `${root}/`
}

/**
 * Find the path boundary that parent segments cannot traverse.
 *
 * @param parts - Parsed path with its URI prefix kept separate.
 * @returns Root path preserving drive and share names for file URIs.
 */
function getWorkspacePathRoot(parts: WorkspacePathParts): string {
  if (!parts.isUri) {
    return getLocalPathRoot(parts.path)
  }

  if (/^file:(?:\/\/)?$/iu.test(parts.prefix)) {
    return /^\/[a-z]:\//iu.exec(parts.path)?.[0] ?? '/'
  }

  if (/^file:\/\//iu.test(parts.prefix)) {
    const share = /^\/[^/]+/u.exec(parts.path)?.[0]

    return isNonEmptyString(share) ? `${share}/` : '/'
  }

  return '/'
}

/**
 * Get a canonical identity for a workspace path or URI.
 *
 * Equivalent local file URI and fsPath spellings share one identity. Virtual
 * URIs retain their full URI identity.
 *
 * @param value - Local path or workspace URI
 * @returns Canonical identity suitable for deduplication
 */
export function getWorkspacePathIdentity(value: string): string {
  if (/^file:/iu.test(value)) {
    try {
      const url = new URL(value)
      const authority = url.hostname ? `//${url.hostname}` : ''
      let path = decodeURIComponent(url.pathname)

      if (/^\/[a-z]:\//iu.test(path)) {
        path = path.slice(1)
      }

      return normalizeLocalWorkspacePath(`${authority}${path}`)
    } catch {
      return value
    }
  }

  if (isAbsoluteWorkspacePath(value) && !isUriString(value)) {
    return normalizeLocalWorkspacePath(value)
  }

  return value
}

/**
 * Normalize local path separators, segments, and Windows drive casing.
 */
function normalizeLocalWorkspacePath(value: string): string {
  const normalized = value.replaceAll('\\', '/')
  const root = getLocalPathRoot(normalized)

  return normalizeWorkspacePath(normalized, root).replace(/^[a-z]:/iu, drive =>
    drive.toLowerCase(),
  )
}

/**
 * Convert a path or URI string to a VS Code Uri.
 *
 * @param value - The path or URI string to convert
 * @returns VS Code Uri for the value
 */
async function toUri(value: string) {
  const { Uri } = await import('vscode')

  return isUriString(value) ? Uri.parse(value) : Uri.file(value)
}

/**
 * Get a workspace path basename.
 *
 * @param value - The path or URI string to inspect
 * @returns The last path segment
 */
export function basenameWorkspacePath(value: string): string {
  const { path } = parseWorkspacePath(value)
  const segments = path.replace(/\/+$/u, '').split('/')

  return segments.at(-1) ?? ''
}

/**
 * Get a workspace path dirname.
 *
 * @param value - The path or URI string to inspect
 * @returns The parent path in the same string shape
 */
export function dirnameWorkspacePath(value: string): string {
  const parts = parseWorkspacePath(value)
  const normalized = parts.path.replace(/\/+$/u, '')
  const root = getWorkspacePathRoot(parts)
  const slashIndex = normalized.lastIndexOf('/')
  const parentPath =
    slashIndex < root.length ? root : normalized.slice(0, slashIndex)

  return formatWorkspacePath(parts, parentPath)
}

/**
 * Get a workspace path extension.
 *
 * @param value - The path or URI string to inspect
 * @returns The extension including the leading dot, or an empty string
 */
export function extnameWorkspacePath(value: string): string {
  const baseName = basenameWorkspacePath(value)
  const dotIndex = baseName.lastIndexOf('.')

  return dotIndex > 0 ? baseName.slice(dotIndex) : ''
}

/**
 * Check whether a path or URI is absolute.
 *
 * @param value - The path or URI string to inspect
 * @returns Whether the value is absolute
 */
export function isAbsoluteWorkspacePath(value: string): boolean {
  return (
    isUriString(value) ||
    /^[/\\]/u.test(value) ||
    WINDOWS_DRIVE_PATH_REGEX.test(value)
  )
}

/**
 * Join path segments using slash-separated workspace path semantics.
 *
 * @param base - The base path or URI string
 * @param segments - Path segments to append
 * @returns Joined path in the same string shape as the base
 */
export function joinWorkspacePath(base: string, ...segments: string[]): string {
  const parts = parseWorkspacePath(base)
  const path = normalizeWorkspacePath(
    [
      parts.path,
      ...segments.map(segment => segment.replaceAll('\\', '/')),
    ].join('/'),
    getWorkspacePathRoot(parts),
  )

  return formatWorkspacePath(parts, path)
}

/**
 * Resolve a path relative to a base file path.
 *
 * @param baseFilePath - The file path containing the relative value
 * @param value - Absolute or relative path value
 * @returns Resolved path in the same string shape as the base file path
 */
export function resolveWorkspacePath(
  baseFilePath: string,
  value: string,
): string {
  return isAbsoluteWorkspacePath(value)
    ? value
    : joinWorkspacePath(dirnameWorkspacePath(baseFilePath), value)
}

/**
 * Check whether a workspace file exists.
 *
 * @param filePath - The path or URI string to check
 * @returns Whether the file exists
 */
export async function workspacePathExists(filePath: string): Promise<boolean> {
  const { workspace } = await import('vscode')

  try {
    await workspace.fs.stat(await toUri(filePath))

    return true
  } catch {
    return false
  }
}

/**
 * Read a workspace file as UTF-8 text.
 *
 * @param filePath - The path or URI string to read
 * @returns UTF-8 file text
 */
export async function readWorkspaceFile(filePath: string): Promise<string> {
  const { workspace } = await import('vscode')
  const uri = await toUri(filePath)
  const document = workspace.textDocuments.find(
    candidate => candidate.uri.toString() === uri.toString(),
  )

  if (document) {
    return document.getText()
  }

  const bytes = await workspace.fs.readFile(uri)

  return new TextDecoder().decode(bytes)
}

/**
 * Check whether a workspace path points to a directory.
 *
 * @param filePath - The path or URI string to check
 * @returns Whether the path exists and is a directory
 */
export async function workspacePathIsDirectory(
  filePath: string,
): Promise<boolean> {
  const { FileType, workspace } = await import('vscode')

  try {
    const stat = await workspace.fs.stat(await toUri(filePath))

    return stat.type === FileType.Directory
  } catch {
    return false
  }
}

/**
 * Find workspace files matching a glob pattern.
 *
 * @param pattern - Workspace glob pattern, or a base path plus relative pattern
 * @param maxResults - Optional maximum number of results
 * @returns Matching file paths
 */
export async function findWorkspaceFiles(
  pattern: string | WorkspaceFindFilesPattern,
  maxResults?: number,
): Promise<string[]> {
  const { RelativePattern, workspace } = await import('vscode')
  const globPattern = isString(pattern)
    ? pattern
    : new RelativePattern(await toUri(pattern.basePath), pattern.pattern)
  const uris = await workspace.findFiles(globPattern, undefined, maxResults)

  return uris.map(uri => (uri.scheme === 'file' ? uri.fsPath : uri.toString()))
}

/**
 * List a directory through the filesystem provider, independent of search
 * indexes and exclusions. Symbolic links remain unknown to bounded loaders.
 *
 * @param filePath - Directory path or URI understood by the workspace provider.
 * @returns Immediate child names and kinds, with symbolic links marked unknown.
 */
export async function readWorkspaceDirectory(
  filePath: string,
): Promise<WorkspaceDirectoryEntry[]> {
  const { FileType, workspace } = await import('vscode')
  const entries = await workspace.fs.readDirectory(await toUri(filePath))

  return entries.map(([name, type]) => {
    if (type === FileType.File) {
      return {
        name,
        kind: 'file',
      }
    }

    if (type === FileType.Directory) {
      return {
        name,
        kind: 'directory',
      }
    }

    return {
      name,
      kind: 'unknown',
    }
  })
}

/**
 * Stat a workspace file.
 *
 * @param filePath - The path or URI string to stat
 * @returns File metadata for cache invalidation
 */
export async function statWorkspaceFile(
  filePath: string,
): Promise<WorkspaceFileStat> {
  const { workspace } = await import('vscode')
  const uri = await toUri(filePath)
  const stat = await workspace.fs.stat(uri)
  const document = workspace.textDocuments.find(
    candidate => candidate.uri.toString() === uri.toString(),
  )
  const documentText = document?.getText()
  let documentSession = document && documentSessions.get(document)

  if (document && documentSession === undefined) {
    documentSession = ++nextDocumentSession
    documentSessions.set(document, documentSession)
  }

  return {
    documentSession,
    documentVersion: document?.version,
    mtimeMs: stat.mtime,
    size:
      documentText === undefined
        ? stat.size
        : new TextEncoder().encode(documentText).byteLength,
  }
}
