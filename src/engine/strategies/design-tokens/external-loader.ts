import { isNonEmptyString, isCancelled } from '../../../shared/guards'
import { visitInOrder } from '../../../shared/sequential'
import {
  extnameWorkspacePath,
  getWorkspacePathIdentity,
  isAbsoluteWorkspacePath,
  readWorkspaceFile,
  resolveWorkspacePath,
  statWorkspaceFile,
} from '../../../shared/workspace/file-system'
import { exceedsReadBudget } from '../../../shared/workspace/read-budget'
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

/**
 * Parsed external token document and the metadata used to validate it.
 */
interface CachedDocument {
  /**
   * Indexed tokens and original text from one successful read.
   */
  readonly source: DesignTokenSource

  /**
   * Serialized editor session, version, file timestamp, and byte size.
   */
  readonly signature: string
}

/**
 * Document and JSON Pointer identified by a token reference.
 */
interface ReferenceTarget {
  /**
   * Resolved path or URI, including the current file for local pointers.
   */
  readonly filePath: string

  /**
   * Decoded path segments from the reference fragment.
   */
  readonly pointer: readonly string[]
}

/**
 * Optional tracing, cancellation, and read limits shared by alias lookups.
 */
interface DesignTokenResolutionOptions {
  /**
   * Collect source positions only during hover detection.
   */
  readonly locateReference?: ReferenceLocator

  /**
   * Stop traversing aliases when the caller cancels detection.
   */
  readonly signal?: CancellationSignal

  /**
   * Shared dependency limit across all aliases in this document.
   */
  readonly workspaceReadBudget?: WorkspaceReadBudget
}

/**
 * Inputs for resolving colors in a document with external token references.
 */
export interface ResolveDesignTokenColorsOptions extends DesignTokenResolutionOptions {
  /**
   * Path or URI of the referring document, used to resolve relative paths.
   */
  readonly filePath: string
}

/**
 * Maximum size in bytes of a referenced token document.
 */
const MAX_EXTERNAL_FILE_SIZE = 512 * 1024

/**
 * Default allowance for distinct external documents per resolution request.
 */
const MAX_EXTERNAL_FILES_PER_REQUEST = 64

/**
 * Maximum number of parsed external documents retained between requests.
 */
const MAX_DOCUMENT_CACHE_SIZE = 256

/**
 * File extensions eligible for external JSON, JSONC, or YAML token parsing.
 */
const SUPPORTED_EXTENSIONS = new Set([
  '.json',
  '.jsonc',
  '.tokens',
  '.yaml',
  '.yml',
])

/**
 * Parsed token snapshots keyed by canonical workspace path identity.
 */
const documentCache = new Map<string, CachedDocument>()

/**
 * Resolve local and trusted relative external references for one document.
 *
 * @param document - Parsed entries in the requesting document.
 * @param options - Source identity, optional reference tracing, and shared read
 *   limits.
 * @returns Read-only matches at token expressions, or an empty list on
 *   cancellation.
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

  if (isCancelled(options.signal)) {
    return []
  }

  const resolution = { ...options, workspaceReadBudget }
  const matches: ColorMatch[] = []

  const tokenResult = await visitInOrder(document.tokens, async token => {
    const resolved = await resolveExternalDesignToken(token, source, {
      resolving: new Set(),
      depth: 0,
      options: resolution,
    })

    if (isCancelled(options.signal)) {
      return []
    }

    const match = toDesignTokenMatch(token, resolved)

    if (match) {
      matches.push(match)
    }

    return undefined
  })

  if (tokenResult !== undefined) {
    return tokenResult
  }

  return matches
}

/**
 * Resolve a token through local and relative external references.
 *
 * @param token - Entry whose alias or literal value should be resolved.
 * @param source - Document used as the base for relative references.
 * @param resolving - File and token identities already on this branch.
 * @param depth - Number of references followed from the initial token.
 * @param options - Tracing, cancellation, and read budget for the entire chain.
 * @returns The target token or raw value, or null if the chain cannot be
 *   resolved.
 */
export async function resolveExternalDesignToken(
  token: DesignTokenEntry,
  source: DesignTokenSource,
  {
    resolving,
    depth,
    options = {},
  }: {
    resolving: ReadonlySet<string>
    depth: number
    options?: DesignTokenResolutionOptions
  },
): Promise<ResolvedDesignToken | null> {
  const { locateReference, signal } = options

  if (isCancelled(signal)) {
    return null
  }

  const tokenKey = createDesignTokenCycleKey(source.filePath, token.path)

  if (exceedsReferenceLimit(depth, resolving, tokenKey)) {
    return null
  }

  const nextResolving = new Set(resolving)

  nextResolving.add(tokenKey)

  if (isNonEmptyString(token.reference)) {
    return resolvePointerAlias(token, source, token.reference, {
      resolving: nextResolving,
      depth: depth + 1,
      options,
    })
  }

  const curlyPath = getDesignTokenCurlyReferencePath(token.value)

  if (curlyPath) {
    const target = findDesignToken(source, curlyPath)

    return target.status === 'found'
      ? resolveDesignTokenAlias(
          token,
          source,
          await resolveExternalDesignToken(target.token, source, {
            resolving: nextResolving,
            depth: depth + 1,
            options,
          }),
          locateReference,
        )
      : null
  }

  return resolvedToken(source, token)
}

