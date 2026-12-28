/**
 * Supported CSS math names at an identifier boundary just before an opening
 * parenthesis.
 */
const MATH_FUNCTION_HEAD_REGEX =
  /(?:^|[^-\w])(?:calc|min|max|clamp|round|mod|rem|abs|sign|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp)$/iu

/**
 * Check increasing candidate offsets for enclosing CSS math arguments.
 * Scan each prefix only once, with constant memory even for unclosed input.
 * Declaration boundaries recover after incomplete calculations while nested
 * parentheses, comments, and quoted invalid operands stay inside the math.
 *
 * @param text - Source snapshot used for every offset query.
 * @returns A stateful predicate that must be called in nondecreasing offset
 *   order.
 */
export function createCssMathContextChecker(
  text: string,
): (offset: number) => boolean {
  let cursor = 0
  let depth = 0
  let mathDepth = 0

  return offset => {
    while (cursor < offset) {
      const char = text[cursor]

      if (startsComment(mathDepth, char, text, cursor)) {
        const end = text.indexOf('*/', cursor + 2)

        cursor = end === -1 ? text.length : end + 2
        continue
      }

      if (startsQuote(mathDepth, char)) {
        const quote = char

        cursor++

        cursor = skipQuotedText(cursor, text, quote)

        cursor += Number(text[cursor] === quote)

        continue
      }

      if (char === '(') {
        depth++

        // The longest supported name is five characters. Include one
        // boundary character so suffixes of long identifiers cannot match.
        if (startsMathFunction(mathDepth, text, cursor)) {
          mathDepth = depth
        }
      } else if (char === ')') {
        if (depth === mathDepth) {
          mathDepth = 0
        }

        depth = Math.max(0, depth - 1)
      } else if (isBoundary(char)) {
        depth = 0
        mathDepth = 0
      }

      cursor++
    }

    return mathDepth > 0
  }
}

function startsMathFunction(mathDepth: number, text: string, cursor: number) {
  return (
    !mathDepth &&
    MATH_FUNCTION_HEAD_REGEX.test(text.slice(Math.max(0, cursor - 6), cursor))
  )
}

function startsQuote(mathDepth: number, char: string) {
  return mathDepth > 0 && (char === '"' || char === "'")
}

function isBoundary(char: string) {
  return char === ';' || char === '{' || char === '}'
}

function startsComment(
  mathDepth: number,
  char: string,
  text: string,
  cursor: number,
) {
  return mathDepth > 0 && char === '/' && text[cursor + 1] === '*'
}

function skipQuotedText(initialCursor: number, text: string, quote: string) {
  let cursor = initialCursor

  while (
    cursor < text.length &&
    text[cursor] !== quote &&
    !/[;{}]/u.test(text[cursor])
  ) {
    cursor += text[cursor] === '\\' ? 2 : 1
  }

  return cursor
}
