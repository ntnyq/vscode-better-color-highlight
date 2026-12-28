import { rgbString } from '../../shared/color'
import { NAMED_COLORS } from '../../shared/constants'
import { nextCssIndex } from '../../shared/css/syntax'
import type { ColorMatch, StrategyContext } from '../detection'
import {
  findDartColorComponentNameStarts,
  isDartColorSyntaxNameAt,
} from './dart-colors'

/**
 * CSS color keywords bounded by identifier, variable, and selector syntax.
 * The first capture holds the preceding delimiter and the second the name.
 */
const NAMED_COLOR_REGEX = buildNamedColorRegex()

/**
 * CSS-like language IDs where named colors should be restricted to values.
 */
const CSS_LIKE_LANGUAGES = new Set(['css', 'scss', 'sass', 'less'])

/**
 * Stylus language IDs where named colors should be restricted to values.
 */
const STYLUS_LIKE_LANGUAGES = new Set(['stylus', 'styl'])

/**
 * Regex that recognizes the start of a CSS declaration before a named value.
 */
const CSS_DECLARATION_HEAD_REGEX =
  /^\s*(?:(?:[$@]?[-_a-z][-\w]*)|(?:--[-\w]+))\s*:/iu

/**
 * Build a regex that matches any CSS named color keyword.
 * Names are sorted by length descending to avoid partial matches.
 *
 * @returns A RegExp that captures named color keywords
 */
function buildNamedColorRegex(): RegExp {
  const names = [...NAMED_COLORS.keys()]
    .toSorted((a, b) => b.length - a.length)
    .join('|')

  return new RegExp(`(^|[^-\\w$@#])(\\b(?:${names})\\b)(?!-)`, 'giu')
}

/**
 * Detect CSS named color keywords (e.g. "red", "blue", "rebeccapurple").
 * Skips names preceded by `-`, `$`, `@`, or `#`.
 *
 * @param text - The document text to scan for named colors
 * @param context - Optional strategy context with language and matching mode
 * @returns Array of color matches found in the text
 */
export function findNamedColors(
  text: string,
  context?: StrategyContext,
): ColorMatch[] {
  const matches: ColorMatch[] = []
  const allowed = createKeywordFilter(text, context?.languageId)

  for (const m of text.matchAll(NAMED_COLOR_REGEX)) {
    const prefix = m.at(1) ?? ''
    const name = m[2]

    const rgb = NAMED_COLORS.get(name.toLowerCase())

    if (!rgb) {
      continue
    }

    const start = m.index + prefix.length
    const end = start + name.length

    // The CSS tangent function is not the named color, even when its outer
    // expression is invalid or incomplete and cannot own the source range.
    if (name.toLowerCase() === 'tan' && text[end] === '(') {
      continue
    }

    if (!allowed(start, end)) {
      continue
    }

    const color = rgbString(rgb[0], rgb[1], rgb[2])

    matches.push({ start, end, color })
  }

  return matches
}

function createKeywordFilter(text: string, languageId = '') {
  if (languageId === 'dart') {
    const labels = findDartColorComponentNameStarts(text)

    return (start: number, end: number) =>
      !isDartColorSyntaxNameAt(text, start, end, labels)
  }

  const stylus = STYLUS_LIKE_LANGUAGES.has(languageId)

  if (!stylus && !CSS_LIKE_LANGUAGES.has(languageId)) {
    return () => true
  }

  // Variable resolvers also pass standalone keywords without a declaration.
  const trimmed = text.trim()
  const inValue = createDeclarationFilter(text, languageId, stylus)

  return (start: number, end: number) =>
    end - start === trimmed.length || inValue(start)
}

/**
 * Candidates arrive in source order. Scan each declaration head once and
 * ignore keywords and delimiters inside comments and quoted strings.
 */
function createDeclarationFilter(
  text: string,
  languageId: string,
  stylus: boolean,
) {
  const boundary = stylus || languageId === 'sass' ? /[{};\r\n]/u : /[{};]/u
  let cursor = 0
  let headStart = 0
  const separator = stylus ? /[=:\s]/u : /:/u
  const declaration = stylus
    ? /^\s*\$?[-_a-z][-\w]*\s*(?:[=:]|\s)$/iu
    : CSS_DECLARATION_HEAD_REGEX
  let inValue: boolean | undefined
  let hasHead = false

  return (start: number) => {
    while (cursor < start) {
      const next = skipTrivia(text, cursor, languageId)

      if (next > cursor) {
        cursor = next
        continue
      }

      const char = text[cursor++]

      if (boundary.test(char)) {
        headStart = cursor
        inValue = undefined
        hasHead = false
      } else if (inValue === undefined) {
        if (hasHead && separator.test(char)) {
          inValue = declaration.test(
            stripCssComments(text.slice(headStart, cursor)),
          )
        }

        hasHead ||= !/\s/u.test(char)
      }
    }

    return cursor === start && inValue === true
  }
}

function skipTrivia(text: string, cursor: number, languageId: string) {
  if (languageId !== 'css' && text.startsWith('//', cursor)) {
    const lineEnd = text.indexOf('\n', cursor + 2)

    return lineEnd < 0 ? text.length : lineEnd
  }

  return nextCssIndex(text, cursor, text.length)
}

/**
 * Strip CSS-style comments from a declaration segment.
 *
 * @param text - The declaration segment to normalize
 * @returns The segment without block or line comments
 */
function stripCssComments(text: string): string {
  return text
    .replaceAll(/\/\*[\s\S]*?\*\//gu, '')
    .replaceAll(/\/\/[^\n\r]*/gu, '')
}
