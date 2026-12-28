import { nextCssIndex } from '../../shared/css/syntax'
import type { MarkupContexts, StaticAttribute } from './markup-contexts'

/**
 * Project embedded styles into CSS while preserving original source offsets.
 */
export function createEmbeddedCssProjection(
  text: string,
  markup: MarkupContexts,
  languageId: string,
): string {
  const projection = Array.from({ length: text.length }, () => ' ')

  function copyProjectionRange(start: number, end: number) {
    for (let index = start; index < end; index++) {
      projection[index] = text[index]
    }
  }

  for (const style of markup.styles) {
    copyProjectionRange(style.start, style.end)
  }

  let inlineIndex = 0

  for (const attribute of markup.attributes) {
    if (
      attribute.name !== 'style' ||
      !isStaticAttributeValue(text, attribute, languageId)
    ) {
      continue
    }

    const open = attribute.valueStart - 1
    const selector = `i${inlineIndex.toString(36)}`
    const selectorStart = Math.max(0, open - selector.length)

    for (let index = selectorStart; index < open; index++) {
      projection[index] = selector[index - selectorStart]
    }

    projection[open] = '{'
    copyProjectionRange(attribute.valueStart, attribute.valueEnd)
    projection[attribute.valueEnd] = '}'
    inlineIndex++
  }

  return projection.join('')
}

/**
 * Check that an inline style value has no host expressions or exposed braces.
 */
export function isStaticAttributeValue(
  text: string,
  attribute: StaticAttribute,
  languageId: string,
): boolean {
  const value = text.slice(attribute.valueStart, attribute.valueEnd)

  if (
    ['astro', 'javascriptreact', 'jsx', 'svelte', 'typescriptreact'].includes(
      languageId,
    ) &&
    /[{}]/u.test(value)
  ) {
    return false
  }

  if (languageId === 'vue' && /\{\{|\}\}/u.test(value)) {
    return false
  }

  for (
    let index = nextCssIndex(text, attribute.valueStart, attribute.valueEnd);
    index < attribute.valueEnd;
    index = nextCssIndex(text, index + 1, attribute.valueEnd)
  ) {
    if (text[index] === '{' || text[index] === '}') {
      return false
    }
  }

  return true
}

/**
 * Mask comments for named-color detection while preserving UTF-16 offsets.
 */
export function createNamedColorProjection(text: string): string {
  if (!text.includes('/*') && !text.includes('//')) {
    return text
  }

  return maskCssComments(text)
}

function maskCssComments(text: string) {
  const projection = text.split('')

  function maskComment(start: number, end: number) {
    for (let i = start; i < end; i++) {
      if (text[i] !== '\n' && text[i] !== '\r') {
        projection[i] = ' '
      }
    }
  }

  let quote = ''
  let escaped = false

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    const next = text[index + 1] ?? ''

    if (quote) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === quote) {
        quote = ''
      }

      continue
    }

    if (isQuote(char)) {
      quote = char
      continue
    }

    const isBlockComment = startsBlockComment(char, next)
    const isLineComment = startsLineComment(char, next)

    if (!isBlockComment && !isLineComment) {
      continue
    }

    const end = findCommentEnd(isBlockComment, text, index)

    maskComment(index, end)
    index = end - 1
  }

  return projection.join('')
}

function startsLineComment(char: string, next: string) {
  return char === '/' && next === '/'
}

function startsBlockComment(char: string, next: string) {
  return char === '/' && next === '*'
}

function isQuote(char: string) {
  return char === '"' || char === "'"
}

function findCommentEnd(isBlockComment: boolean, text: string, index: number) {
  const close = isBlockComment
    ? text.indexOf('*/', index + 2)
    : findLineEnd(text, index + 2)

  return close === -1 ? text.length : close + Number(isBlockComment) * 2
}

/**
 * Find the next carriage return or newline, or return -1.
 */
function findLineEnd(text: string, start: number): number {
  for (let index = start; index < text.length; index++) {
    if (text[index] === '\n' || text[index] === '\r') {
      return index
    }
  }

  return -1
}
