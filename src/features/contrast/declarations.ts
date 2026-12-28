import { parseCssDeclarationValue } from '../../shared/css/declaration'
import { nextCssIndex } from '../../shared/css/syntax'
import type { ContrastRange } from './types'

/**
 * Declarations that can alter the rendered colors and invalidate a static
 * contrast check.
 */
const RENDERING_DEPENDENT_PROPERTIES = new Set([
  'all',
  'background',
  'background-blend-mode',
  'background-image',
  'filter',
  'mix-blend-mode',
  'opacity',
])

/**
 * Span of a CSS color value before resolving its expression.
 */
export interface CssCandidate extends ContrastRange {
  /**
   * Identifier of the rule block or inline style containing the value.
   */
  readonly contextKey: string

  /**
   * Whether this declaration has priority over later normal declarations.
   */
  readonly isImportant: boolean
}

/**
 * Winning foreground and background declarations from one CSS context.
 */
export interface CssCandidatePair {
  /**
   * Value span selected for background-color.
   */
  readonly background: CssCandidate

  /**
   * Value span selected for color.
   */
  readonly foreground: CssCandidate
}

/**
 * State for collecting declarations in a single block while scanning nested
 * rules.
 */
interface CssBlockFrame {
  /**
   * Document offset of the opening brace used to identify this block.
   */
  readonly open: number

  /**
   * Number of open parentheses protecting delimiters inside function arguments.
   */
  parenthesisDepth: number

  /**
   * Completed declaration spans belonging directly to this block.
   */
  readonly segments: ContrastRange[]

  /**
   * Offset at which the next declaration segment begins.
   */
  segmentStart: number
}

/**
 * Collect contrast pairs from nested CSS blocks in source order.
 */
export function collectBlockCandidatePairs(
  text: string,
  start: number,
  end: number,
  contextPrefix: string,
): CssCandidatePair[] {
  // A foreground declaration must contain "color", possibly split by comments.
  if (!/color|\/\*/iu.test(text.slice(start, end))) {
    return []
  }

  return scanBlocks(text, start, end, contextPrefix)
}

function scanBlocks(
  text: string,
  start: number,
  end: number,
  contextPrefix: string,
) {
  const pairs: CssCandidatePair[] = []
  const blocks: CssBlockFrame[] = []

  for (
    let index = nextCssIndex(text, start, end);
    index < end;
    index = nextCssIndex(text, index + 1, end)
  ) {
    const char = text[index]
    const currentBlock = blocks.at(-1)

    if (currentBlock) {
      currentBlock.parenthesisDepth = nextDepth(
        currentBlock.parenthesisDepth,
        char,
      )

      if (currentBlock.parenthesisDepth !== 0) {
        continue
      }
    }

    if (char === ';' && currentBlock) {
      currentBlock.segments.push({
        end: index,
        start: currentBlock.segmentStart,
      })
      currentBlock.segmentStart = index + 1
    } else if (char === '{') {
      blocks.push({
        open: index,
        parenthesisDepth: 0,
        segments: [],
        segmentStart: index + 1,
      })
    } else if (char === '}' && currentBlock) {
      const pair = finishBlock(blocks, index, text, contextPrefix)

      if (pair) {
        pairs.push(pair)
      }
    }
  }

  return pairs.toSorted(
    (left, right) => left.foreground.start - right.foreground.start,
  )
}

/**
 * Split a CSS block into top-level declarations and collect a contrast pair.
 */
export function collectDeclarationPair(
  text: string,
  start: number,
  end: number,
  contextKey: string,
): CssCandidatePair | null {
  const segments: ContrastRange[] = []

  collectSegments(start, segments, end, text)

  return collectCandidatePairFromSegments(text, segments, contextKey)
}

function collectSegments(
  start: number,
  segments: ContrastRange[],
  end: number,
  text: string,
) {
  let segmentStart = start
  let parenthesisDepth = 0
  let nestedBlockDepth = 0

  const finishSegment = (segmentEnd: number) => {
    segments.push({ end: segmentEnd, start: segmentStart })
  }

  for (
    let index = nextCssIndex(text, start, end);
    index <= end;
    index = nextCssIndex(text, index + 1, end)
  ) {
    const char = index === end ? ';' : text[index]

    parenthesisDepth = nextDepth(parenthesisDepth, char)

    if (parenthesisDepth !== 0) {
      continue
    }

    if (char === '{') {
      nestedBlockDepth++
    } else if (char === '}') {
      nestedBlockDepth = Math.max(nestedBlockDepth - 1, 0)

      if (nestedBlockDepth === 0) {
        segmentStart = index + 1
      }
    } else if (endsDeclaration(char, parenthesisDepth, nestedBlockDepth)) {
      finishSegment(index)
      segmentStart = index + 1
    }
  }
}

