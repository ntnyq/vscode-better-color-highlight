import { isNonEmptyString } from '../../../shared/guards'
import type { ColorSourceRange } from '../../definition/types'

/**
 * Attribute value with a source range that excludes its surrounding quotes.
 */
interface XmlAttribute extends ColorSourceRange {
  /**
   * Raw attribute text with entity references left intact.
   */
  readonly value: string
}

/**
 * XML element tracked while matching opening and closing tags.
 */
interface XmlElement extends ColorSourceRange {
  /**
   * Tag name including any namespace prefix.
   */
  readonly name: string

  /**
   * Quoted attribute values indexed by their exact names.
   */
  readonly attributes: ReadonlyMap<string, XmlAttribute>

  /**
   * Enclosing element, omitted for the document root.
   */
  readonly parent?: XmlElement

  /**
   * Offset immediately after the opening tag.
   */
  readonly contentStart: number

  /**
   * Start of the closing tag, equal to contentStart for an empty element.
   */
  contentEnd: number

  /**
   * Exclusive end of the closing or self-closing tag.
   */
  end: number

  /**
   * Whether nested elements prevent treating the content as plain text.
   */
  hasChildren: boolean
}

/**
 * Named color declared directly under the resources element of a values file.
 */
export interface AndroidColorDeclaration {
  /**
   * Resource identifier from the name attribute.
   */
  readonly name: string

  /**
   * Trimmed element text, or null when the content includes markup.
   */
  readonly value: string | null

  /**
   * Entire declaration including its XML tags.
   */
  readonly range: ColorSourceRange

  /**
   * Identifier inside the quotes of the name attribute.
   */
  readonly nameRange: ColorSourceRange
}

/**
 * Package-local color reference and its range without surrounding whitespace.
 */
export interface AndroidColorReference extends ColorSourceRange {
  /**
   * Resource identifier following the `@color/` prefix.
   */
  readonly name: string
}

/**
 * Declarations and reference sites collected from one resource XML snapshot.
 */
export interface AndroidResourceDocument {
  /**
   * Color definitions from a values file, empty for other resources.
   */
  readonly declarations: readonly AndroidColorDeclaration[]

  /**
   * Local color references in attributes or plain element content.
   */
  readonly references: readonly AndroidColorReference[]
}

/**
 * Identifier syntax accepted for color resource names.
 */
const RESOURCE_NAME = /^[A-Za-z_]\w*$/u

/**
 * Whole-value reference to a color in the current resource package.
 */
const COLOR_REFERENCE = /^@color\/(?<name>[A-Za-z_]\w*)$/u

/**
 * Maximum total elements accepted in a single XML document.
 */
const MAX_XML_ELEMENTS = 20_000

/**
 * Maximum number of simultaneously open XML elements.
 */
const MAX_XML_DEPTH = 128

/**
 * Parse a bounded XML subset without expanding entities or executing DTDs.
 * Offsets remain UTF-16 positions in the original source. Unsupported or
 * malformed markup rejects the document instead of hiding possible duplicates.
 *
 * @param text - Unmodified XML source used for every range.
 * @param isValuesFile - Require a resources root and collect its color
 *   declarations.
 * @returns Parsed resource sites, or null for unsupported, malformed, or
 *   oversized structures.
 */
export function parseAndroidResourceDocument(
  text: string,
  isValuesFile: boolean,
): AndroidResourceDocument | null {
  const elements = parseXmlElements(text)

  if (!elements || (isValuesFile && elements[0]?.name !== 'resources')) {
    return null
  }

  const declarations: AndroidColorDeclaration[] = []
  const references: AndroidColorReference[] = []

  for (const element of elements) {
    const value = collectElementReferences(element, references, text)

    if (hasEncodedType(isValuesFile, element, elements)) {
      return null
    }

    if (skipElement(isValuesFile, element, elements)) {
      continue
    }

    const name = element.attributes.get('name')

    if (!name || !RESOURCE_NAME.test(name.value)) {
      return null
    }

    declarations.push({
      name: name.value,
      value,
      range: { start: element.start, end: element.end },
      nameRange: { start: name.start, end: name.end },
    })
  }

  return {
    declarations,
    references,
  }
}

