import { parseCssDeclarationValue } from '../../../shared/css/declaration'
import type { CssVarDeclaration } from '../css-vars/parser'
import type {
  ThemeBlock,
  TailwindThemeDeclaration,
  ScanBoundary,
} from './parser'

/**
 * Theme property names including the global and color namespace wildcards.
 */
const CUSTOM_PROPERTY_NAME_REGEX = /^--(?:\*|color-\*|[-\w]+)$/u

/**
 * Collect custom property declarations and ranges from a theme block.
 */
export function scanThemeDeclarations(
  text: string,
  block: ThemeBlock,
  filePath?: string,
): TailwindThemeDeclaration[] {
  const {
    commit,
    declarations,
  }: {
    commit: (end: number) => void
    declarations: TailwindThemeDeclaration[]
  } = createDeclarationCollector(block, text, filePath)

  commit(block.bodyEnd)

  return declarations
}

function createDeclarationCollector(
  block: ThemeBlock,
  text: string,
  filePath: string | undefined,
) {
  const declarations: TailwindThemeDeclaration[] = []
  let segmentStart = block.bodyStart
  let colon: number | undefined
  let cursor = block.bodyStart
  let parenDepth = 0

  const commit = (end: number) => {
    if (colon === undefined) {
      segmentStart = end + 1

      return
    }

    const declaration = readDeclaration(text, block, filePath, {
      segmentStart,
      colon,
      end,
    })

    if (declaration) {
      declarations.push(declaration)
    }

    segmentStart = end + 1
    colon = undefined
  }

  while (cursor < block.bodyEnd) {
    const next = skipCommentOrString(text, cursor)

    if (next !== cursor) {
      cursor = next
      continue
    }

    const char = text[cursor]

    if (char === '(') {
      parenDepth++
    } else if (char === ')') {
      parenDepth = Math.max(0, parenDepth - 1)
    } else if (parenDepth !== 0) {
      cursor++
      continue
    } else if (char === '{') {
      cursor = skipNestedBlock(text, cursor, block.bodyEnd)
      segmentStart = cursor
      colon = undefined
      continue
    } else if (char === ':') {
      colon ??= cursor
    } else if (char === ';') {
      commit(cursor)
    }

    cursor++
  }

  return {
    commit,
    declarations,
  }
}

/**
 * Restore original value text without reintroducing the priority annotation.
 */
export function restoreCustomPropertyValue(
  text: string,
  declaration: CssVarDeclaration,
): CssVarDeclaration {
  let colon = declaration.nameRange.end

  while (colon < text.length) {
    const next = skipCommentOrString(text, colon)

    if (next !== colon) {
      colon = next
      continue
    }

    if (text[colon] === ':') {
      break
    }

    colon++
  }

  if (text[colon] !== ':') {
    return declaration
  }

  const end = findDeclarationValueEnd(text, colon + 1)
  let valueStart = colon + 1
  let valueEnd = end

  while (valueStart < valueEnd && /\s/u.test(text[valueStart])) {
    valueStart++
  }

  while (valueEnd > valueStart && /\s/u.test(text[valueEnd - 1])) {
    valueEnd--
  }

  const parsedValue = parseCssDeclarationValue(text.slice(valueStart, valueEnd))

  return {
    ...declaration,
    ...parsedValue,
    valueRange: {
      start: valueStart,
      end: valueStart + parsedValue.value.length,
    },
  }
}

/**
 * Find a declaration terminator outside parentheses, comments, and strings.
 */
function findDeclarationValueEnd(text: string, start: number): number {
  let parenDepth = 0

  for (let cursor = start; cursor < text.length; cursor++) {
    const next = skipCommentOrString(text, cursor)

    if (next !== cursor) {
      cursor = next - 1
      continue
    }

    const char = text[cursor]

    if (char === '(') {
      parenDepth++
    } else if (char === ')') {
      parenDepth = Math.max(0, parenDepth - 1)
    } else if (parenDepth === 0 && (char === ';' || char === '}')) {
      return cursor
    }
  }

  return text.length
}

