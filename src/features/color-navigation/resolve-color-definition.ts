import type { ColorDefinitionTarget } from '../../engine/definition/types'
import type { StrategyContext } from '../../engine/detection'
import { resolveAndroidColorDefinition } from '../../engine/strategies/android-resources/definition'
import { resolveCssVarDefinition } from '../../engine/strategies/css-vars'
import { collectCssVarDeclarations } from '../../engine/strategies/css-vars/parser'
import { loadCssVarSourceDeclarations } from '../../engine/strategies/css-vars/sources'
import { resolveDesignTokenDefinition } from '../../engine/strategies/design-tokens/definition'
import { parseJsonDesignTokenDocument } from '../../engine/strategies/design-tokens/json-document'
import { parseYamlDesignTokenDocument } from '../../engine/strategies/design-tokens/yaml-document'
import { resolveLessVarDefinition } from '../../engine/strategies/less-vars'
import { resolveScssVarDefinition } from '../../engine/strategies/scss-vars'
import { resolveStylusVarDefinition } from '../../engine/strategies/stylus-vars'
import { resolveTailwindColorDefinition } from '../../engine/strategies/tailwind-theme/definition'
import { isNonEmptyString } from '../../shared/guards'
import { logger } from '../../shared/logger'
import { createWorkspaceReadBudget } from '../../shared/workspace/read-budget'

/**
 * Selectors eligible for external CSS definitions when no list is supplied.
 */
const DEFAULT_TRUSTED_CSS_VAR_SELECTORS = [':root', 'html', 'body', ':host']

/**
 * Maximum distinct dependency paths claimed for one CSS definition lookup.
 */
const MAX_CSS_DEFINITION_SOURCE_READS = 64

/**
 * Resolve a color-variable reference using the current language strategy.
 *
 * @param text - Current document snapshot used to locate the reference.
 * @param offset - UTF-16 offset of the navigation request.
 * @param context - Language, path, and permissions for resolving dependencies.
 * @returns Source ranges for a resolved definition, or null if none is
 *   available.
 */
export async function resolveColorDefinition(
  text: string,
  offset: number,
  context: StrategyContext,
): Promise<ColorDefinitionTarget | null> {
  try {
    if (context.languageId === 'xml') {
      const androidTarget = await resolveAndroidColorDefinition(
        text,
        offset,
        context,
      )

      if (androidTarget) {
        return androidTarget
      }
    }

    if (!isStructuredTokenLanguage(context.languageId, context.filePath)) {
      const tailwindTarget = await resolveTailwindColorDefinition(
        text,
        offset,
        context,
      )

      if (tailwindTarget) {
        return tailwindTarget
      }
    }

    if (isJsonTokenDocument(context.languageId, context.filePath)) {
      return await resolveDesignTokenDocument(
        parseJsonDesignTokenDocument(text),
        offset,
        context,
      )
    }

    return await resolveByLanguage(context, text, offset)
  } catch (error) {
    logger.error(
      `Color definition resolution failed: ${error instanceof Error ? error.toString() : String(error)}`,
    )

    return null
  }
}

async function resolveByLanguage(
  context: StrategyContext,
  text: string,
  offset: number,
) {
  switch (context.languageId) {
    case 'css': {
      return await resolveCssDefinition(text, offset, context)
    }
    case 'scss': {
      return (
        (await resolveScssVarDefinition(text, offset, context)) ??
        (await resolveCssDefinition(text, offset, context))
      )
    }
    case 'less': {
      return (
        (await resolveLessVarDefinition(text, offset, context)) ??
        (await resolveCssDefinition(text, offset, context))
      )
    }
    case 'stylus':
    case 'styl': {
      return await resolveStylusVarDefinition(text, offset, context)
    }
    case 'yaml':
    case 'yml': {
      return await resolveDesignTokenDocument(
        parseYamlDesignTokenDocument(text),
        offset,
        context,
      )
    }
    default: {
      return null
    }
  }
}

/**
 * Recognize supported JSON and YAML design-token documents.
 */
function isStructuredTokenLanguage(
  languageId: string,
  filePath?: string,
): boolean {
  return (
    isJsonTokenDocument(languageId, filePath) ||
    languageId === 'yaml' ||
    languageId === 'yml'
  )
}

/**
 * Recognize JSON, JSONC, and documents with a .tokens extension.
 */
function isJsonTokenDocument(languageId: string, filePath?: string): boolean {
  return (
    languageId === 'json' ||
    languageId === 'jsonc' ||
    (isNonEmptyString(filePath) && /\.tokens(?:$|[?#])/iu.test(filePath))
  )
}

/**
 * Resolve a CSS variable definition using local and enabled trusted sources.
 */
async function resolveCssDefinition(
  text: string,
  offset: number,
  context: StrategyContext,
): Promise<ColorDefinitionTarget | null> {
  const trustedSelectors =
    context.cssVariableTrustedSelectors ?? DEFAULT_TRUSTED_CSS_VAR_SELECTORS
  const currentDeclarations = collectCssVarDeclarations(text, {
    filePath: context.filePath,
    includeTopLevelDeclarations: true,
    topLevelSelector: ':root',
    trustedSelectors,
  })
  const externalDeclarations =
    context.resolveCssVariablesAcrossFiles === true &&
    context.workspaceIsTrusted === true &&
    isNonEmptyString(context.filePath)
      ? await loadCssVarSourceDeclarations({
          filePath: context.filePath,
          paths: context.cssVariablePaths ?? [],
          signal: context.signal,
          trustedSelectors,
          workspaceReadBudget: createWorkspaceReadBudget(
            MAX_CSS_DEFINITION_SOURCE_READS,
          ),
        })
      : []

  return resolveCssVarDefinition(text, offset, {
    currentDeclarations,
    externalDeclarations,
    strategyContext: context,
  })
}

/**
 * Resolve a parsed token document's definition when its matching mode allows
 * it.
 */
async function resolveDesignTokenDocument(
  document: Parameters<typeof resolveDesignTokenDefinition>[0] | null,
  offset: number,
  context: StrategyContext,
): Promise<ColorDefinitionTarget | null> {
  if (
    !document ||
    !shouldResolveStructuredDesignTokens(
      context.languageId,
      context.designTokenJsonMode,
      context.filePath,
    )
  ) {
    return null
  }

  return await resolveDesignTokenDefinition(document, offset, {
    filePath: context.filePath,
    resolveDesignTokensAcrossFiles: context.resolveDesignTokensAcrossFiles,
    signal: context.signal,
    workspaceIsTrusted: context.workspaceIsTrusted,
  })
}

/**
 * Match structured navigation availability to each detector's mode gates.
 */
function shouldResolveStructuredDesignTokens(
  languageId: string,
  mode: StrategyContext['designTokenJsonMode'],
  filePath?: string,
): boolean {
  if (mode === 'off') {
    return false
  }

  return !isJsonTokenDocument(languageId, filePath) || mode !== 'strings'
}
