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

export interface ResolveDesignTokenDefinitionOptions {
  readonly filePath?: string
  readonly resolveDesignTokensAcrossFiles?: boolean
  readonly signal?: CancellationSignal
  readonly workspaceIsTrusted?: boolean
}

/**
 * Resolve the alias expression at an offset to its final color token.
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
  if (!options.filePath) {
    return null
  }

  const source = createDesignTokenSource(document, options.filePath)
  if (options.resolveDesignTokensAcrossFiles && options.workspaceIsTrusted) {
    return resolveExternalDesignToken(token, source, new Set(), 0, {
      workspaceReadBudget: createWorkspaceReadBudget(64),
      signal: options.signal,
    }).then(resolved => toDefinitionTarget(token, resolved))
  }

  return toDefinitionTarget(
    token,
    resolveLocalDesignToken(token, source, new Set(), 0),
  )
}

/**
 * Check whether a token contains a pointer or curly-brace alias.
 */
function isDesignTokenAlias(token: DesignTokenEntry): boolean {
  return Boolean(
    token.reference || getDesignTokenCurlyReferencePath(token.value),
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
    !resolveDtcgColor(resolved.value) ||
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
