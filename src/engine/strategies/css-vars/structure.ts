import { nextCssIndex } from '../../../shared/css/syntax'
import { normalizeCssSelector, splitCssSelectorList } from './selectors'

/**
 * Selector and enclosing at-rules in effect at a CSS source position.
 */
export interface CssSourceContext {
  /**
   * Enclosing at-rule preludes in nesting order.
   */
  readonly atRuleContext: readonly string[]

  /**
   * Current selector prelude, empty outside a style rule.
   */
  readonly selector: string

  /**
   * Normalized text of the current selector prelude.
   */
  readonly normalizedSelector: string

  /**
   * Normalized members of the full selector list used for cascade lookup.
   */
  readonly selectorContext: readonly string[]
}

/**
 * Walk executable CSS characters once while maintaining source context.
 * Strings and comments are skipped, and selector/at-rule stacks are shared by
 * consumers that need contextual source metadata.
 *
 * @param text - Stylesheet source text
 * @param visit - Callback for each code character and its enclosing context
 */
export function walkCssCode(
  text: string,
  visit: (index: number, context: CssSourceContext) => void,
) {
  const stack: CssSourceContext[] = []
  let context = createCssSourceContext('', [], [])
  let statementStart = 0
  let parenDepth = 0

  for (
    let index = nextCssIndex(text, 0, text.length);
    index < text.length;
    index = nextCssIndex(text, index + 1, text.length)
  ) {
    const char = text[index]

    visit(index, context)

    if (char === '(') {
      parenDepth++
      continue
    }

    if (char === ')') {
      parenDepth = Math.max(0, parenDepth - 1)
      continue
    }

    if (parenDepth > 0) {
      continue
    }

    if (char === '{') {
      const prelude = normalizeCssSelector(text.slice(statementStart, index))

      stack.push(context)
      context = nestedContext(context, prelude)
      statementStart = index + 1
      continue
    }

    if (char === '}') {
      context = stack.pop() ?? createCssSourceContext('', [], [])
      statementStart = index + 1
      continue
    }

    if (char === ';') {
      statementStart = index + 1
    }
  }
}

/**
 * Snapshot a CSS declaration's selector and enclosing rule contexts.
 */
function createCssSourceContext(
  normalizedSelector: string,
  selectorContext: readonly string[],
  atRuleContext: readonly string[],
): CssSourceContext {
  return {
    selector: normalizedSelector,
    normalizedSelector,
    selectorContext: [...selectorContext],
    atRuleContext: [...atRuleContext],
  }
}

/**
 * Extract the selector or at-rule prelude before a block.
 *
 * @param text - Text before an opening brace
 * @returns Prelude text after the last top-level declaration terminator
 */
export function getCssPrelude(text: string): string {
  const preludeStart = findPreludeStart(text)

  return text.slice(preludeStart)
}

function findPreludeStart(text: string) {
  let parenDepth = 0
  let bracketDepth = 0
  let preludeStart = 0

  for (
    let index = nextCssIndex(text, 0, text.length);
    index < text.length;
    index = nextCssIndex(text, index + 1, text.length)
  ) {
    const char = text[index]

    if (char === '(') {
      parenDepth++
    }

    if (char === ')' && parenDepth > 0) {
      parenDepth--
    }

    if (char === '[') {
      bracketDepth++
    }

    if (char === ']' && bracketDepth > 0) {
      bracketDepth--
    }

    if (endsPrelude(char, parenDepth, bracketDepth)) {
      preludeStart = index + 1
    }
  }

  return preludeStart
}

function endsPrelude(char: string, parenDepth: number, bracketDepth: number) {
  return char === ';' && parenDepth === 0 && bracketDepth === 0
}

/**
 * Find the next structural opening brace outside strings and comments.
 *
 * @param text - Source text
 * @param start - Start offset
 * @param end - End offset
 * @returns Offset of the next opening brace, or -1
 */
export function findNextOpenBrace(
  text: string,
  start: number,
  end: number,
): number {
  return scanCssStructuralChar(text, start, end, '{')
}

/**
 * Find the matching closing brace for an opening brace.
 *
 * @param text - Source text
 * @param openBrace - Offset of the opening brace
 * @param end - End offset for scanning
 * @returns Offset of the matching closing brace, or -1
 */
export function findMatchingCloseBrace(
  text: string,
  openBrace: number,
  end: number,
): number {
  let depth = 1
  let index = openBrace + 1

  while (index < end) {
    const nextBrace = scanCssStructuralChar(text, index, end, '{', '}')

    if (nextBrace === -1) {
      return -1
    }

    if (text[nextBrace] === '{') {
      depth++
    } else {
      depth--

      if (depth === 0) {
        return nextBrace
      }
    }

    index = nextBrace + 1
  }

  return -1
}

/**
 * Scan for structural characters while ignoring strings and comments.
 *
 * @param text - Source text
 * @param start - Start offset
 * @param end - End offset
 * @param targets - Characters to find
 * @returns Offset of the first matching target, or -1
 */
function scanCssStructuralChar(
  text: string,
  start: number,
  end: number,
  ...targets: readonly string[]
): number {
  for (
    let index = nextCssIndex(text, start, end);
    index < end;
    index = nextCssIndex(text, index + 1, end)
  ) {
    const char = text[index]

    if (targets.includes(char)) {
      return index
    }
  }

  return -1
}

function singleSelector(prelude: string) {
  return prelude ? [prelude] : []
}

function nestedContext(context: CssSourceContext, prelude: string) {
  return prelude.startsWith('@')
    ? createCssSourceContext(
        context.normalizedSelector,
        context.selectorContext,
        [...context.atRuleContext, prelude],
      )
    : createCssSourceContext(
        prelude,
        prelude.includes(',')
          ? splitCssSelectorList(prelude)
          : singleSelector(prelude),
        context.atRuleContext,
      )
}
