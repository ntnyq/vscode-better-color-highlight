import { isNonEmptyString } from '../../../shared/guards'
import {
  type CssVarDeclaration,
  collectCssVarDeclarations,
} from '../css-vars/parser'
import { findStyleElementContents } from './embedded-styles'
import {
  skipCssTrivia,
  findTopLevelBoundary,
  findMatchingBrace,
  scanThemeDeclarations,
  restoreCustomPropertyValue,
  stripComments,
} from './theme-declarations'
import type { TailwindRangedValue, TailwindSourceRange } from './types'

/**
 * Custom property or namespace reset inside a Tailwind theme block.
 */
export interface TailwindThemeDeclaration extends TailwindRangedValue {
  /**
   * Whether the enclosing block allows aliases to ordinary CSS properties.
   */
  readonly inline: boolean

  /**
   * Property identifier including any wildcard used for a namespace reset.
   */
  readonly name: string

  /**
   * Document span of the property name before the colon.
   */
  readonly nameRange: TailwindSourceRange

  /**
   * Whether the enclosing theme block carries the static modifier.
   */
  readonly static: boolean
}

/**
 * Top-level stylesheet import or reference with source positions.
 */
export interface TailwindThemeDirective {
  /**
   * Directive keyword that precedes the source specifier.
   */
  readonly kind: 'import' | 'reference'

  /**
   * Full statement from the at-sign through the terminating semicolon.
   */
  readonly range: TailwindSourceRange

  /**
   * Target path or package name without surrounding quotes or url().
   */
  readonly specifier: string

  /**
   * Document range of the target text alone.
   */
  readonly specifierRange: TailwindSourceRange
}

/**
 * Theme declarations and dependency information extracted from one document.
 */
export interface ParsedTailwindThemeSource {
  /**
   * Ordinary custom properties outside theme blocks available to inline
   * aliases.
   */
  readonly customProperties: readonly CssVarDeclaration[]

  /**
   * Recognized import and reference statements in source order.
   */
  readonly directives: readonly TailwindThemeDirective[]

  /**
   * Path or URI used to resolve relative dependencies and navigate to
   * declarations.
   */
  readonly filePath?: string

  /**
   * Whether a theme block, reference directive, or tailwindcss import indicates
   * v4 syntax.
   */
  readonly hasV4Signal: boolean

  /**
   * Original external stylesheet snapshot retained for definition navigation.
   */
  readonly sourceText?: string

  /**
   * Properties from all supported theme blocks in cascade order.
   */
  readonly themeDeclarations: readonly TailwindThemeDeclaration[]
}

/**
 * Balanced theme rule with its body boundaries and modifiers.
 */
export interface ThemeBlock {
  /**
   * Offset of the closing brace, excluded from the declaration scan.
   */
  readonly bodyEnd: number

  /**
   * Offset immediately after the opening brace.
   */
  readonly bodyStart: number

  /**
   * Whether the prelude requests inline theme values.
   */
  readonly inline: boolean

  /**
   * Full rule from the at-sign through the closing brace.
   */
  readonly range: TailwindSourceRange

  /**
   * Whether the prelude requests static theme variables.
   */
  readonly static: boolean
}

/**
 * First top-level delimiter found while scanning a CSS prelude.
 */
export interface ScanBoundary {
  /**
   * Opening brace, terminating semicolon, or end of incomplete input.
   */
  readonly kind: 'block' | 'statement' | 'unterminated'

  /**
   * Delimiter offset, or the text length for an unterminated prelude.
   */
  readonly offset: number
}

/**
 * Unwrapped directive target with offsets relative to the directive argument.
 */
interface RangedSpecifier {
  /**
   * Exclusive end of the target before any closing quote or parenthesis.
   */
  readonly end: number

  /**
   * Target text extracted from a quoted string or url() expression.
   */
  readonly specifier: string

  /**
   * Offset of the target text after whitespace and opening delimiters.
   */
  readonly start: number
}

/**
 * File extensions that enable scanning of embedded style elements.
 */
const EMBEDDED_STYLE_FILE_REGEX = /\.(?:astro|html?|svelte|vue)$/iu

/**
 * Whether a file can contain CSS inside markup-style `<style>` elements.
 *
 * @param filePath - Source path whose extension selects the markup scanner.
 * @returns Whether to look for style elements before parsing the full source as
 *   CSS.
 */
export function isEmbeddedStyleFilePath(filePath: string): boolean {
  return EMBEDDED_STYLE_FILE_REGEX.test(filePath)
}

/**
 * Parse the Tailwind theme constructs in one stylesheet source.
 *
 * @param text - Stylesheet or markup document in its original spelling.
 * @param filePath - Optional path or URI used to recognize embedded styles.
 * @returns Theme data with offsets relative to the full document.
 */
