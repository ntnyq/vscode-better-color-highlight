/**
 * Split CSS arguments outside parentheses and quoted strings.
 */
export function splitTopLevel(
  source: string,
  separator: ',' | '/' | 'whitespace',
): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: '"' | "'" | null = null
  let escaped = false
  let partStart = 0

  for (let index = 0; index < source.length; index++) {
    const character = source[index]

    if (quote) {
      ;({ escaped, quote } = advanceQuote(escaped, character, quote))

      continue
    }

    if (character === '"' || character === "'") {
      quote = character
    } else if (character === '(') {
      depth++
    } else if (character === ')') {
      depth--
    } else if (isSeparator(depth, separator, character)) {
      if (keepPart(separator, partStart, index)) {
        parts.push(source.slice(partStart, index))
      }

      partStart = index + 1
    }
  }

  if (keepPart(separator, partStart, source.length)) {
    parts.push(source.slice(partStart))
  }

  return parts
}

function keepPart(separator: string, partStart: number, length: number) {
  return separator !== 'whitespace' || partStart < length
}

function isSeparator(depth: number, separator: string, character: string) {
  return (
    depth === 0 &&
    (separator === 'whitespace'
      ? /\s/u.test(character)
      : character === separator)
  )
}

/**
 * Constrain a number to the inclusive minimum and maximum bounds.
 */
export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

export function advanceQuote(
  escaped: boolean,
  character: string,
  quote: "'" | '"',
) {
  return {
    escaped: !escaped && character === '\\',
    quote: !escaped && character === quote ? null : quote,
  }
}
