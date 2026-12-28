import { isNonEmptyString } from '../../../shared/guards'
import type {
  ColorMatch,
  ColorReference,
  ReferenceLocator,
} from '../../detection'
import { resolveDtcgColor } from './color'
import type { DesignTokenEntry, ParsedDesignTokenDocument } from './types'

/**
 * Parsed token document and path index used during alias traversal.
 */
export interface DesignTokenSource {
  /**
   * Source-independent representation of the token tree and its entries.
   */
  readonly document: ParsedDesignTokenDocument

  /**
   * Document identifier used for cycle detection and relative references.
   */
  readonly filePath: string

  /**
   * Original snapshot when source coordinates or navigation need validation.
   */
  readonly sourceText?: string

  /**
   * Tokens by semantic path, with null marking a duplicate path.
   */
  readonly tokenIndex: ReadonlyMap<string, DesignTokenEntry | null>
}

/**
 * Resolved alias result retaining the defining token when the target has one.
 */
export type ResolvedDesignToken = {
  readonly type?: string
  readonly value: unknown
  readonly references?: readonly ColorReference[]
} & (
  | {
      readonly kind: 'token'
      readonly source: DesignTokenSource
      readonly token: DesignTokenEntry
    }
  | { readonly kind: 'value' }
)

/**
 * Path lookup that distinguishes a missing token from duplicate definitions.
 */
export type DesignTokenLookup =
  | { readonly status: 'found'; readonly token: DesignTokenEntry }
  | { readonly status: 'ambiguous' }
  | { readonly status: 'missing' }

/**
 * Whole-value brace alias with the enclosed token path as a named capture.
 */
const CURLY_REFERENCE_REGEX = /^\{(?<path>[^{}]+)\}$/u

/**
 * Maximum reference depth shared by local and cross-file alias traversal.
 */
export const MAX_DESIGN_TOKEN_REFERENCE_DEPTH = 32

/**
 * Create an indexed token source shared by color and definition resolution.
 *
 * @param document - Parsed tree and entries from one source snapshot.
 * @param filePath - Path or URI, empty for an anonymous local source.
 * @returns A path index that records duplicate definitions as ambiguous.
 */
export function createDesignTokenSource(
  document: ParsedDesignTokenDocument,
  filePath = '',
): DesignTokenSource {
  const tokenIndex = new Map<string, DesignTokenEntry | null>()

  for (const token of document.tokens) {
    const key = createPathKey(token.path)

    tokenIndex.set(key, tokenIndex.has(key) ? null : token)
  }

  return {
    document,
    filePath,
    tokenIndex,
  }
}

/**
 * Resolve all locally addressable color tokens in a parsed document.
 *
 * @param document - Parsed document containing the tokens and all local
 *   targets.
 * @param locateReference - Optional callback for collecting hover coordinates.
 * @returns Read-only matches for successfully resolved color tokens.
 */
export function resolveLocalDesignTokenColors(
  document: ParsedDesignTokenDocument,
  locateReference?: ReferenceLocator,
): ColorMatch[] {
  const source = createDesignTokenSource(document)
  const matches: ColorMatch[] = []

  for (const token of document.tokens) {
    const resolved = resolveLocalDesignToken(token, source, {
      resolving: new Set(),
      depth: 0,
      locateReference,
    })
    const match = toDesignTokenMatch(token, resolved)

    if (match) {
      matches.push(match)
    }
  }

  return matches
}

/**
 * Only expose references for successfully resolved, read-only color tokens.
 *
 * @param token - Original entry supplying the range to highlight.
 * @param resolved - Result of following the entry's references.
 * @returns A match at the original expression, or null for an invalid or
 *   non-color target.
 */
export function toDesignTokenMatch(
  token: DesignTokenEntry,
  resolved: ResolvedDesignToken | null,
): ColorMatch | null {
  if (resolved?.type !== 'color') {
    return null
  }

  const color = resolveDtcgColor(resolved.value)

  return isNonEmptyString(color)
    ? {
        ...token.range,
        color,
        editMode: 'read-only',
        ...(resolved.references && { references: resolved.references }),
      }
    : null
}