function hasEncodedType(
  isValuesFile: boolean,
  element: XmlElement,
  elements: XmlElement[],
) {
  return (
    isValuesFile &&
    element.parent === elements[0] &&
    element.name === 'item' &&
    element.attributes.get('type')?.value.includes('&') === true
  )
}

function skipElement(
  isValuesFile: boolean,
  element: XmlElement,
  elements: XmlElement[],
) {
  return (
    !isValuesFile ||
    element.parent !== elements[0] ||
    (element.name !== 'color' &&
      !(
        element.name === 'item' &&
        element.attributes.get('type')?.value === 'color'
      ))
  )
}

function collectElementReferences(
  element: XmlElement,
  references: AndroidColorReference[],
  text: string,
) {
  for (const [name, attribute] of element.attributes) {
    if (
      name === 'xmlns' ||
      name.startsWith('xmlns:') ||
      name.startsWith('tools:')
    ) {
      continue
    }

    const reference = parseReference(attribute.value, attribute.start)

    if (reference) {
      references.push(reference)
    }
  }

  const content = text.slice(element.contentStart, element.contentEnd)
  const value =
    element.hasChildren || content.includes('<') ? null : content.trim()

  if (isNonEmptyString(value)) {
    const reference = parseReference(content, element.contentStart)

    if (reference) {
      references.push(reference)
    }
  }

  return value
}

/**
 * Recognize only complete, package-local color references.
 *
 * @param value - Complete reference after trimming whitespace.
 * @returns The resource name without the prefix, or null for other values.
 */
export function parseAndroidColorReference(value: string): string | null {
  return value.match(COLOR_REFERENCE)?.groups?.name ?? null
}

/**
 * Locate a complete color reference within untrimmed XML text.
 *
 * @param value - Attribute value or element content.
 * @param start - Document offset of the first untrimmed character.
 * @returns The reference with absolute offsets, or null for other values.
 */
function parseReference(
  value: string,
  initialStart: number,
): AndroidColorReference | null {
  let start = initialStart

  const trimmed = value.trim()
  const name = parseAndroidColorReference(trimmed)

  if (!isNonEmptyString(name)) {
    return null
  }

  start += value.indexOf(trimmed)

  return {
    name,
    start,
    end: start + trimmed.length,
  }
}

/**
 * Scan balanced tags and quoted attributes; comments never become elements.
 */
function parseXmlElements(text: string): XmlElement[] | null {
  const elements: XmlElement[] = []
  const stack: XmlElement[] = []
  let cursor = text.startsWith('\uFEFF') ? 1 : 0

  while (cursor < text.length) {
    const start = text.indexOf('<', cursor)
    const contentEnd = start === -1 ? text.length : start

    if (hasOuterText(stack, text, cursor, contentEnd)) {
      return null
    }

    if (start === -1) {
      break
    }

    const skipped = skipXmlTrivia(text, start, stack.length, elements.length)

    if (skipped === null) {
      return null
    }

    if (skipped !== start) {
      cursor = skipped
      continue
    }

    const tagEnd = findTagEnd(text, start)

    if (tagEnd === -1) {
      return null
    }

    const tag = text.slice(start, tagEnd)

    cursor = tagEnd

    if (!acceptXmlTag(tag, start, stack, elements)) {
      return null
    }
  }

  return completeDocument(stack, elements)
}

function hasOuterText(
  stack: XmlElement[],
  text: string,
  cursor: number,
  contentEnd: number,
) {
  return stack.length === 0 && text.slice(cursor, contentEnd).trim().length > 0
}

function completeDocument(
  stack: XmlElement[],
  elements: XmlElement[],
): XmlElement[] | null {
  return isSecondRoot(stack, elements) ? elements : null
}

/**
 * Scan tag delimiters linearly, including malformed runs of names or quotes.
 */
function findTagEnd(text: string, start: number): number {
  let quote = ''

  for (let index = start + 1; index < text.length; index++) {
    const character = text[index]

    if (character === '<') {
      return -1
    }

    if (quote) {
      if (character === quote) {
        quote = ''
      }
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '>') {
      return index + 1
    }
  }

  return -1
}