async function loadTargetSource(
  target: ReferenceTarget,
  source: DesignTokenSource,
  workspaceReadBudget: WorkspaceReadBudget | undefined,
  signal: CancellationSignal | undefined,
) {
  return target.filePath === source.filePath
    ? source
    : await loadDesignTokenDocument(
        target.filePath,
        workspaceReadBudget,
        signal,
      )
}

async function resolvePointerAlias(
  token: DesignTokenEntry,
  source: DesignTokenSource,
  reference: string,
  state: {
    resolving: ReadonlySet<string>
    depth: number
    options: DesignTokenResolutionOptions
  },
) {
  const { locateReference, signal, workspaceReadBudget } = state.options
  const target = getReferenceTarget(source, reference)

  if (!target) {
    return null
  }

  const targetSource = await loadTargetSource(
    target,
    source,
    workspaceReadBudget,
    signal,
  )

  if (isCancelled(signal)) {
    return null
  }

  if (!targetSource) {
    return null
  }

  return resolveDesignTokenAlias(
    token,
    source,
    await resolveExternalPointer(targetSource, target.pointer, state),
    locateReference,
  )
}

function exceedsReferenceLimit(
  depth: number,
  resolving: ReadonlySet<string>,
  tokenKey: string,
) {
  return depth > MAX_DESIGN_TOKEN_REFERENCE_DEPTH || resolving.has(tokenKey)
}

function resolvedToken(
  source: DesignTokenSource,
  token: DesignTokenEntry,
): ResolvedDesignToken | null {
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
    return {
      filePath: source.filePath,
      pointer,
    }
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
 *
 * @param filePath - Path or URI of the referenced document.
 * @param workspaceReadBudget - Shared allowance for distinct dependency paths.
 * @param signal - Cancellation state of the current lookup.
 * @returns Indexed source text and tokens, or null if unavailable, skipped, or
 *   cancelled.
 */
export async function loadDesignTokenDocument(
  filePath: string,
  workspaceReadBudget?: WorkspaceReadBudget,
  signal?: CancellationSignal,
): Promise<DesignTokenSource | null> {
  if (isCancelled(signal)) {
    return null
  }

  const extension = extnameWorkspacePath(filePath).toLowerCase()

  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    return null
  }

  if (exceedsReadBudget(workspaceReadBudget, filePath)) {
    return null
  }

  try {
    const stat = await statWorkspaceFile(filePath)

    if (isCancelled(signal)) {
      return null
    }

    if (stat.size > MAX_EXTERNAL_FILE_SIZE) {
      return null
    }

    const signature = documentSignature(stat)
    const cacheKey = getWorkspacePathIdentity(filePath)
    const cached = documentCache.get(cacheKey)

    if (cached?.signature === signature) {
      return cached.source
    }

    const text = await readWorkspaceFile(filePath)

    if (isCancelled(signal)) {
      return null
    }

    const source = cacheParsedSource(text, extension, filePath, {
      cacheKey,
      signature,
    })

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
function cacheDesignTokenDocument(cacheKey: string, cached: CachedDocument) {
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
  {
    resolving,
    depth,
    options,
  }: {
    resolving: ReadonlySet<string>
    depth: number
    options: DesignTokenResolutionOptions
  },
): Promise<ResolvedDesignToken | null> {
  if (isCancelled(options.signal)) {
    return null
  }

  const tokenPath = getDesignTokenPointerPath(pointer)

  if (tokenPath) {
    const target = findDesignToken(source, tokenPath)

    if (target.status === 'ambiguous') {
      return null
    }

    if (target.status === 'found') {
      return await resolveExternalDesignToken(target.token, source, {
        resolving,
        depth,
        options,
      })
    }
  }

  const value = resolveDesignTokenPointerValue(source.document.root, pointer)

  return value.found ? { kind: 'value', value: value.value } : null
}

function cacheParsedSource(
  text: string,
  extension: string,
  filePath: string,
  { cacheKey, signature }: { cacheKey: string; signature: string },
) {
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
}

function documentSignature(
  stat: Awaited<ReturnType<typeof statWorkspaceFile>>,
) {
  return JSON.stringify([
    stat.documentSession,
    stat.documentVersion,
    stat.mtimeMs,
    stat.size,
  ])
}