export function parseTailwindThemeSource(
  text: string,
  filePath?: string,
): ParsedTailwindThemeSource {
  if (
    isNonEmptyString(filePath) &&
    isEmbeddedStyleFilePath(filePath) &&
    /<style(?:\s|>)/iu.test(text)
  ) {
    const styleElements = findStyleElementContents(text)

    if (styleElements.length > 0) {
      return mergeEmbeddedStyleSources(text, styleElements, filePath)
    }
  }

  return parseTailwindCssSource(text, filePath)
}

/**
 * Collect CSS theme declarations, custom properties, and source directives.
 */
function parseTailwindCssSource(
  text: string,
  filePath?: string,
): ParsedTailwindThemeSource {
  const {
    themeBlocks,
    directives,
    hasV4Signal,
  }: {
    themeBlocks: ThemeBlock[]
    directives: TailwindThemeDirective[]
    hasV4Signal: boolean
  } = scanThemeBlocks(text)
  const themeDeclarations = themeBlocks.flatMap(block =>
    scanThemeDeclarations(text, block, filePath),
  )
  const customProperties = collectCssVarDeclarations(text, {
    filePath,
    includeTopLevelDeclarations: true,
    trustedSelectors: [],
  })
    .map(declaration => restoreCustomPropertyValue(text, declaration))
    .filter(
      declaration =>
        !themeBlocks.some(
          block =>
            declaration.nameRange.start >= block.range.start &&
            declaration.nameRange.end <= block.range.end,
        ),
    )

  return {
    customProperties,
    directives,
    filePath,
    hasV4Signal,
    themeDeclarations,
  }
}

function scanThemeBlocks(text: string) {
  const directives: TailwindThemeDirective[] = []
  const themeBlocks: ThemeBlock[] = []
  let hasV4Signal = false
  let cursor = 0

  while (cursor < text.length) {
    cursor = skipCssTrivia(text, cursor)

    if (cursor >= text.length) {
      break
    }

    const boundary = findTopLevelBoundary(text, cursor)

    if (text[cursor] === '@') {
      const theme = readThemeRule(text, cursor, boundary, {
        themeBlocks,
        directives,
      })

      if (theme === null) {
        break
      }

      if (theme !== undefined) {
        hasV4Signal = true
        cursor = theme
        continue
      }
    }

    if (boundary.kind === 'block') {
      const close = findMatchingBrace(text, boundary.offset)

      cursor = close === -1 ? text.length : close + 1
    } else {
      cursor = Math.min(boundary.offset + 1, text.length)
    }
  }

  return {
    themeBlocks,
    directives,
    hasV4Signal,
  }
}

/**
 * Merge embedded CSS sources and translate their ranges to document offsets.
 */
function mergeEmbeddedStyleSources(
  text: string,
  ranges: readonly TailwindSourceRange[],
  filePath?: string,
): ParsedTailwindThemeSource {
  const sources = ranges.map(range => ({
    offset: range.start,
    source: parseTailwindCssSource(
      text.slice(range.start, range.end),
      filePath,
    ),
  }))
  let sourceOrder = 0

  return {
    customProperties: sources.flatMap(({ offset, source }) =>
      source.customProperties.map(declaration => ({
        ...declaration,
        sourceOrder: sourceOrder++,
        nameRange: shiftRange(declaration.nameRange, offset),
        valueRange: shiftRange(declaration.valueRange, offset),
      })),
    ),
    directives: sources.flatMap(({ offset, source }) =>
      source.directives.map(directive => ({
        ...directive,
        range: shiftRange(directive.range, offset),
        specifierRange: shiftRange(directive.specifierRange, offset),
      })),
    ),
    filePath,
    hasV4Signal: sources.some(({ source }) => source.hasV4Signal),
    themeDeclarations: sources.flatMap(({ offset, source }) =>
      source.themeDeclarations.map(declaration => ({
        ...declaration,
        range: shiftRange(declaration.range, offset),
        nameRange: shiftRange(declaration.nameRange, offset),
        valueRange: shiftRange(declaration.valueRange, offset),
      })),
    ),
  }
}

/**
 * Translate a source range by a fixed offset.
 */
function shiftRange(
  range: TailwindSourceRange,
  offset: number,
): TailwindSourceRange {
  return {
    start: range.start + offset,
    end: range.end + offset,
  }
}

/**
 * Recognize supported theme preludes after normalizing comments and spacing.
 */
function parseThemePrelude(
  prelude: string,
): 'default' | 'inline' | 'static' | null {
  const normalized = stripComments(prelude).replaceAll(/\s+/gu, ' ').trim()

  if (normalized === '@theme') {
    return 'default'
  }

  if (normalized === '@theme inline') {
    return 'inline'
  }

  if (normalized === '@theme static') {
    return 'static'
  }

  return null
}

/**
 * Parse an import or reference directive with its source and specifier ranges.
 */