/**
 * Resolve one token through references that remain in the current source.
 *
 * @param token - Starting token or current alias target.
 * @param source - Indexed document containing the entire reference chain.
 * @param resolving - Token identities already visited on the current branch.
 * @param depth - Number of references followed so far, starting at zero.
 * @param locateReference - Optional callback for collecting hover coordinates.
 * @returns The resolved value, or null for a cycle, invalid alias, or depth
 *   overflow.
 */
export function resolveLocalDesignToken(
  token: DesignTokenEntry,
  source: DesignTokenSource,
  {
    resolving,
    depth,
    locateReference,
  }: {
    resolving: ReadonlySet<string>
    depth: number
    locateReference?: ReferenceLocator
  },
): ResolvedDesignToken | null {
  const tokenKey = createDesignTokenCycleKey(source.filePath, token.path)

  if (depth > MAX_DESIGN_TOKEN_REFERENCE_DEPTH || resolving.has(tokenKey)) {
    return null
  }

  const nextResolving = new Set(resolving)

  nextResolving.add(tokenKey)

  if (isNonEmptyString(token.reference)) {
    const pointer = parseDesignTokenPointer(token.reference)

    if (!pointer) {
      return null
    }

    return resolveDesignTokenAlias(
      token,
      source,
      resolveLocalDesignTokenPointer(source, pointer, {
        resolving: nextResolving,
        depth: depth + 1,
        locateReference,
      }),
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
          resolveLocalDesignToken(target.token, source, {
            resolving: nextResolving,
            depth: depth + 1,
            locateReference,
          }),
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
 * Resolve one local pointer to either a token or a plain document value.
 *
 * @param source - Indexed document containing the pointer target.
 * @param pointer - Decoded JSON Pointer segments.
 * @param resolving - Token identities already visited on this branch.
 * @param depth - Reference depth including this pointer.
 * @param locateReference - Optional callback for collecting hover coordinates.
 * @returns The addressed token or raw value, or null for an unresolved target.
 */
export function resolveLocalDesignTokenPointer(
  source: DesignTokenSource,
  pointer: readonly string[],
  {
    resolving,
    depth,
    locateReference,
  }: {
    resolving: ReadonlySet<string>
    depth: number
    locateReference?: ReferenceLocator
  },
): ResolvedDesignToken | null {
  const tokenPath = getDesignTokenPointerPath(pointer)

  if (tokenPath) {
    const target = findDesignToken(source, tokenPath)

    if (target.status === 'ambiguous') {
      return null
    }

    if (target.status === 'found') {
      return resolveLocalDesignToken(target.token, source, {
        resolving,
        depth,
        locateReference,
      })
    }
  }

  const value = resolveDesignTokenPointerValue(source.document.root, pointer)

  return value.found ? { kind: 'value', value: value.value } : null
}

/**
 * Find a token using the source's shared semantic path index.
 *
 * @param source - Indexed token document.
 * @param path - Semantic path segments with group roots already normalized.
 * @returns The unique entry or a status identifying a missing or ambiguous
 *   path.
 */
export function findDesignToken(
  source: DesignTokenSource,
  path: readonly string[],
): DesignTokenLookup {
  const key = createPathKey(path)

  if (!source.tokenIndex.has(key)) {
    return {
      status: 'missing',
    }
  }

  const token = source.tokenIndex.get(key)

  return token ? { status: 'found', token } : { status: 'ambiguous' }
}

/**
 * Parse an exact complete-token curly reference.
 *
 * @param value - Token value before alias resolution.
 * @returns Dot-separated path segments, or null unless the entire value is a
 *   brace alias.
 */
export function getDesignTokenCurlyReferencePath(
  value: unknown,
): string[] | null {
  if (typeof value !== 'string') {
    return null
  }

  const path = value.match(CURLY_REFERENCE_REGEX)?.groups?.path

  return isNonEmptyString(path) ? path.split('.') : null
}

/**
 * Parse an RFC 6901 pointer encoded as a URI fragment.
 *
 * @param reference - Fragment including its leading hash sign.
 * @returns Decoded segments, an empty array for the root, or null for invalid
 *   escapes or syntax.
 */
export function parseDesignTokenPointer(reference: string): string[] | null {
  if (!reference.startsWith('#')) {
    return null
  }

  try {
    const pointer = decodeURIComponent(reference.slice(1))

    if (!pointer) {
      return []
    }

    if (!pointer.startsWith('/') || /~(?![01])/u.test(pointer)) {
      return null
    }

    return pointer
      .slice(1)
      .split('/')
      .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
  } catch {
    return null
  }
}

/**
 * Return the semantic token path addressed by a `$value` or `$ref` pointer.
 *
 * @param pointer - Decoded segments from the document root.
 * @returns Path without the terminal field and optional $root, or null for a
 *   raw value pointer.
 */
export function getDesignTokenPointerPath(
  pointer: readonly string[],
): readonly string[] | null {
  if (pointer.at(-1) !== '$value' && pointer.at(-1) !== '$ref') {
    return null
  }

  const path = pointer.slice(0, -1)

  return path.at(-1) === '$root' ? path.slice(0, -1) : path
}

/**
 * Navigate a plain document value with decoded pointer segments.
 *
 * @param root - Parsed JSON or YAML document tree.
 * @param segments - Decoded property names or canonical array indices.
 * @returns The addressed value with a separate flag distinguishing missing
 *   paths from null values.
 */
export function resolveDesignTokenPointerValue(
  root: unknown,
  segments: readonly string[],
): { readonly found: boolean; readonly value?: unknown } {
  let current = root

  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (
        !/^(?:0|[1-9]\d*)$/u.test(segment) ||
        Number(segment) >= current.length
      ) {
        return {
          found: false,
        }
      }

      current = current[Number(segment)]
      continue
    }

    if (!isRecord(current) || !Object.hasOwn(current, segment)) {
      return {
        found: false,
      }
    }

    current = current[segment]
  }

  return {
    found: true,
    value: current,
  }
}

/**
 * Apply the alias type and retain its path to the same target used for color
 * resolution. A pointer to a raw value has no token definition to link to.
 *
 * @param token - Alias whose declared type must agree with its target.
 * @param source - Document containing the alias expression.
 * @param resolved - Target reached before applying the alias type.
 * @param locate - Optional callback for recording the alias and target
 *   locations.
 * @returns A result with the effective type, or null for a missing target or
 *   incompatible types.
 */
export function resolveDesignTokenAlias(
  token: DesignTokenEntry,
  source: DesignTokenSource,
  resolved: ResolvedDesignToken | null,
  locate?: ReferenceLocator,
): ResolvedDesignToken | null {
  if (!resolved || isIncompatibleAlias(resolved, token)) {
    return null
  }

  const type = token.type ?? resolved.type

  if (!locate || (isNonEmptyString(type) && type !== 'color')) {
    return {
      ...resolved,
      type,
    }
  }

  const children = resolved.references ?? [
    resolved.kind === 'token'
      ? createTokenReference(resolved.token, resolved.source, locate)
      : { name: token.reference ?? '#' },
  ]

  return {
    ...resolved,
    type,
    references: [{ ...createTokenReference(token, source, locate), children }],
  }
}

function isIncompatibleAlias(
  resolved: ResolvedDesignToken,
  token: DesignTokenEntry,
) {
  return (
    isNonEmptyString(token.type) &&
    isNonEmptyString(resolved.type) &&
    token.type !== resolved.type
  )
}

/**
 * Use semantic paths for group roots and decoded JSON Pointer segments.
 */
function createTokenReference(
  token: DesignTokenEntry,
  source: DesignTokenSource,
  locate: ReferenceLocator,
): ColorReference {
  return {
    name: token.path.join('.') || '$root',
    location:
      token.definitionRange &&
      locate(
        token.definitionRange.start,
        source.filePath || undefined,
        source.sourceText,
      ),
  }
}

/**
 * Create a cycle key that remains unique across source files.
 *
 * @param filePath - Identity of the containing document.
 * @param path - Semantic token path, preserving individual segment boundaries.
 * @returns A key for detecting repeated visits on the current resolution
 *   branch.
 */
export function createDesignTokenCycleKey(
  filePath: string,
  path: readonly string[],
): string {
  return `${filePath}\0${createPathKey(path)}`
}

/**
 * Serialize token path segments into an unambiguous lookup key.
 */
function createPathKey(path: readonly string[]): string {
  return JSON.stringify(path)
}

/**
 * Check whether a value is a non-null object other than an array.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
