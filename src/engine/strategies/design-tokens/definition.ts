import { isNonEmptyString } from '../../../shared/guards'
import { createWorkspaceReadBudget } from '../../../shared/workspace/read-budget'
import type { ColorDefinitionTarget } from '../../definition/types'
import type { CancellationSignal } from '../../detection'
import { resolveDtcgColor } from './color'
import { resolveExternalDesignToken } from './external-loader'
import {
  createDesignTokenSource,
  getDesignTokenCurlyReferencePath,
  resolveLocalDesignToken,
} from './resolver'
import type { ResolvedDesignToken } from './resolver'
import type { DesignTokenEntry, ParsedDesignTokenDocument } from './types'

/**
 * Source identity and permissions for following a design token alias.
 */
export interface ResolveDesignTokenDefinitionOptions {
  /**
   * Path or URI required to construct a definition link and resolve relative
   * references.
   */
  readonly filePath?: string

  /**
   * Allow relative references when the workspace is trusted.
   * @default false
   */
  readonly resolveDesignTokensAcrossFiles?: boolean

  /**
   * Cancellation state passed to external alias traversal.
   */
  readonly signal?: CancellationSignal

  /**
   * Whether workspace trust permits external token reads.
   * @default false
   */
  readonly workspaceIsTrusted?: boolean
}

/**
 * Resolve the alias expression at an offset to its final color token.
 *
 * @param document - Parsed tokens and their source ranges.
 * @param offset - UTF-16 offset within the alias expression.
 * @param options - Source path and access settings for external references.
 * @returns A local target or null, or a promise when external lookup is
 *   enabled.
 */
export function resolveDesignTokenDefinition(
  document: ParsedDesignTokenDocument,
  offset: number,
  options: ResolveDesignTokenDefinitionOptions = {},
): ColorDefinitionTarget | Promise<ColorDefinitionTarget | null> | null {
  const token = document.tokens.find(
    candidate =>
      candidate.range.start <= offset && offset < candidate.range.end,
  )

  if (!token || !isDesignTokenAlias(token)) {
    return null
  }

  if (!isNonEmptyString(options.filePath)) {
    return null
  }

  const source = createDesignTokenSource(document, options.filePath)

  if (
    options.resolveDesignTokensAcrossFiles === true &&
    options.workspaceIsTrusted === true
  ) {
    return resolveExternalDesignToken(token, source, {
      resolving: new Set(),
      depth: 0,
      options: {
        workspaceReadBudget: createWorkspaceReadBudget(64),
        signal: options.signal,
      },
    }).then(resolved => toDefinitionTarget(token, resolved))
  }

  return toDefinitionTarget(
    token,
    resolveLocalDesignToken(token, source, { resolving: new Set(), depth: 0 }),
  )
}

/**
 * Check whether a token contains a pointer or curly-brace alias.
 */
function isDesignTokenAlias(token: DesignTokenEntry): boolean {
  return Boolean(
    isNonEmptyString(token.reference) ||
    getDesignTokenCurlyReferencePath(token.value),
  )
}

/**
 * Build a navigation target only for a resolved color token with a range.
 */
function toDefinitionTarget(
  origin: DesignTokenEntry,
  resolved: ResolvedDesignToken | null,
): ColorDefinitionTarget | null {
  if (
    resolved?.type !== 'color' ||
    !(
      resolveDtcgColor(resolved.value) != null &&
      resolveDtcgColor(resolved.value) !== ''
    ) ||
    resolved.kind !== 'token' ||
    !resolved.token.definitionRange
  ) {
    return null
  }

  return {
    originRange: origin.range,
    targetFilePath: resolved.source.filePath,
    targetRange: resolved.token.definitionRange,
    targetSelectionRange: resolved.token.definitionRange,
    ...(resolved.source.sourceText === undefined
      ? {}
      : { targetText: resolved.source.sourceText }),
  }
}
