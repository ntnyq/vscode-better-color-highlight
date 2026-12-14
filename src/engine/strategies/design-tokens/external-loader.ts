import {
  extnameWorkspacePath,
  getWorkspacePathIdentity,
  isAbsoluteWorkspacePath,
  readWorkspaceFile,
  resolveWorkspacePath,
  statWorkspaceFile,
} from '../../../shared/workspace/file-system'
import type { WorkspaceReadBudget } from '../../../shared/workspace/read-budget'
import { createWorkspaceReadBudget } from '../../../shared/workspace/read-budget'
import type {
  CancellationSignal,
  ColorMatch,
  ReferenceLocator,
} from '../../detection'
import { parseJsonDesignTokenDocument } from './json-document'
import {
  createDesignTokenCycleKey,
  createDesignTokenSource,
  findDesignToken,
  getDesignTokenCurlyReferencePath,
  getDesignTokenPointerPath,
  MAX_DESIGN_TOKEN_REFERENCE_DEPTH,
  parseDesignTokenPointer,
  resolveDesignTokenAlias,
  resolveDesignTokenPointerValue,
  toDesignTokenMatch,
} from './resolver'
import type { DesignTokenSource, ResolvedDesignToken } from './resolver'
import type { DesignTokenEntry, ParsedDesignTokenDocument } from './types'
import { parseYamlDesignTokenDocument } from './yaml-document'

interface CachedDocument {
  readonly source: DesignTokenSource
  readonly signature: string
}

interface ReferenceTarget {
  readonly filePath: string
  readonly pointer: readonly string[]
}

interface DesignTokenResolutionOptions {
  readonly locateReference?: ReferenceLocator

  readonly signal?: CancellationSignal
  readonly workspaceReadBudget?: WorkspaceReadBudget
}

export interface ResolveDesignTokenColorsOptions extends DesignTokenResolutionOptions {
  readonly filePath: string
}

const MAX_EXTERNAL_FILE_SIZE = 512 * 1024
const MAX_EXTERNAL_FILES_PER_REQUEST = 64
const MAX_DOCUMENT_CACHE_SIZE = 256
const SUPPORTED_EXTENSIONS = new Set([
  '.json',
  '.jsonc',
  '.tokens',
  '.yaml',
  '.yml',
])
const documentCache = new Map<string, CachedDocument>()

/**
 * Resolve local and trusted relative external references for one document.
 */
export async function resolveDesignTokenColors(
  document: ParsedDesignTokenDocument,
  options: ResolveDesignTokenColorsOptions,
): Promise<ColorMatch[]> {
  const source = createDesignTokenSource(document, options.filePath)
  const requestBudget = createWorkspaceReadBudget(
    MAX_EXTERNAL_FILES_PER_REQUEST,
  )
  const workspaceReadBudget: WorkspaceReadBudget = {
    tryClaim(filePath) {
      return (
        requestBudget.tryClaim(filePath) &&
        (options.workspaceReadBudget?.tryClaim(filePath) ?? true)
      )
    },
  }
  if (options.signal?.isCancellationRequested) {
    return []
  }
  const resolution = { ...options, workspaceReadBudget }
  const matches: ColorMatch[] = []
  for (const token of document.tokens) {
    const resolved = await resolveExternalDesignToken(
      token,
      source,
      new Set(),
      0,
      resolution,
    )
    if (options.signal?.isCancellationRequested) {
      return []
    }
    const match = toDesignTokenMatch(token, resolved)
    if (match) {
      matches.push(match)
    }
  }
  return matches
}

/**
 * Resolve a token through local and relative external references.
 */
export async function resolveExternalDesignToken(
  token: DesignTokenEntry,
  source: DesignTokenSource,
  resolving: ReadonlySet<string>,
  depth: number,
  options: DesignTokenResolutionOptions = {},
): Promise<ResolvedDesignToken | null> {
  const { locateReference, signal, workspaceReadBudget } = options
  if (signal?.isCancellationRequested) {
    return null
  }
  const tokenKey = createDesignTokenCycleKey(source.filePath, token.path)
  if (depth > MAX_DESIGN_TOKEN_REFERENCE_DEPTH || resolving.has(tokenKey)) {
    return null
  }

  const nextResolving = new Set(resolving)
  nextResolving.add(tokenKey)

  if (token.reference) {
    const target = getReferenceTarget(source, token.reference)
    if (!target) {
      return null
    }
    const targetSource =
      target.filePath === source.filePath
        ? source
        : await loadDesignTokenDocument(
            target.filePath,
            workspaceReadBudget,
            signal,
          )
    if (signal?.isCancellationRequested) {
      return null
    }
    if (!targetSource) {
      return null
    }

    return resolveDesignTokenAlias(
      token,
      source,
      await resolveExternalPointer(
        targetSource,
        target.pointer,
        nextResolving,
        depth + 1,
        options,
      ),
      locateReference,
    )
  }

  const curlyPath = getDesignTokenCurlyReferencePath(token.value)
  if (curlyPath) {
    const target = findDesignToken(source, curlyPath)
    return target.status === 'found'
      ? resolveDesignTokenAlias(
          token,
          source,
          await resolveExternalDesignToken(
            target.token,
            source,
            nextResolving,
            depth + 1,
            options,
          ),
          locateReference,
        )
      : null
  }

  return {
    kind: 'token',
    source,
    token,
    type: token.type,
    value: token.value,
  }
}

