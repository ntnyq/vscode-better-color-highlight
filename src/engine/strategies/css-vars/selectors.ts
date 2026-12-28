import { isCssQuote, quoteEnd } from '../../../shared/css/syntax'

/**
 * Normalize a CSS selector for stable comparison.
 *
 * @param selector - Raw selector text
 * @returns Selector with comments removed and whitespace collapsed
 */
export function normalizeCssSelector(selector: string): string {
  if (!/[\s/]/u.test(selector)) {
    return selector
  }

  return stripCssComments(selector).replaceAll(/\s+/gu, ' ').trim()
}

/**
 * Split a comma-separated selector list without splitting inside strings,
 * attribute selectors, or function arguments.
 *
 * @param selector - Raw selector list text
 * @returns Normalized selector items
 */
export function splitCssSelectorList(selector: string): string[] {
  const selectors: string[] = []
  let start = 0
  let brackets = 0
  let parentheses = 0
  const commit = (end: number) => {
    const normalized = normalizeCssSelector(selector.slice(start, end))

    if (normalized) {
      selectors.push(normalized)
    }

    start = end + 1
  }

  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]

    if (isCssQuote(char)) {
      i = quoteEnd(selector, i, selector.length, char)
      continue
    }

    if (selector.startsWith('/*', i)) {
      const close = selector.indexOf('*/', i + 2)

      if (close < 0) {
        commit(i)

        return selectors
      }

      i = close + 1
      continue
    }

    if (char === '[') {
      brackets++
    } else if (char === ']') {
      brackets = Math.max(0, brackets - 1)
    } else if (char === '(') {
      parentheses++
    } else if (char === ')') {
      parentheses = Math.max(0, parentheses - 1)
    } else if (separator(char, brackets, parentheses)) {
      commit(i)
    }
  }

  commit(selector.length)

  return selectors
}

/**
 * Remove block comments from CSS text.
 *
 * @param text - CSS text segment
 * @returns Text with comments replaced by spaces
 */
function stripCssComments(text: string): string {
  return text.replaceAll(/\/\*[\s\S]*?\*\//gu, ' ')
}

function separator(char: string, brackets: number, parentheses: number) {
  return char === ',' && brackets === 0 && parentheses === 0
}
