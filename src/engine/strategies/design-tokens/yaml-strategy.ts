import { isNonEmptyString } from '../../../shared/guards'
import type { ColorMatch, StrategyContext } from '../../detection'
import { resolveDesignTokenColors } from './external-loader'
import { resolveLocalDesignTokenColors } from './resolver'
import { parseYamlDesignTokenDocument } from './yaml-document'

/**
 * Detect structured DTCG color tokens in YAML documents.
 *
 * YAML intentionally uses only semantic design-token detection. General
 * literal strategies are not applied, so arbitrary YAML strings are ignored.
 *
 * @param text - YAML source text
 * @param context - Optional strategy context
 * @returns Color matches for valid design tokens
 */
export function findYamlDesignTokens(
  text: string,
  context?: StrategyContext & {
    readonly resolveDesignTokensAcrossFiles?: false
  },
): ColorMatch[]

/**
 * Detect YAML token colors with optional trusted external reference resolution.
 *
 * @param text - YAML source with potential external aliases.
 * @param context - Cross-file settings, document path, and workspace trust.
 * @returns Local results or a promise when trusted external lookup is used.
 */
export function findYamlDesignTokens(
  text: string,
  context: StrategyContext & { readonly resolveDesignTokensAcrossFiles: true },
): ColorMatch[] | Promise<ColorMatch[]>

/**
 * Detect YAML token colors according to the document's resolution context.
 *
 * @param text - YAML document to scan.
 * @param context - Detection policy and optional dependency settings.
 * @returns Matches for enabled token forms, or an empty list when detection is
 *   off.
 */
export function findYamlDesignTokens(
  text: string,
  context?: StrategyContext,
): ColorMatch[] | Promise<ColorMatch[]>

/**
 * Resolve YAML token colors locally or through trusted external references.
 *
 * @param text - Original document text used for source ranges.
 * @param context - Matching mode, reference tracing, and external read
 *   permissions.
 * @returns Read-only structured color matches, or an empty list for invalid
 *   YAML.
 */
export function findYamlDesignTokens(
  text: string,
  context?: StrategyContext,
): ColorMatch[] | Promise<ColorMatch[]> {
  if (context?.designTokenJsonMode === 'off') {
    return []
  }

  const document = parseYamlDesignTokenDocument(text)

  if (!document) {
    return []
  }

  if (
    context?.resolveDesignTokensAcrossFiles === true &&
    context.workspaceIsTrusted === true &&
    isNonEmptyString(context.filePath)
  ) {
    return resolveDesignTokenColors(document, {
      filePath: context.filePath,
      locateReference: context.locateReference,
      signal: context.signal,
      workspaceReadBudget: context.workspaceReadBudget,
    })
  }

  return resolveLocalDesignTokenColors(document, context?.locateReference)
}
