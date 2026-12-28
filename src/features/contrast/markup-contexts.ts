import {
  findAstroFrontmatterEnd,
  JsLikeScanState,
  findHostExpressionEnd,
} from './script-scanner'
import type { ContrastRange } from './types'

/**
 * Language identifiers eligible for embedded style and attribute scanning.
 */
export const MARKUP_LANGUAGES = new Set([
  'astro',
  'htm',
  'html',
  'javascriptreact',
  'jsx',
  'svelte',
  'typescriptreact',
  'vue',
])

/**
 * Quoted attribute with separate spans for the full assignment and its
 * contents.
 */
export interface StaticAttribute extends ContrastRange {
  /**
   * Lowercase attribute name used to recognize class and style values.
   */
  readonly name: string

  /**
   * Offset of the closing quote, excluded from the attribute value.
   */
  readonly valueEnd: number

  /**
   * Document offset immediately after the opening quote.
   */
  readonly valueStart: number
}

/**
 * Embedded stylesheet range excluding the surrounding style tags.
 */
export interface StyleRegion extends ContrastRange {
  /**
   * Prefix for rule identifiers derived from an embedded stylesheet.
   */
  readonly contextPrefix: 'style'
}

/**
 * Candidate attribute and stylesheet regions for contrast analysis.
 */
export interface MarkupContexts {
  /**
   * Quoted attributes collected outside skipped host expressions.
   */
  readonly attributes: readonly StaticAttribute[]

  /**
   * Contents of recognized style elements in document coordinates.
   */
  readonly styles: readonly StyleRegion[]
}

/**
 * Elements whose contents are skipped to avoid treating embedded text as
 * markup.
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
 * Collect static markup attributes and style regions while skipping host code.
 *
 * @param text - Unmodified markup document used for all returned ranges.
 * @param languageId - Host language that determines which embedded expressions
 *   to skip.
 * @returns Quoted attributes and embedded CSS regions in document coordinates.
 */
export function collectStaticMarkupContexts(
  text: string,
  languageId: string,
): MarkupContexts {
  const attributes: StaticAttribute[] = []
  const styles: StyleRegion[] = []

  scanMarkup(text, languageId, styles, attributes)

  return {
    attributes,
    styles,
  }
}

/**
 * Tag name, direction, and attributes captured by the markup scanner.
 */
interface ParsedTag {
  /**
   * Quoted attributes found while skipping embedded host expressions.
   */
  readonly attributes: readonly StaticAttribute[]

  /**
   * Offset immediately after the closing angle bracket.
   */
  readonly end: number

  /**
   * Whether the tag begins with a closing slash after the angle bracket.
   */
  readonly isClosing: boolean

  /**
   * Element name with the original case preserved.
   */
  readonly name: string
}

function scanMarkup(
  text: string,
  languageId: string,
  styles: StyleRegion[],
  attributes: StaticAttribute[],
) {
  const lowerText = text.toLowerCase()
  const isJsx = new Set(['javascriptreact', 'jsx', 'typescriptreact']).has(
    languageId,
  )
  let index = languageId === 'astro' ? findAstroFrontmatterEnd(text) : 0
  const jsxState = new JsLikeScanState()

  while (index < text.length) {
    const expressionEnd = skipExpression(text, index, languageId)

    if (expressionEnd !== undefined) {
      index = expressionEnd
      continue
    }

    const char = text[index]

    if (char !== '<') {
      index = isJsx ? jsxState.skipJsLikeToken(text, index) : index + 1
      continue
    }

    if (text.startsWith('<!--', index)) {
      const end = text.indexOf('-->', index + 4)

      index = end === -1 ? text.length : end + 3
      continue
    }

    const tag = parseTag(text, index, languageId)

    if (typeof tag === 'number') {
      index = tag
      continue
    }

    index = tag.end
    jsxState.canStartRegex = false

    if (tag.isClosing) {
      continue
    }

    index = collectTag(text, lowerText, tag, { attributes, styles })
  }
}

function startsInterpolation(languageId: string, text: string, index: number) {
  return languageId === 'vue' && text.startsWith('{{', index)
}

function startsExpression(languageId: string, char: string) {
  return (languageId === 'astro' || languageId === 'svelte') && char === '{'
}

/**
 * Parse a markup tag's quoted attributes while skipping host expressions.
 */
function parseTag(
  text: string,
  start: number,
  languageId: string,
): ParsedTag | number {
  let index = start + 1
  const isClosing = text[index] === '/'

  if (isClosing) {
    index++
  }

  const nameStart = index

  index = tagNameEnd(text, index)

  if (index === nameStart) {
    return start + 1
  }

  const name = text.slice(nameStart, index)
  const attributes: StaticAttribute[] = []
  const supportsHostExpressions = [
    'astro',
    'javascriptreact',
    'jsx',
    'svelte',
    'typescriptreact',
  ].includes(languageId)

  while (index < text.length) {
    index = skipWhitespace(text, index)

    if (text[index] === '>') {
      return {
        attributes,
        end: index + 1,
        isClosing,
        name,
      }
    }

    if (isClosingDelimiter(text, index)) {
      return {
        attributes,
        end: index + 2,
        isClosing,
        name,
      }
    }

    if (supportsHostExpressions && text[index] === '{') {
      index = findHostExpressionEnd(text, index, 'balanced')
      continue
    }

    const next = readAttribute(text, index, supportsHostExpressions, attributes)

    if (next === undefined) {
      return findTagRecoveryEnd(text, index)
    }

    index = next
  }

  return text.length
}