function endsDeclaration(
  char: string,
  parenthesisDepth: number,
  nestedBlockDepth: number,
) {
  return char === ';' && parenthesisDepth === 0 && nestedBlockDepth === 0
}

/**
 * Select cascading color candidates unless rendering-dependent rules intervene.
 */
function collectCandidatePairFromSegments(
  text: string,
  segments: readonly ContrastRange[],
  contextKey: string,
): CssCandidatePair | null {
  let foreground: CssCandidate | undefined
  let background: CssCandidate | undefined
  let isInvalidated = false

  for (const segment of segments) {
    const declaration = parseDeclaration(
      text,
      segment.start,
      segment.end,
      contextKey,
    )

    if (!declaration) {
      continue
    }

    if (declaration.property === 'color' && declaration.candidate) {
      foreground = selectCascadingCandidate(foreground, declaration.candidate)
    } else if (
      declaration.property === 'background-color' &&
      declaration.candidate
    ) {
      background = selectCascadingCandidate(background, declaration.candidate)
    } else if (RENDERING_DEPENDENT_PROPERTIES.has(declaration.property)) {
      isInvalidated = true
    }
  }

  return selectPair(isInvalidated, foreground, background)
}

function selectPair(
  isInvalidated: boolean,
  foreground: CssCandidate | undefined,
  background: CssCandidate | undefined,
): CssCandidatePair | null {
  return !isInvalidated && foreground && background
    ? { background, foreground }
    : null
}

/**
 * Select the later candidate unless an existing important value wins.
 */
function selectCascadingCandidate(
  current: CssCandidate | undefined,
  candidate: CssCandidate,
): CssCandidate {
  if (current?.isImportant === true && !candidate.isImportant) {
    return current
  }

  return candidate
}

/**
 * Parse a declaration and retain a ranged candidate for contrast properties.
 */
function parseDeclaration(
  text: string,
  start: number,
  end: number,
  contextKey: string,
): {
  readonly candidate?: CssCandidate
  readonly property: string
} | null {
  const colon = findPropertyColon(start, end, text)

  if (colon === -1) {
    return null
  }

  const name = text.slice(start, colon)
  const property = propertyName(name)

  if (property !== 'color' && property !== 'background-color') {
    return property ? { property } : null
  }

  let valueStart = colon + 1
  let valueEnd = end

  while (valueStart < valueEnd && /\s/u.test(text[valueStart])) {
    valueStart++
  }

  while (valueEnd > valueStart && /\s/u.test(text[valueEnd - 1])) {
    valueEnd--
  }

  const parsedValue = parseCssDeclarationValue(text.slice(valueStart, valueEnd))

  valueEnd = valueStart + parsedValue.value.length

  if (valueStart >= valueEnd) {
    return null
  }

  return {
    candidate: {
      contextKey,
      end: valueEnd,
      isImportant: parsedValue.isImportant,
      start: valueStart,
    },
    property,
  }
}

function findPropertyColon(start: number, end: number, text: string) {
  let colon = -1
  let parenthesisDepth = 0

  for (
    let index = nextCssIndex(text, start, end);
    index < end;
    index = nextCssIndex(text, index + 1, end)
  ) {
    const char = text[index]

    if (char === '(') {
      parenthesisDepth++
    } else if (char === ')') {
      parenthesisDepth = Math.max(parenthesisDepth - 1, 0)
    } else if (char === ':' && parenthesisDepth === 0) {
      colon = index
      break
    }
  }

  return colon
}

function finishBlock(
  blocks: CssBlockFrame[],
  index: number,
  text: string,
  contextPrefix: string,
) {
  const block = blocks.pop()

  if (!block) {
    return undefined
  }

  block.segments.push({ end: index, start: block.segmentStart })
  const pair = collectCandidatePairFromSegments(
    text,
    block.segments,
    `${contextPrefix}:${block.open}`,
  )

  const parent = blocks.at(-1)

  if (parent) {
    parent.segmentStart = index + 1
  }

  return pair
}

function nextDepth(depth: number, char: string) {
  return Math.max(0, depth + Number(char === '(') - Number(char === ')'))
}

function propertyName(name: string) {
  return (
    name.includes('/*') ? name.replaceAll(/\/\*[\s\S]*?\*\//gu, '') : name
  )
    .trim()
    .toLowerCase()
}
