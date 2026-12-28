import { getNodeValue, parseTree } from 'jsonc-parser'
import type { Node, ParseError } from 'jsonc-parser'
import type {
  DesignTokenEntry,
  DesignTokenRange,
  ParsedDesignTokenDocument,
} from './types'

/**
 * Parse JSON or JSONC into ranged, syntax-independent design token entries.
 *
 * @param text - JSON-family source text
 * @returns Parsed document, or null when syntax is invalid
 */
export function parseJsonDesignTokenDocument(
  text: string,
): ParsedDesignTokenDocument | null {
  const errors: ParseError[] = []
  const rootNode = parseTree(text, errors, {
    allowTrailingComma: true,
    disallowComments: false,
  })

  if (rootNode?.type !== 'object' || errors.length > 0) {
    return null
  }

  const tokens: DesignTokenEntry[] = []

  walkObject(rootNode, {
    path: [],
    inheritedType: undefined,
    definitionRange: undefined,
    tokens,
  })

  return {
    root: getNodeValue(rootNode),
    tokens,
  }
}

/**
 * Walk one token group or token object.
 */
function walkObject(
  node: Node,
  {
    path,
    inheritedType,
    definitionRange,
    tokens,
  }: {
    path: readonly string[]
    inheritedType: string | undefined
    definitionRange: DesignTokenRange | undefined
    tokens: DesignTokenEntry[]
  },
) {
  const explicitType = getStringProperty(node, '$type')
  const effectiveType = explicitType ?? inheritedType
  const valueNode = getPropertyValueNode(node, '$value')
  const referenceNode = getPropertyValueNode(node, '$ref')

  if (valueNode || referenceNode) {
    tokens.push({
      definitionRange,
      path,
      range: getTokenRange(valueNode, referenceNode),
      reference:
        referenceNode?.type === 'string'
          ? readString(referenceNode)
          : undefined,
      type: effectiveType,
      value: valueNode ? getNodeValue(valueNode) : undefined,
    })

    return
  }

  walkProperties(node, path, effectiveType, tokens)
}

function walkProperties(
  node: Node,
  path: readonly string[],
  effectiveType: string | undefined,
  tokens: DesignTokenEntry[],
) {
  for (const property of getObjectProperties(node)) {
    const keyNode = property.children?.at(0)
    const childNode = property.children?.at(1)

    if (!keyNode) {
      continue
    }

    const key: unknown = getNodeValue(keyNode)

    if (
      typeof key !== 'string' ||
      key === '$type' ||
      isMetadataKey(key) ||
      childNode?.type !== 'object'
    ) {
      continue
    }

    walkObject(childNode, {
      path: propertyPath(key, path),
      inheritedType: effectiveType,
      definitionRange: getNodeContentRange(keyNode),
      tokens,
    })
  }
}

function isMetadataKey(key: string): boolean {
  return key.startsWith('$') && key !== '$root'
}

function propertyPath(key: string, path: readonly string[]): readonly string[] {
  return key === '$root' ? path : [...path, key]
}

/**
 * Choose the source expression highlighted for one token.
 */
function getTokenRange(
  valueNode: Node | undefined,
  referenceNode: Node | undefined,
): DesignTokenRange {
  if (referenceNode) {
    return getNodeContentRange(referenceNode)
  }

  if (!valueNode) {
    return {
      start: 0,
      end: 0,
    }
  }

  if (valueNode.type === 'object') {
    const componentsNode = getPropertyValueNode(valueNode, 'components')

    if (componentsNode) {
      return getNodeContentRange(componentsNode)
    }
  }

  return getNodeContentRange(valueNode)
}

/**
 * Return a range excluding JSON string quote delimiters.
 */
function getNodeContentRange(node: Node): DesignTokenRange {
  const delimiterWidth = node.type === 'string' ? 1 : 0

  return {
    start: node.offset + delimiterWidth,
    end: node.offset + node.length - delimiterWidth,
  }
}

/**
 * Read a string-valued object property.
 */
function getStringProperty(node: Node, key: string): string | undefined {
  const valueNode = getPropertyValueNode(node, key)

  return valueNode?.type === 'string' ? readString(valueNode) : undefined
}

/**
 * Find a property value node by key.
 */
function getPropertyValueNode(node: Node, key: string): Node | undefined {
  for (const property of getObjectProperties(node)) {
    const keyNode = property.children?.at(0)
    const valueNode = property.children?.at(1)

    if (keyNode && getNodeValue(keyNode) === key) {
      return valueNode
    }
  }

  return undefined
}

/**
 * Get property child nodes from an object AST node.
 */
function getObjectProperties(node: Node): readonly Node[] {
  return node.children?.filter(child => child.type === 'property') ?? []
}

function readString(node: Node) {
  const value: unknown = getNodeValue(node)

  return typeof value === 'string' ? value : undefined
}
