import { isNonEmptyString } from '../../../shared/guards'

/**
 * Unqualified Dart Color constructor names through the opening parenthesis.
 */
const DART_COLOR_CONSTRUCTOR_HEAD_REGEX =
  /(?<prefix>^|[^\w.])(?<head>Color(?:\.fromARGB|\.fromRGBO|\.from)?\s*\()/gu

/**
 * Complete constructor call paired with its matching closing parenthesis.
 */
export interface DartColorConstructorRange {
  /**
   * Document offset immediately after the closing parenthesis.
   */
  readonly end: number

  /**
   * Original constructor name and whitespace through the opening parenthesis.
   */
  readonly head: string

  /**
   * Document offset of the opening parenthesis.
   */
  readonly openParenthesis: number

  /**
   * Document offset of the first character of Color.
   */
  readonly start: number
}

/**
 * Constructor head awaiting a matching closing parenthesis.
 */
interface DartColorConstructorCandidate {
  /**
   * Matched text from Color through the opening parenthesis.
   */
  readonly head: string

  /**
   * Offset used to associate this candidate with its closing delimiter.
   */
  readonly openParenthesis: number

  /**
   * Document offset excluding the preceding token boundary.
   */
  readonly start: number
}

/**
 * Find balanced Dart color constructor ranges with one structural scan.
 *
 * @param text - Source containing candidate calls, including examples in
 *   strings or comments.
 * @returns Matched constructor spans in source order, excluding incomplete
 *   calls.
 */
export function findDartColorConstructorRanges(
  text: string,
): DartColorConstructorRange[] {
  const candidates = findDartColorConstructorCandidates(text)

  if (candidates.length === 0) {
    return []
  }

  return matchConstructors(candidates, text)
}

function matchConstructors(
  candidates: DartColorConstructorCandidate[],
  text: string,
) {
  const candidatesByOpenParenthesis = new Map(
    candidates.map(candidate => [candidate.openParenthesis, candidate]),
  )
  const endsByOpenParenthesis = new Map<number, number>()
  const codeCandidateOpenParentheses = new Set<number>()
  const openParentheses: number[] = []
  let index = 0

  while (index < text.length) {
    const triviaEnd = skipDartTrivia(text, index)

    if (triviaEnd > index) {
      index = triviaEnd
      continue
    }

    const stringEnd = findDartStringEnd(text, index)

    if (stringEnd !== null) {
      index = stringEnd
      continue
    }

    const character = text[index]

    if (character === '(') {
      openParentheses.push(index)

      if (candidatesByOpenParenthesis.has(index)) {
        codeCandidateOpenParentheses.add(index)
      }
    } else if (character === ')') {
      const openParenthesis = openParentheses.pop()

      if (
        openParenthesis !== undefined &&
        candidatesByOpenParenthesis.has(openParenthesis)
      ) {
        endsByOpenParenthesis.set(openParenthesis, index + 1)
      }
    }

    index++
  }

  const unscopedCandidates = new Set(
    candidates
      .filter(
        candidate =>
          !codeCandidateOpenParentheses.has(candidate.openParenthesis),
      )
      .map(candidate => candidate.openParenthesis),
  )

  if (unscopedCandidates.size > 0) {
    findUnscopedParenthesisEnds(text, unscopedCandidates, endsByOpenParenthesis)
  }

  return candidates.flatMap(candidate => {
    const end = endsByOpenParenthesis.get(candidate.openParenthesis)

    return end === undefined ? [] : [{ ...candidate, end }]
  })
}

/**
 * Record candidate closing parentheses without applying Dart lexical scopes.
 */
function findUnscopedParenthesisEnds(
  text: string,
  candidates: ReadonlySet<number>,
  endsByOpenParenthesis: Map<number, number>,
) {
  const openParentheses: number[] = []

  for (let index = 0; index < text.length; index++) {
    if (text[index] === '(') {
      openParentheses.push(index)
      continue
    }

    if (text[index] !== ')') {
      continue
    }

    const openParenthesis = openParentheses.pop()

    if (openParenthesis !== undefined && candidates.has(openParenthesis)) {
      endsByOpenParenthesis.set(openParenthesis, index + 1)
    }
  }
}

/**
 * Skip Dart whitespace and comments, including nested block comments.
 *
 * @param text - Source containing the trivia.
 * @param start - Offset at which to start scanning.
 * @returns The next non-trivia offset, or the text length at end of input.
 */
export function skipDartTrivia(text: string, start: number): number {
  let index = start

  while (index < text.length) {
    if (/\s/u.test(text[index])) {
      index++
      continue
    }

    const commentEnd = findDartCommentEnd(text, index)

    if (commentEnd === null) {
      break
    }

    index = commentEnd
  }

  return index
}

/**
 * Remove Dart comments while preserving separation between adjacent tokens.
 *
 * @param text - Dart argument text to normalize for literal parsing.
 * @returns Text with each comment replaced by a single space.
 */
export function stripDartComments(text: string): string {
  let result = ''
  let index = 0

  while (index < text.length) {
    const commentEnd = findDartCommentEnd(text, index)

    if (commentEnd === null) {
      result += text[index]
      index++
      continue
    }

    result += ' '
    index = commentEnd
  }

  return result
}

/**
 * Locate supported Dart Color constructor heads and opening parentheses.
 */
function findDartColorConstructorCandidates(
  text: string,
): DartColorConstructorCandidate[] {
  const candidates: DartColorConstructorCandidate[] = []

  for (const match of text.matchAll(DART_COLOR_CONSTRUCTOR_HEAD_REGEX)) {
    const prefix = match.groups?.prefix ?? ''
    const head = match.groups?.head

    if (!isNonEmptyString(head)) {
      continue
    }

    const start = match.index + prefix.length

    candidates.push({
      start,
      head,
      openParenthesis: start + head.lastIndexOf('('),
    })
  }

  return candidates
}

/**
 * Find the end of a Dart line comment or nested block comment.
 */
function findDartCommentEnd(text: string, start: number): number | null {
  if (text[start] !== '/') {
    return null
  }

  if (text[start + 1] === '/') {
    let index = start + 2

    while (insideLine(index, text)) {
      index++
    }

    return index
  }

  if (text[start + 1] !== '*') {
    return null
  }

  let index = start + 2
  let depth = 1

  while (index < text.length && depth > 0) {
    if (startsBlockComment(text, index)) {
      depth++
      index += 2
    } else if (text[index] === '*' && text[index + 1] === '/') {
      depth--
      index += 2
    } else {
      index++
    }
  }

  return index
}

function startsBlockComment(text: string, index: number) {
  return text[index] === '/' && text[index + 1] === '*'
}

function insideLine(index: number, text: string) {
  return index < text.length && text[index] !== '\n' && text[index] !== '\r'
}

/**
 * Find a Dart string's end, accounting for raw and triple-quoted literals.
 */
function findDartStringEnd(text: string, start: number): number | null {
  const quote = text[start]

  if (quote !== "'" && quote !== '"') {
    return null
  }

  const delimiter = text.startsWith(quote.repeat(3), start)
    ? quote.repeat(3)
    : quote
  const rawPrefix = text[start - 1]
  const isRaw = hasRawPrefix(rawPrefix, start, text)
  let index = start + delimiter.length

  while (index < text.length) {
    if (!isRaw && text[index] === '\\') {
      index += 2
      continue
    }

    if (text.startsWith(delimiter, index)) {
      return index + delimiter.length
    }

    if (invalidLineBreak(delimiter, text, index)) {
      return index
    }

    index++
  }

  return text.length
}

function invalidLineBreak(delimiter: string, text: string, index: number) {
  return (
    delimiter.length === 1 && (text[index] === '\n' || text[index] === '\r')
  )
}

function hasRawPrefix(rawPrefix: string, start: number, text: string) {
  return (
    (rawPrefix === 'r' || rawPrefix === 'R') &&
    (start < 2 || !/\w/u.test(text[start - 2]))
  )
}
