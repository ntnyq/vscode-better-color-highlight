import type { TailwindSourceRange } from './types'

/**
 * Tag metadata used to isolate embedded stylesheets from other markup.
 */
interface MarkupTag {
  /**
   * Whether the tag closes a previously opened element.
   */
  readonly closing: boolean

  /**
   * Document offset immediately after the closing angle bracket.
   */
  readonly end: number

  /**
   * Lowercase element name for case-insensitive tag comparisons.
   */
  readonly name: string

  /**
   * Whether the tag ends with a self-closing slash.
   */
  readonly selfClosing: boolean
}

/**
 * Elements whose contents are skipped when searching for style tags.
 */
const RAW_TEXT_ELEMENT_NAMES = new Set([
  'iframe',
  'noembed',
  'noframes',
  'script',
  'textarea',
  'title',
  'xmp',
])

/**
 * Locate embedded style contents while skipping markup decoys and raw text.
 */
export function findStyleElementContents(
  text: string,
): readonly TailwindSourceRange[] {
  const ranges: TailwindSourceRange[] = []
  let hasMarkupContext = false
  let cursor = 0

  while (cursor < text.length) {
    const decoyEnd = skipMarkupDecoy(text, cursor, !hasMarkupContext)

    if (decoyEnd !== null) {
      cursor = decoyEnd
      continue
    }

    if (text[cursor] !== '<') {
      cursor++
      continue
    }

    const scanned = readMarkupTag(text, cursor)

    cursor = scanned.end
    const tag = scanned.tag

    if (!tag) {
      continue
    }

    hasMarkupContext = true
    cursor = tag.end

    if (isInactiveTag(tag)) {
      continue
    }

    if (tag.name === 'style' || RAW_TEXT_ELEMENT_NAMES.has(tag.name)) {
      const close = findRawTextElementClose(text, tag.end, tag.name)

      if (!close) {
        break
      }

      if (tag.name === 'style') {
        ranges.push({ start: tag.end, end: close.start })
      }

      cursor = close.end
    }
  }

  return ranges
}

function isInactiveTag(tag: MarkupTag) {
  return tag.closing || tag.selfClosing
}

/**
 * Skip comments, declarations, and eligible strings that resemble markup.
 */
function skipMarkupDecoy(
  text: string,
  cursor: number,
  allowSourceString: boolean,
): number | null {
  const char = text[cursor]

  if (startsSourceString(allowSourceString, char, text, cursor)) {
    return skipSourceString(text, cursor, char)
  }

  if (text.startsWith('/*', cursor)) {
    const end = text.indexOf('*/', cursor + '/*'.length)

    return end === -1 ? text.length : end + '*/'.length
  }

  if (isLineComment(text, cursor)) {
    const end = text.indexOf('\n', cursor + '//'.length)

    return end === -1 ? text.length : end + 1
  }

  if (text.startsWith('<!--', cursor)) {
    const end = text.indexOf('-->', cursor + '<!--'.length)

    return end === -1 ? text.length : end + '-->'.length
  }

  if (isMarkupDeclaration(char, text, cursor)) {
    const end = findMarkupTagEnd(text, cursor + 2)

    return end === -1 ? text.length : end
  }

  return null
}

function isLineComment(text: string, cursor: number) {
  return text.startsWith('//', cursor) && text[cursor - 1] !== ':'
}

function isMarkupDeclaration(char: string, text: string, cursor: number) {
  return char === '<' && (text[cursor + 1] === '!' || text[cursor + 1] === '?')
}

function startsSourceString(
  allowSourceString: boolean,
  char: string,
  text: string,
  cursor: number,
): char is '"' | "'" | '`' {
  return (
    allowSourceString &&
    (char === '"' || char === "'" || char === '`') &&
    isSourceStringStart(text, cursor)
  )
}

/**
 * Check preceding punctuation for a possible source string literal.
 */
function isSourceStringStart(text: string, start: number): boolean {
  let cursor = start - 1

  while (cursor >= 0 && /\s/u.test(text[cursor])) {
    cursor--
  }

  return cursor >= 0 && /[!([{,:=?]/u.test(text[cursor])
}

/**
 * Skip a source string with escapes and recover at applicable line endings.
 */
function skipSourceString(
  text: string,
  start: number,
  quote: '"' | "'" | '`',
): number {
  for (let cursor = start + 1; cursor < text.length; cursor++) {
    if (text[cursor] === '\\') {
      cursor++
    } else if (text[cursor] === quote) {
      return cursor + 1
    } else if (quote !== '`' && text[cursor] === '\n') {
      return cursor + 1
    }
  }

  return text.length
}

/**
 * Read a markup tag's name, extent, and closing or self-closing state.
 */
function readMarkupTag(
  text: string,
  start: number,
): { readonly end: number; readonly tag?: MarkupTag } {
  let cursor = start + 1
  const closing = text[cursor] === '/'

  if (closing) {
    cursor++
  }

  const nameStart = cursor

  if (!isAsciiLetter(text[cursor])) {
    return {
      end: cursor,
    }
  }

  cursor++

  while (isMarkupNameChar(text[cursor])) {
    cursor++
  }

  if (!/[\s/>]/u.test(text[cursor] ?? '')) {
    return {
      end: cursor,
    }
  }

  const end = findMarkupTagEnd(text, cursor)

  if (end === -1) {
    return {
      end: text.length,
    }
  }

  let marker = end - 2

  while (marker >= cursor && /\s/u.test(text[marker])) {
    marker--
  }

  return {
    end,
    tag: {
      closing,
      end,
      name: text.slice(nameStart, cursor).toLowerCase(),
      selfClosing: text[marker] === '/',
    },
  }
}

/**
 * Find the closing tag range for a raw-text element.
 */
function findRawTextElementClose(
  text: string,
  start: number,
  name: string,
): TailwindSourceRange | null {
  for (let cursor = start; cursor < text.length; cursor++) {
    if (
      text[cursor] !== '<' ||
      text[cursor + 1] !== '/' ||
      !matchesAsciiCaseInsensitive(text, cursor + 2, name)
    ) {
      continue
    }

    const nameEnd = cursor + 2 + name.length

    if (!/[\s>]/u.test(text[nameEnd] ?? '')) {
      continue
    }

    const end = findMarkupTagEnd(text, nameEnd)

    if (end !== -1) {
      return {
        start: cursor,
        end,
      }
    }

    // The closing-tag scan already reached EOF; do not rescan its suffix.
    return null
  }

  return null
}

/**
 * Match a lowercase ASCII name at an offset without case sensitivity.
 */
function matchesAsciiCaseInsensitive(
  text: string,
  start: number,
  expected: string,
): boolean {
  for (let index = 0; index < expected.length; index++) {
    if (text.at(start + index)?.toLowerCase() !== expected[index]) {
      return false
    }
  }

  return true
}

/**
 * Check whether a character is an ASCII letter.
 */
function isAsciiLetter(char: string | undefined): boolean {
  return char !== undefined && /[a-z]/iu.test(char)
}

/**
 * Check whether a character can continue a markup tag name.
 */
function isMarkupNameChar(char: string | undefined): boolean {
  return char !== undefined && /[\w:-]/u.test(char)
}

/**
 * Find the offset after a tag's closing bracket, ignoring quoted attributes.
 */
function findMarkupTagEnd(text: string, start: number): number {
  let quote: '"' | "'" | undefined

  for (let cursor = start; cursor < text.length; cursor++) {
    const char = text[cursor]

    if (quote) {
      if (char === quote) {
        quote = undefined
      }
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return cursor + 1
    }
  }

  return -1
}