/**
 * Find the next CSS statement or block boundary outside nested syntax.
 */
export function findTopLevelBoundary(
  text: string,
  start: number,
): ScanBoundary {
  let parenDepth = 0

  for (let cursor = start; cursor < text.length; cursor++) {
    const next = skipCommentOrString(text, cursor)

    if (next !== cursor) {
      cursor = next - 1
      continue
    }

    const char = text[cursor]

    if (char === '(') {
      parenDepth++
    } else if (char === ')') {
      parenDepth = Math.max(0, parenDepth - 1)
    } else if (parenDepth !== 0) {
      continue
    } else if (char === '{') {
      return {
        kind: 'block',
        offset: cursor,
      }
    } else if (char === ';') {
      return {
        kind: 'statement',
        offset: cursor,
      }
    }
  }

  return {
    kind: 'unterminated',
    offset: text.length,
  }
}

/**
 * Find a matching closing brace while skipping comments and strings.
 */
export function findMatchingBrace(text: string, open: number): number {
  let depth = 1

  for (let cursor = open + 1; cursor < text.length; cursor++) {
    const next = skipCommentOrString(text, cursor)

    if (next !== cursor) {
      cursor = next - 1
      continue
    }

    if (text[cursor] === '{') {
      depth++
    } else if (text[cursor] === '}' && --depth === 0) {
      return cursor
    }
  }

  return -1
}

/**
 * Skip CSS whitespace and block comments.
 */
export function skipCssTrivia(text: string, start: number): number {
  let cursor = start

  while (cursor < text.length) {
    if (/\s/u.test(text[cursor])) {
      cursor++
      continue
    }

    if (text[cursor] === '/' && text[cursor + 1] === '*') {
      const end = text.indexOf('*/', cursor + 2)

      cursor = end === -1 ? text.length : end + 2
      continue
    }

    break
  }

  return cursor
}

/**
 * Skip one CSS comment or quoted string at the current offset.
 */
function skipCommentOrString(text: string, start: number): number {
  if (text[start] === '/' && text[start + 1] === '*') {
    const end = text.indexOf('*/', start + 2)

    return end === -1 ? text.length : end + 2
  }

  const quote = text[start]

  if (quote !== '"' && quote !== "'") {
    return start
  }

  for (let cursor = start + 1; cursor < text.length; cursor++) {
    if (text[cursor] === '\\') {
      cursor++
    } else if (text[cursor] === quote) {
      return cursor + 1
    }
  }

  return text.length
}

/**
 * Replace CSS block comments with spaces.
 */
export function stripComments(value: string): string {
  return value.replaceAll(/\/\*[\s\S]*?\*\//gu, ' ')
}

function readDeclaration(
  text: string,
  block: ThemeBlock,
  filePath: string | undefined,
  {
    segmentStart,
    colon,
    end,
  }: { segmentStart: number; colon: number; end: number },
) {
  const rawName = text.slice(segmentStart, colon)
  const rawValue = text.slice(colon + 1, end)
  const name = stripComments(rawName).trim()
  const value = rawValue.trim()

  if (!CUSTOM_PROPERTY_NAME_REGEX.test(name) || !value) {
    return undefined
  }

  const nameOffset = skipCssTrivia(rawName, 0)
  const valueOffset = rawValue.indexOf(value)
  const nameStart = segmentStart + nameOffset
  const valueStart = colon + 1 + valueOffset
  const nameRange = { start: nameStart, end: nameStart + name.length }
  const valueRange = { start: valueStart, end: valueStart + value.length }

  return {
    filePath,
    inline: block.inline,
    name,
    nameRange,
    range: { start: nameRange.start, end: valueRange.end },
    static: block.static,
    value,
    valueRange,
  }
}

function skipNestedBlock(text: string, cursor: number, end: number) {
  const close = findMatchingBrace(text, cursor)

  return close === -1 ? end : close + 1
}
