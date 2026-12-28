import { nextCssIndex } from '../../../shared/css/syntax'
import type { ColorSourceRange } from '../../definition/types'
import { type CssSourceContext, walkCssCode } from './parser'

/**
 * A parsed var() reference with the context of its containing declaration.
 */
export interface CssVarUsage {
  /**
   * Referenced custom property name including the leading double hyphen.
   */
  readonly name: string

  /**
   * Optional expression after the first top-level comma.
   */
  readonly fallback?: string

  /**
   * Name span inside the call without surrounding whitespace.
   */
  readonly nameRange: ColorSourceRange

  /**
   * Entire var() call including any fallback and closing parenthesis.
   */
  readonly originRange: ColorSourceRange

  /**
   * Selector prelude at the reference site.
   */
  readonly selector: string

  /**
   * Normalized selector text for the enclosing rule.
   */
  readonly normalizedSelector: string

  /**
   * Full selector list used to match a declaration in the same rule context.
   */
  readonly selectorContext: readonly string[]

  /**
   * Enclosing at-rule preludes at the point of use.
   */
  readonly atRuleContext: readonly string[]
}

/**
 * Quickly skip documents and nested values without a possible var() call.
 */
export const CSS_VAR_CALL_REGEX = /var\s*\(/iu

/**
 * Selector and at-rule information passed between recursive lookups.
 */
export type CssVarSourceContext = Pick<
  CssSourceContext,
  'atRuleContext' | 'normalizedSelector' | 'selectorContext'
>

/**
 * Get the usage when a value is exactly one `var(...)` alias.
 *
 * @param value - Normalized value text
 * @param usages - Parsed variable usages in the value
 * @returns The exact alias usage, or null when the value is composite
 */
export function getExactCssVarAlias(
  value: string,
  usages: readonly CssVarUsage[],
): CssVarUsage | null {
  if (usages.length !== 1) {
    return null
  }

  const usage = usages[0]

  if (value.slice(0, usage.originRange.start).trim()) {
    return null
  }

  if (value.slice(usage.originRange.end).trim()) {
    return null
  }

  return usage
}

/**
 * Check whether a `var(...)` usage inside a custom property should be skipped.
 *
 * @param text - Full document text
 * @param usage - Parsed variable usage
 * @param declarationStart - Offset of the preceding delimiter, or -1 at the
 *   start of the document
 * @returns Whether the usage belongs to an unsupported `--name:` value
 */
export function isSkippedCssCustomPropertyValueUsage(
  text: string,
  usage: CssVarUsage,
  declarationStart: number,
): boolean {
  const declarationPrefix = text.slice(
    declarationStart + 1,
    usage.originRange.start,
  )
  const colonIndex = declarationPrefix.indexOf(':')

  if (colonIndex === -1) {
    return false
  }

  const propertyName = declarationPrefix.slice(0, colonIndex).trim()

  if (!/^--[-\w]+$/u.test(propertyName)) {
    return false
  }

  if (usage.fallback !== undefined) {
    return true
  }

  const declarationEnd = findCssDeclarationEnd(text, usage.originRange.end)
  const valueBeforeUsage = declarationPrefix.slice(colonIndex + 1)
  const valueAfterUsage = text.slice(usage.originRange.end, declarationEnd)

  return hasCssValueText(valueBeforeUsage) || hasCssValueText(valueAfterUsage)
}

/**
 * Check whether a CSS value segment contains non-ignored text.
 *
 * @param value - CSS value segment before or after a `var(...)` usage
 * @returns Whether meaningful value text remains
 */
function hasCssValueText(value: string): boolean {
  return Boolean(
    value
      .replaceAll(/\/\*[\s\S]*?\*\//gu, ' ')
      .replaceAll(/!important\b/gu, ' ')
      .trim(),
  )
}

/**
 * Find the end offset of the declaration containing a value usage.
 *
 * @param text - Full document text
 * @param start - Offset after the usage
 * @returns Offset of the declaration end marker, or text length
 */
function findCssDeclarationEnd(text: string, start: number): number {
  let parenDepth = 0

  for (
    let index = nextCssIndex(text, start, text.length);
    index < text.length;
    index = nextCssIndex(text, index + 1, text.length)
  ) {
    const char = text[index]

    if (char === '(') {
      parenDepth++
      continue
    }

    if (char === ')' && parenDepth > 0) {
      parenDepth--
      continue
    }

    if (parenDepth === 0 && (char === ';' || char === '}')) {
      return index
    }
  }

  return text.length
}

/**
 * Find parseable CSS `var(...)` usages in text.
 *
 * @param text - Text to scan
 * @returns Parsed variable usages with source offsets
 */
export function findCssVarUsages(text: string): CssVarUsage[] {
  if (!CSS_VAR_CALL_REGEX.test(text)) {
    return []
  }

  const usages: CssVarUsage[] = []
  const pendingCalls = new Map<number, PendingCall>()
  const parenStack: (OpenCall | undefined)[] = []

  walkCssCode(text, (index, context) => {
    const char = text[index]

    if (startsVariableCall(char, text, index)) {
      let openParen = index + 'var'.length

      while (/\s/u.test(text[openParen] ?? '')) {
        openParen++
      }

      if (text[openParen] === '(') {
        pendingCalls.set(openParen, { context, varStart: index })
      }
    }

    if (char === '(') {
      const pending = pendingCalls.get(index)

      pendingCalls.delete(index)
      parenStack.push(
        pending && {
          ...pending,
          openParen: index,
        },
      )

      return
    }

    if (char !== ')') {
      return
    }

    const call = parenStack.pop()

    if (!call) {
      return
    }

    const content = text.slice(call.openParen + 1, index)
    const parsed = parseCssVarContent(content)

    if (!parsed) {
      return
    }

    const nameStart = call.openParen + 1 + parsed.nameOffset

    usages.push({
      name: parsed.name,
      fallback: parsed.fallback,
      nameRange: {
        start: nameStart,
        end: nameStart + parsed.name.length,
      },
      originRange: {
        start: call.varStart,
        end: index + 1,
      },
      ...call.context,
    })
  })

  return usages.toSorted(
    (left, right) => left.originRange.start - right.originRange.start,
  )
}

function startsVariableCall(char: string, text: string, index: number) {
  return (
    (char === 'v' || char === 'V') &&
    text.slice(index, index + 'var'.length).toLowerCase() === 'var' &&
    !/[-\w]/u.test(text[index - 1] ?? '')
  )
}

/**
 * Select outermost var() usages from references ordered by source position.
 */
export function getOutermostCssVarUsages(
  usages: readonly CssVarUsage[],
): CssVarUsage[] {
  const outermost: CssVarUsage[] = []
  let outerEnd = -1

  for (const usage of usages) {
    if (usage.originRange.start < outerEnd) {
      continue
    }

    outermost.push(usage)
    outerEnd = usage.originRange.end
  }

  return outermost
}

/**
 * Find the innermost var() usage containing an offset in source order.
 */
export function findInnermostCssVarUsage(
  usages: readonly CssVarUsage[],
  offset: number,
): CssVarUsage | undefined {
  let innermost: CssVarUsage | undefined

  for (const usage of usages) {
    if (usage.originRange.start > offset) {
      break
    }

    if (offset < usage.originRange.end) {
      innermost = usage
    }
  }

  return innermost
}

/**
 * Parse the content inside a CSS `var(...)` call.
 *
 * @param content - Text between the `var(` and matching `)`
 * @returns Parsed variable name and fallback, or null for invalid content
 */
function parseCssVarContent(content: string): {
  readonly name: string
  readonly fallback?: string
  readonly nameOffset: number
} | null {
  const commaIndex = findTopLevelComma(content)
  const nameSegment = commaIndex === -1 ? content : content.slice(0, commaIndex)
  const rawName = nameSegment.trim()

  if (!/^--[-\w]+$/u.test(rawName)) {
    return null
  }

  const fallback =
    commaIndex === -1 ? undefined : content.slice(commaIndex + 1).trim()

  return {
    name: rawName,
    fallback,
    nameOffset: nameSegment.indexOf(rawName),
  }
}

/**
 * Find the first comma at top level in a `var(...)` argument list.
 *
 * @param text - Argument-list text
 * @returns Comma offset, or -1 when no top-level comma exists
 */
function findTopLevelComma(text: string): number {
  let parenDepth = 0

  for (
    let index = nextCssIndex(text, 0, text.length);
    index < text.length;
    index = nextCssIndex(text, index + 1, text.length)
  ) {
    const char = text[index]

    if (char === '(') {
      parenDepth++
      continue
    }

    if (char === ')' && parenDepth > 0) {
      parenDepth--
      continue
    }

    if (char === ',' && parenDepth === 0) {
      return index
    }
  }

  return -1
}

interface PendingCall {
  readonly context: CssSourceContext
  readonly varStart: number
}
interface OpenCall extends PendingCall {
  readonly openParen: number
}
