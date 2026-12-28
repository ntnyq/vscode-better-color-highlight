import { isNonEmptyString } from '../../../shared/guards'
import type { ColorDefinitionTarget } from '../../definition/types'
import type { StrategyContext } from '../../detection'
import type { ParsedTailwindThemeSource } from './parser'
import { resolveTailwindTheme } from './resolver'
import { loadTailwindThemeSources } from './sources'
import type { TailwindRangedValue, TailwindSourceRange } from './types'
import {
  findTailwindColorUtilities,
  type TailwindColorUtility,
} from './utility'

/**
 * Resolve a Tailwind color utility to its final workspace declaration.
 *
 * @param text - Current document containing the utility.
 * @param offset - Document offset inside the utility or its variants.
 * @param context - Theme sources, palette mode, and workspace permissions.
 * @returns The final stylesheet declaration, or null for built-in, arbitrary,
 *   or unresolved colors.
 */
export async function resolveTailwindColorDefinition(
  text: string,
  offset: number,
  context: StrategyContext,
): Promise<ColorDefinitionTarget | null> {
  const utility = findUtilityAtOffset(text, offset)
  const name = utility ? getThemeColorName(utility) : null

  if (!utility || !isNonEmptyString(name)) {
    return null
  }

  const sources = await loadTailwindThemeSources(text, context)
  const theme = await resolveTailwindTheme(sources, {
    mode: context.tailwindColorMode,
  })
  const source = theme.colors.get(name)?.source

  if (!isNonEmptyString(source?.filePath)) {
    return null
  }

  const definition = findSourceDefinition(sources, source)

  if (!definition) {
    return null
  }

  return {
    originRange: { start: utility.start, end: utility.end },
    targetFilePath: source.filePath,
    targetRange: source.range,
    targetSelectionRange: definition.nameRange,
    ...(definition.sourceText === undefined
      ? {}
      : { targetText: definition.sourceText }),
  }
}

/**
 * Find the Tailwind color utility containing a document offset.
 */
function findUtilityAtOffset(
  text: string,
  offset: number,
): TailwindColorUtility | null {
  return (
    findTailwindColorUtilities(text).find(
      utility => offset >= utility.start && offset < utility.end,
    ) ?? null
  )
}

/**
 * Extract a theme color name from a named or custom-property utility.
 */
function getThemeColorName(utility: TailwindColorUtility): string | null {
  if (utility.kind === 'named') {
    return utility.value
  }

  return utility.kind === 'property' &&
    utility.value.startsWith('--color-') &&
    utility.value.length > '--color-'.length
    ? utility.value.slice('--color-'.length)
    : null
}

/**
 * Find the declaration name range and source snapshot for a resolved theme value.
 */
function findSourceDefinition(
  sources: readonly ParsedTailwindThemeSource[],
  target: TailwindRangedValue,
): {
  readonly nameRange: TailwindSourceRange
  readonly sourceText?: string
} | null {
  for (const source of sources) {
    if (source.filePath !== target.filePath) {
      continue
    }

    for (const declaration of source.themeDeclarations) {
      if (sameRange(declaration.range, target.range)) {
        return {
          nameRange: declaration.nameRange,
          sourceText: source.sourceText,
        }
      }
    }

    for (const declaration of source.customProperties) {
      const range = {
        start: declaration.nameRange.start,
        end: declaration.valueRange.end,
      }

      if (sameRange(range, target.range)) {
        return {
          nameRange: declaration.nameRange,
          sourceText: source.sourceText,
        }
      }
    }
  }

  return null
}

/**
 * Check whether two source ranges have identical boundaries.
 */
function sameRange(
  left: TailwindSourceRange,
  right: TailwindSourceRange,
): boolean {
  return left.start === right.start && left.end === right.end
}
