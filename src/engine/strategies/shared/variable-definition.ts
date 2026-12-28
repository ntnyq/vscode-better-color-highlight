import { isNonEmptyString } from '../../../shared/guards'
import type {
  ColorDefinitionTarget,
  ColorSourceRange,
} from '../../definition/types'

/**
 * Variable binding with source spans for definition navigation.
 */
export interface RangedVariableDefinition {
  /**
   * Variable identifier used to look up this declaration.
   */
  readonly name: string

  /**
   * Assigned expression used to resolve a color or follow an alias.
   */
  readonly value: string

  /**
   * Document path or URI, or an empty string for an unnamed source.
   */
  readonly filePath: string

  /**
   * Optional snapshot used to detect changes before opening the definition.
   */
  readonly sourceText?: string

  /**
   * Declared identifier to select at the destination.
   */
  readonly nameRange: ColorSourceRange

  /**
   * Span of the assigned expression in the defining document.
   */
  readonly valueRange: ColorSourceRange
}

/**
 * Variable reference that can serve as the origin of a definition link.
 */
export interface VariableUsage {
  /**
   * Variable identifier to resolve in the current scope.
   */
  readonly name: string

  /**
   * Source span of the reference in the requesting document.
   */
  readonly originRange: ColorSourceRange
}

/**
 * Trimmed assignment value paired with its original document offsets.
 */
export interface CapturedVariableValue {
  /**
   * Captured expression without surrounding whitespace.
   */
  readonly value: string

  /**
   * Document range adjusted for whitespace removed from the capture.
   */
  readonly valueRange: ColorSourceRange
}

/**
 * Locate and trim a captured declaration value after its assignment delimiter.
 *
 * @param match - Declaration match with its document offset.
 * @param rawValue - Untrimmed value captured from the declaration.
 * @param searchStart - Match-relative offset after the assignment delimiter.
 * @returns Trimmed value and its half-open document range.
 */
export function getCapturedVariableValue(
  match: RegExpMatchArray,
  rawValue: string,
  searchStart: number,
): CapturedVariableValue {
  const relativeStart = match[0].indexOf(rawValue, searchStart)
  const leadingWhitespace = rawValue.length - rawValue.trimStart().length
  const value = rawValue.trim()
  const start = (match.index ?? 0) + relativeStart + leadingWhitespace

  return {
    value,
    valueRange: { start, end: start + value.length },
  }
}

/**
 * Resolve an alias chain and return its final color-valued declaration.
 *
 * @param initialName - Variable referenced at the navigation origin.
 * @param definitions - Visible declarations indexed by identifier.
 * @param getAlias - Extract a target identifier from a normalized value.
 * @param isColor - Test whether a value terminates the chain in a color.
 * @returns The final declaration, or null for cycles, missing names, or
 *   non-color values.
 */
export async function resolveRangedVariableDefinition(
  initialName: string,
  definitions: ReadonlyMap<string, RangedVariableDefinition>,
  getAlias: (value: string) => string | null,
  isColor: (value: string, name: string) => Promise<boolean>,
): Promise<RangedVariableDefinition | null> {
  const seen = new Set<string>()

  return followAlias(initialName)

  async function followAlias(
    name: string,
  ): Promise<RangedVariableDefinition | null> {
    if (seen.has(name)) {
      return null
    }

    seen.add(name)
    const definition = definitions.get(name)

    if (!definition) {
      return null
    }

    const normalized = definition.value.replaceAll(/!important\b/gu, '').trim()

    if (await isColor(normalized, name)) {
      return definition
    }

    const alias = getAlias(normalized)

    if (!isNonEmptyString(alias)) {
      return null
    }

    return followAlias(alias)
  }
}

/**
 * Map a variable reference and definition to source navigation ranges.
 *
 * @param usage - Reference in the requesting document.
 * @param definition - Resolved declaration in the target document.
 * @returns A link previewing the declaration and selecting its name.
 */
export function toColorDefinitionTarget(
  usage: VariableUsage,
  definition: RangedVariableDefinition,
): ColorDefinitionTarget {
  return {
    originRange: usage.originRange,
    targetFilePath: definition.filePath,
    targetRange: {
      start: definition.nameRange.start,
      end: definition.valueRange.end,
    },
    targetSelectionRange: definition.nameRange,
    ...(definition.sourceText === undefined
      ? {}
      : { targetText: definition.sourceText }),
  }
}