/**
 * Collect quoted attributes while preserving their document offsets.
 *
 * @param tag - Complete opening or self-closing tag.
 * @param cursor - Tag-relative offset after the element name.
 * @param start - Document offset of the opening angle bracket.
 * @returns Attributes by name, or null for malformed or duplicate attributes.
 */
function parseAttributes(
  tag: string,
  initialCursor: number,
  start: number,
): Map<string, XmlAttribute> | null {
  let cursor = initialCursor

  const attributes = new Map<string, XmlAttribute>()
  const pattern =
    /\s+(?<name>[A-Za-z_][\w.:-]*)\s*=\s*(?<quoted>"[^"<]*"|'[^'<]*')/uy

  while (!/^\s*\/?>$/u.test(tag.slice(cursor))) {
    pattern.lastIndex = cursor
    const match = pattern.exec(tag)
    const name = match?.groups?.name
    const quoted = match?.groups?.quoted

    if (
      !isNonEmptyString(name) ||
      !isNonEmptyString(quoted) ||
      attributes.has(name)
    ) {
      return null
    }

    const value = quoted.slice(1, -1)
    const valueStart = start + pattern.lastIndex - quoted.length + 1

    attributes.set(name, {
      value,
      start: valueStart,
      end: valueStart + value.length,
    })
    cursor = pattern.lastIndex
  }

  return attributes
}

function skipXmlTrivia(
  text: string,
  start: number,
  depth: number,
  count: number,
) {
  if (text.startsWith('<!--', start)) {
    const end = text.indexOf('-->', start + 4)

    if (end === -1 || text.slice(start + 4, end).includes('--')) {
      return null
    }

    return end + 3
  }

  if (text.startsWith('<![CDATA[', start) && depth > 0) {
    const end = text.indexOf(']]>', start + 9)

    if (end === -1) {
      return null
    }

    return end + 3
  }

  if (isXmlDeclaration(text, start, count, depth)) {
    const end = text.indexOf('?>', start + 6)

    if (end === -1) {
      return null
    }

    return end + 2
  }

  return start
}

function isXmlDeclaration(
  text: string,
  start: number,
  count: number,
  depth: number,
) {
  return text.startsWith('<?xml ', start) && count === 0 && depth === 0
}

function acceptXmlTag(
  tag: string,
  start: number,
  stack: XmlElement[],
  elements: XmlElement[],
) {
  const cursor = start + tag.length

  if (tag.startsWith('</')) {
    return closeXmlElement(tag, start, stack)
  }

  const name = tag.match(/^<(?<name>[A-Za-z_][\w.:-]*)/u)?.groups?.name

  if (!isNonEmptyString(name) || isSecondRoot(stack, elements)) {
    return false
  }

  const attributes = parseAttributes(tag, name.length + 1, start)

  if (!attributes) {
    return false
  }

  const parent = stack.at(-1)

  if (parent) {
    parent.hasChildren = true
  }

  const element: XmlElement = {
    name,
    attributes,
    parent,
    start,
    end: cursor,
    contentStart: cursor,
    contentEnd: cursor,
    hasChildren: false,
  }

  elements.push(element)

  if (!tag.endsWith('/>')) {
    stack.push(element)
  }

  if (exceedsXmlLimits(stack, elements)) {
    return false
  }

  return true
}

function closeXmlElement(tag: string, start: number, stack: XmlElement[]) {
  const name = tag.match(/^<\/(?<name>[A-Za-z_][\w.:-]*)\s*>$/u)?.groups?.name
  const element = stack.pop()

  if (!element || element.name !== name) {
    return false
  }

  element.contentEnd = start
  element.end = start + tag.length

  return true
}

function isSecondRoot(stack: XmlElement[], elements: XmlElement[]) {
  return stack.length === 0 && elements.length > 0
}

function exceedsXmlLimits(stack: XmlElement[], elements: XmlElement[]) {
  return stack.length > MAX_XML_DEPTH || elements.length > MAX_XML_ELEMENTS
}
