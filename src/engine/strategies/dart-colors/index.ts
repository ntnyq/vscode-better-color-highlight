import { rgbString } from '../../../shared/color'
import { isNonEmptyString } from '../../../shared/guards'
import type { ColorMatch } from '../../detection'
import { isDartMaterialColorNameAt, parseDartColorSource } from './parser'
import { findDartColorConstructorRanges, skipDartTrivia } from './scanner'

export * from './presentation'

/**
 * Candidate Flutter Colors members preceded by a source boundary.
 */
const DART_MATERIAL_COLOR_REFERENCE_REGEX =
  /(?<prefix>^|[^\w.])(?<source>Colors\.(?<name>[_a-zA-Z][_a-zA-Z0-9]*))/gu

/**
 * Color.from labels that also spell CSS color keywords.
 */
const DART_COLOR_FROM_COMPONENT_NAMES = new Set(['blue', 'green', 'red'])

/**
 * Locate whole RGB channel names before checking the enclosing Dart call.
 */
const DART_COLOR_FROM_COMPONENT_REGEX = /\b(?:blue|green|red)\b/gu

/**
 * Detect supported Flutter and Dart color expressions.
 *
 * @param text - Dart document containing constructors or Material constants.
 * @returns Matches in source order, including read-only Material references.
 */
export function findDartColors(text: string): ColorMatch[] {
  const matches = [
    ...findDartColorConstructors(text),
    ...findFlutterMaterialColors(text),
  ]

  return matches.toSorted((left, right) => left.start - right.start)
}

/**
 * Whether a CSS named-color range is Dart color syntax, not a color value.
 *
 * @param text - Dart document containing the candidate CSS keyword.
 * @param start - Inclusive keyword offset.
 * @param end - Exclusive keyword offset.
 * @param componentNameStarts - Precomputed Color.from argument label positions.
 * @returns Whether the Dart syntax already accounts for this keyword.
 */
export function isDartColorSyntaxNameAt(
  text: string,
  start: number,
  end: number,
  componentNameStarts: ReadonlySet<number>,
): boolean {
  return (
    isDartMaterialColorNameAt(text, start, end) ||
    (DART_COLOR_FROM_COMPONENT_NAMES.has(text.slice(start, end)) &&
      componentNameStarts.has(start))
  )
}

/**
 * Find CSS named-color words used as `Color.from` component labels.
 *
 * @param text - Dart source to scan for Color.from calls.
 * @returns Offsets of red, green, and blue labels followed by a colon.
 */
export function findDartColorComponentNameStarts(
  text: string,
): ReadonlySet<number> {
  const constructorRanges = findDartColorConstructorRanges(text).filter(range =>
    /^Color\.from\s*\(/u.test(range.head),
  )
  const componentNameStarts = new Set<number>()
  let constructorIndex = 0
  let activeConstructorEnd = -1

  for (const match of text.matchAll(DART_COLOR_FROM_COMPONENT_REGEX)) {
    const start = match.index
    const end = start + match[0].length

    while (
      constructorIndex < constructorRanges.length &&
      constructorRanges[constructorIndex].start < start
    ) {
      activeConstructorEnd = Math.max(
        activeConstructorEnd,
        constructorRanges[constructorIndex].end,
      )
      constructorIndex++
    }

    if (end < activeConstructorEnd && text[skipDartTrivia(text, end)] === ':') {
      componentNameStarts.add(start)
    }
  }

  return componentNameStarts
}

/**
 * Detect editable Dart Color constructors with statically resolved channels.
 */
function findDartColorConstructors(text: string): ColorMatch[] {
  const matches: ColorMatch[] = []

  for (const { end, start } of findDartColorConstructorRanges(text)) {
    const source = text.slice(start, end)
    const parsed = parseDartColorSource(source)

    if (!parsed || parsed.kind === 'material') {
      continue
    }

    matches.push({
      start,
      end,
      color: rgbString(
        parsed.color.r,
        parsed.color.g,
        parsed.color.b,
        parsed.color.a,
      ),
      editMode: 'source',
      sourceKind: 'dart',
    })
  }

  return matches
}

/**
 * Detect supported Flutter material colors as read-only matches.
 */
function findFlutterMaterialColors(text: string): ColorMatch[] {
  const matches: ColorMatch[] = []

  for (const match of text.matchAll(DART_MATERIAL_COLOR_REFERENCE_REGEX)) {
    const prefix = match.groups?.prefix ?? ''
    const source = match.groups?.source

    if (!isNonEmptyString(source)) {
      continue
    }

    const start = match.index + prefix.length
    const end = start + source.length
    const nextSourceCharacter = text[skipDartTrivia(text, end)]

    if (nextSourceCharacter === '.' || nextSourceCharacter === '[') {
      continue
    }

    const parsed = parseDartColorSource(source)

    if (parsed?.kind !== 'material') {
      continue
    }

    matches.push({
      start,
      end,
      color: rgbString(
        parsed.color.r,
        parsed.color.g,
        parsed.color.b,
        parsed.color.a,
      ),
      editMode: 'read-only',
    })
  }

  return matches
}