function isClosingDelimiter(text: string, index: number) {
  return text[index] === '/' && text[index + 1] === '>'
}

/**
 * Recover from a malformed tag at the next closing bracket or document end.
 */
function findTagRecoveryEnd(text: string, start: number): number {
  const end = text.indexOf('>', start)

  return end === -1 ? text.length : end + 1
}

/**
 * Find a raw-text element's closing tag start in lowercased source.
 */
function findRawElementStart(
  lowerText: string,
  start: number,
  name: string,
): number {
  const marker = `</${name}`
  let candidate = lowerText.indexOf(marker, start)

  while (candidate !== -1) {
    let boundary = candidate + marker.length

    while (boundary < lowerText.length && /\s/u.test(lowerText[boundary])) {
      boundary++
    }

    if (lowerText[boundary] === '>') {
      return candidate
    }

    candidate = lowerText.indexOf(marker, boundary)
  }

  return -1
}

/**
 * Skip through a raw-text element's closing tag or the document end.
 */
function findRawElementEnd(
  text: string,
  lowerText: string,
  start: number,
  name: string,
): number {
  const closeStart = findRawElementStart(lowerText, start, name)

  if (closeStart === -1) {
    return text.length
  }

  const closeEnd = text.indexOf('>', closeStart + name.length + 2)

  return closeEnd === -1 ? text.length : closeEnd + 1
}

function collectTag(
  text: string,
  lowerText: string,
  tag: ParsedTag,
  {
    attributes,
    styles,
  }: { attributes: StaticAttribute[]; styles: StyleRegion[] },
) {
  let index = tag.end
  const lowerName = tag.name.toLowerCase()

  if (lowerName === 'plaintext') {
    index = text.length

    return index
  }

  if (RAW_TEXT_ELEMENT_NAMES.has(lowerName)) {
    index = findRawElementEnd(text, lowerText, index, lowerName)

    return index
  }

  if (lowerName === 'style') {
    const contentEnd = findRawElementStart(lowerText, index, 'style')

    if (contentEnd !== -1) {
      styles.push({
        contextPrefix: 'style',
        end: contentEnd,
        start: index,
      })
      index = findRawElementEnd(text, lowerText, index, 'style')
    }

    return index
  }

  attributes.push(...tag.attributes)

  return index
}

function skipWhitespace(text: string, start: number) {
  let i = start

  while (/\s/u.test(text[i])) {
    i++
  }

  return i
}

function readAttribute(
  text: string,
  attributeStart: number,
  supportsHostExpressions: boolean,
  attributes: StaticAttribute[],
) {
  let index = attributeStart

  while (index < text.length && /[^\s=/>]/u.test(text[index])) {
    index++
  }

  if (index === attributeStart) {
    return undefined
  }

  const attributeName = text.slice(attributeStart, index).toLowerCase()

  index = skipWhitespace(text, index)

  if (text[index] !== '=') {
    return index
  }

  index++

  index = skipWhitespace(text, index)

  const quote = text[index]

  if (supportsHostExpressions && quote === '{') {
    index = findHostExpressionEnd(text, index, 'balanced')

    return index
  }

  if (quote !== '"' && quote !== "'") {
    index = unquotedValueEnd(text, index)

    return index
  }

  return readQuotedAttribute(text, index, quote, {
    attributeStart,
    attributeName,
    attributes,
  })
}

function readQuotedAttribute(
  text: string,
  offset: number,
  quote: string,
  fields: {
    attributeStart: number
    attributeName: string
    attributes: StaticAttribute[]
  },
) {
  let index = offset
  const { attributeStart, attributeName, attributes } = fields
  const valueStart = ++index

  while (index < text.length && text[index] !== quote) {
    index += text[index] === '\\' ? 2 : 1
  }

  if (index >= text.length) {
    return text.length
  }

  attributes.push({
    end: index + 1,
    name: attributeName,
    start: attributeStart,
    valueEnd: index,
    valueStart,
  })

  return index + 1
}

function skipExpression(text: string, index: number, languageId: string) {
  const char = text[index]

  if (startsInterpolation(languageId, text, index)) {
    return findHostExpressionEnd(text, index, 'moustache')
  }

  if (startsExpression(languageId, char)) {
    return findHostExpressionEnd(text, index, 'balanced')
  }

  return undefined
}

function tagNameEnd(text: string, start: number) {
  let index = start

  while (index < text.length && /[-\w:]/u.test(text[index])) {
    index++
  }

  return index
}

function unquotedValueEnd(text: string, start: number) {
  let index = start

  while (index < text.length && /[^\s>]/u.test(text[index])) {
    index++
  }

  return index
}
