/** Return the next unquoted offset. Unclosed comments and strings skip the final boundary. */
export function nextCssIndex(text: string, start: number, end: number) {
  let index = start

  while (index < end) {
    const char = text[index]

    if (char === '/' && text[index + 1] === '*') {
      const close = text.indexOf('*/', index + 2)

      if (close < 0 || close + 1 >= end) {
        return end + 1
      }

      index = close + 2
    } else if (isCssQuote(char)) {
      index = quoteEnd(text, index, end, char) + 1
    } else {
      break
    }
  }

  return index
}

export function quoteEnd(
  text: string,
  start: number,
  end: number,
  quote: string,
) {
  for (let i = start + 1; i < end; i++) {
    if (text[i] === quote) {
      return i
    }

    if (text[i] === '\\') {
      i++
    }
  }

  return end
}

export function isCssQuote(char: string) {
  return char === '"' || char === "'"
}
