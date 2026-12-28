/**
 * Skip an opening Astro frontmatter block, consuming unterminated blocks.
 */
export function findAstroFrontmatterEnd(text: string): number {
  if (!text.startsWith('---')) {
    return 0
  }

  const openingEnd = findNextLineStart(text, 0)

  if (text.slice(0, openingEnd).trim() !== '---') {
    return 0
  }

  let lineStart = openingEnd

  while (lineStart < text.length) {
    const nextLine = findNextLineStart(text, lineStart)

    if (text.slice(lineStart, nextLine).trim() === '---') {
      return nextLine
    }

    lineStart = nextLine
  }

  return text.length
}

/**
 * Find the next line start or the end of the document.
 */
export function findNextLineStart(text: string, start: number): number {
  const newline = text.indexOf('\n', start)

  return newline === -1 ? text.length : newline + 1
}

/**
 * Skip quoted host text while respecting backslash escapes.
 */
export function skipQuotedJsLikeText(
  text: string,
  start: number,
  quote: string,
): number {
  let escaped = false

  for (let index = start + 1; index < text.length; index++) {
    const char = text[index]

    if (escaped) {
      escaped = false
    } else if (char === '\\') {
      escaped = true
    } else if (char === quote) {
      return index + 1
    }
  }

  return text.length
}

/**
 * Skip a regex literal and flags, respecting escapes and character classes.
 */
export function skipRegexLiteral(text: string, start: number): number {
  let escaped = false
  let inCharacterClass = false

  for (let index = start + 1; index < text.length; index++) {
    const char = text[index]

    if (escaped) {
      escaped = false
    } else if (char === '\\') {
      escaped = true
    } else if (char === '[') {
      inCharacterClass = true
    } else if (char === ']' && inCharacterClass) {
      inCharacterClass = false
    } else if (closesRegex(char, inCharacterClass)) {
      let end = index + 1

      end = skipRegexFlags(end, text)

      return end
    } else if (char === '\n' || char === '\r') {
      return text.length
    }
  }

  return text.length
}

function closesRegex(char: string, inCharacterClass: boolean) {
  return char === '/' && !inCharacterClass
}

function skipRegexFlags(initialEnd: number, text: string) {
  let end = initialEnd

  while (end < text.length && /[a-z]/iu.test(text[end])) {
    end++
  }

  return end
}