function parseDirective(
  text: string,
  start: number,
  semicolon: number,
): TailwindThemeDirective | null {
  const statement = text.slice(start, semicolon)
  const match = /^@(?<kind>import|reference)\s+(?<target>[\s\S]*)$/u.exec(
    statement,
  )
  const kind = match?.groups?.kind
  const target = match?.groups?.target
  const rangedSpecifier = isNonEmptyString(target)
    ? readDirectiveSpecifier(target)
    : null

  if (
    (kind !== 'import' && kind !== 'reference') ||
    !isNonEmptyString(target) ||
    !rangedSpecifier
  ) {
    return null
  }

  const targetStart = start + statement.length - target.length

  return {
    kind,
    range: { start, end: semicolon + 1 },
    specifier: rangedSpecifier.specifier,
    specifierRange: {
      start: targetStart + rangedSpecifier.start,
      end: targetStart + rangedSpecifier.end,
    },
  }
}

/**
 * Extract a quoted or URL-wrapped directive target and its range.
 */
function readDirectiveSpecifier(target: string): RangedSpecifier | null {
  const trimmed = target.trimStart()
  const leadingWhitespace = target.length - trimmed.length
  const quote = trimmed[0]

  if (quote === '"' || quote === "'") {
    const end = findQuoteEnd(trimmed, 0, quote)

    return quotedSpecifier(end, leadingWhitespace, trimmed)
  }

  if (!trimmed.startsWith('url(')) {
    return null
  }

  return readUrlSpecifier(trimmed, leadingWhitespace)
}

function readUrlSpecifier(
  trimmed: string,
  leadingWhitespace: number,
): RangedSpecifier | null {
  let valueStart = 4

  while (/\s/u.test(trimmed[valueStart])) {
    valueStart++
  }

  const valueQuote = trimmed[valueStart]

  if (valueQuote === '"' || valueQuote === "'") {
    const end = findQuoteEnd(trimmed, valueStart, valueQuote)

    if (invalidUrlEnd(end, trimmed)) {
      return null
    }

    return {
      start: leadingWhitespace + valueStart + 1,
      end: leadingWhitespace + end,
      specifier: trimmed.slice(valueStart + 1, end),
    }
  }

  const close = trimmed.indexOf(')', valueStart)

  if (close === -1) {
    return null
  }

  let valueEnd = close

  while (valueEnd > valueStart && /\s/u.test(trimmed[valueEnd - 1])) {
    valueEnd--
  }

  return unquotedSpecifier(valueEnd, valueStart, leadingWhitespace, trimmed)
}

function invalidUrlEnd(end: number, trimmed: string) {
  return end === -1 || !/^\s*\)/u.test(trimmed.slice(end + 1))
}

function quotedSpecifier(
  end: number,
  leadingWhitespace: number,
  trimmed: string,
): RangedSpecifier | null {
  return end === -1
    ? null
    : {
        start: leadingWhitespace + 1,
        end: leadingWhitespace + end,
        specifier: trimmed.slice(1, end),
      }
}

function unquotedSpecifier(
  valueEnd: number,
  valueStart: number,
  leadingWhitespace: number,
  trimmed: string,
): RangedSpecifier | null {
  return valueEnd === valueStart
    ? null
    : {
        start: leadingWhitespace + valueStart,
        end: leadingWhitespace + valueEnd,
        specifier: trimmed.slice(valueStart, valueEnd),
      }
}

/**
 * Find a closing quote while skipping escaped characters.
 */
function findQuoteEnd(text: string, start: number, quote: '"' | "'"): number {
  for (let cursor = start + 1; cursor < text.length; cursor++) {
    if (text[cursor] === '\\') {
      cursor++
    } else if (text[cursor] === quote) {
      return cursor
    }
  }

  return -1
}

function readThemeRule(
  text: string,
  cursor: number,
  boundary: ScanBoundary,
  {
    themeBlocks,
    directives,
  }: { themeBlocks: ThemeBlock[]; directives: TailwindThemeDirective[] },
) {
  const preludeEnd = boundary.offset
  const prelude = text.slice(cursor, preludeEnd)
  const themeForm = parseThemePrelude(prelude)

  if (themeForm && boundary.kind === 'block') {
    const close = findMatchingBrace(text, boundary.offset)

    if (close === -1) {
      return null
    }

    themeBlocks.push({
      bodyStart: boundary.offset + 1,
      bodyEnd: close,
      inline: themeForm === 'inline',
      static: themeForm === 'static',
      range: { start: cursor, end: close + 1 },
    })

    return close + 1
  }

  if (boundary.kind === 'statement') {
    const directive = parseDirective(text, cursor, boundary.offset)

    if (directive) {
      directives.push(directive)

      if (
        directive.kind === 'reference' ||
        directive.specifier === 'tailwindcss'
      ) {
        return boundary.offset + 1
      }
    }
  }

  return undefined
}