/**
 * Parse and locate a local or relative external reference.
 */
function getReferenceTarget(
  source: DesignTokenSource,
  reference: string,
): ReferenceTarget | null {
  const hashIndex = reference.indexOf('#')
  if (hashIndex === -1) {
    return null
  }

  const fileReference = reference.slice(0, hashIndex)
  const pointer = parseDesignTokenPointer(reference.slice(hashIndex))
  if (!pointer) {
    return null
  }
  if (!fileReference) {
    return { filePath: source.filePath, pointer }
  }
  if (isAbsoluteWorkspacePath(fileReference)) {
    return null
  }

  return {
    filePath: resolveWorkspacePath(source.filePath, fileReference),
    pointer,
  }
}

/**
 * Load and cache one bounded supported external token document.
 */
export async function loadDesignTokenDocument(
  filePath: string,
  workspaceReadBudget?: WorkspaceReadBudget,
  signal?: CancellationSignal,
): Promise<DesignTokenSource | null> {
  if (signal?.isCancellationRequested) {
    return null
  }
  const extension = extnameWorkspacePath(filePath).toLowerCase()
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    return null
  }
  if (workspaceReadBudget && !workspaceReadBudget.tryClaim(filePath)) {
    return null
  }

  try {
    const stat = await statWorkspaceFile(filePath)
    if (signal?.isCancellationRequested) {
      return null
    }
    if (stat.size > MAX_EXTERNAL_FILE_SIZE) {
      return null
    }

    const signature = JSON.stringify([
      stat.documentSession,
      stat.documentVersion,
      stat.mtimeMs,
      stat.size,
    ])
    const cacheKey = getWorkspacePathIdentity(filePath)
    const cached = documentCache.get(cacheKey)
    if (cached?.signature === signature) {
      return cached.source
    }

    if (signal?.isCancellationRequested) {
      return null
    }
    const text = await readWorkspaceFile(filePath)
    if (signal?.isCancellationRequested) {
      return null
    }
    const document = parseDesignTokenDocument(text, extension)
    if (!document) {
      return null
    }

    const source = {
      ...createDesignTokenSource(document, filePath),
      sourceText: text,
    }
    cacheDesignTokenDocument(cacheKey, { source, signature })
    return source
  } catch {
    return null
  }
}

/**
 * Choose the YAML or JSON token parser from the file extension.
 */
function parseDesignTokenDocument(text: string, extension: string) {
  return extension === '.yaml' || extension === '.yml'
    ? parseYamlDesignTokenDocument(text)
    : parseJsonDesignTokenDocument(text)
}

/**
 * Cache a token document and evict the oldest entry when the limit is exceeded.
 */
function cacheDesignTokenDocument(
  cacheKey: string,
  cached: CachedDocument,
): void {
  documentCache.set(cacheKey, cached)
  if (documentCache.size <= MAX_DOCUMENT_CACHE_SIZE) {
    return
  }
  const oldestKey = documentCache.keys().next().value
  if (oldestKey !== undefined) {
    documentCache.delete(oldestKey)
  }
}

/**
 * Resolve an external pointer to a token or fall back to a raw document value.
 */
async function resolveExternalPointer(
  source: DesignTokenSource,
  pointer: readonly string[],
  resolving: ReadonlySet<string>,
  depth: number,
  options: DesignTokenResolutionOptions,
): Promise<ResolvedDesignToken | null> {
  if (options.signal?.isCancellationRequested) {
    return null
  }
  const tokenPath = getDesignTokenPointerPath(pointer)
  if (tokenPath) {
    const target = findDesignToken(source, tokenPath)
    if (target.status === 'ambiguous') {
      return null
    }
    if (target.status === 'found') {
      return await resolveExternalDesignToken(
        target.token,
        source,
        resolving,
        depth,
        options,
      )
    }
  }

  const value = resolveDesignTokenPointerValue(source.document.root, pointer)
  return value.found ? { kind: 'value', value: value.value } : null
}
