/**
 * Split outside balanced brackets and parentheses, respecting escapes.
 */
export function splitTopLevel(
  value: string,
  separator: string,
): string[] | null {
  const segments: string[] = []
  let segmentStart = 0
  let squareDepth = 0
  let parenthesisDepth = 0
  let escaped = false

  for (let index = 0; index < value.length; index++) {
    const char = value[index]

    if (escaped) {
      escaped = false
      continue
    }

    if (char === '\\') {
      escaped = true
    } else if ('[]()'.includes(char)) {
      squareDepth += delimiterChange(char, '[', ']')
      parenthesisDepth += delimiterChange(char, '(', ')')

      if (Math.min(squareDepth, parenthesisDepth) < 0) {
        return null
      }
    } else if (isSeparator(char, separator, squareDepth, parenthesisDepth)) {
      segments.push(value.slice(segmentStart, index))
      segmentStart = index + 1
    }
  }

  if (hasUnclosedDelimiter(escaped, squareDepth, parenthesisDepth)) {
    return null
  }

  segments.push(value.slice(segmentStart))

  return segments
}

function isSeparator(
  char: string,
  separator: string,
  squareDepth: number,
  parenthesisDepth: number,
) {
  return char === separator && squareDepth === 0 && parenthesisDepth === 0
}

function hasUnclosedDelimiter(
  escaped: boolean,
  squareDepth: number,
  parenthesisDepth: number,
) {
  return escaped || squareDepth !== 0 || parenthesisDepth !== 0
}

/**
 * Split into at most two segments outside brackets and parentheses.
 */
export function splitTopLevelOnce(
  value: string,
  separator: string,
): readonly [string, string?] | null {
  const segments = splitTopLevel(value, separator)

  return !segments || segments.length > 2 ? null : [segments[0], segments[1]]
}

function delimiterChange(char: string, open: string, close: string) {
  return Number(char === open) - Number(char === close)
}
