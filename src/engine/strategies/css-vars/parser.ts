import { parseCssDeclarationValue } from '../../../shared/css/declaration'
import type { ColorSourceRange } from '../../definition/types'

/**
 * Custom property declaration for one member of a rule's selector list.
 */
export interface CssVarDeclaration {
  /**
   * Enclosing at-rule preludes ordered from outermost to innermost.
   */
  readonly atRuleContext: readonly string[]

  /**
   * Custom property identifier including the leading double hyphen.
   */
  readonly name: string

  /**
   * Trimmed expression with any terminal priority annotation removed.
   */
  readonly value: string

  /**
   * Selector list member assigned to this copy of the declaration.
   */
  readonly selector: string

  /**
   * Normalized selector used to check the trusted selector list.
   */
  readonly normalizedSelector: string

  /**
   * All normalized selectors from the original rule, in source order.
   */
  readonly selectorContext: readonly string[]

  /**
   * Cascade tie-breaker for declarations with the same context and priority.
   */
  readonly sourceOrder: number

  /**
   * Path or URI of the stylesheet that declares the property.
   */
  readonly filePath?: string

  /**
   * Optional stylesheet snapshot for reference locations and navigation.
   */
  readonly sourceText?: string

  /**
   * Whether the declaration has a terminal !important annotation.
   */
  readonly isImportant: boolean

  /**
   * Whether the normalized selector occurs in the trusted selector list.
   */
  readonly isTrusted: boolean

  /**
   * Document range of the property name, excluding the colon.
   */
  readonly nameRange: ColorSourceRange

  /**
   * Document span of the trimmed expression without the priority annotation.
   */
  readonly valueRange: ColorSourceRange
}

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
 * Source identity and parsing rules for collecting custom properties.
 */
export interface CollectCssVarDeclarationOptions {
  /**
   * Path or URI to attach to declarations for navigation.
   */
  readonly filePath?: string

  /**
   * Selectors allowed to supply cross-file variable values.
   */
  readonly trustedSelectors: readonly string[]

  /**
   * Attach the original stylesheet snapshot to each declaration.
   * @default false
   */
  readonly includeSourceText?: boolean

  /**
   * Initial cascade order when continuing a scan across stylesheets.
   * @default 0
   */
  readonly sourceOrderOffset?: number

  /**
   * Collect properties outside selector blocks under a synthetic selector.
   * @default false
   */
  readonly includeTopLevelDeclarations?: boolean

  /**
   * Selector assigned to top-level properties when collection is enabled.
   * @default ':root'
   */
  readonly topLevelSelector?: string
}

/**
 * Complete custom property identifier supported by the declaration scanner.
 */
const CSS_VAR_NAME_REGEX = /^--[-\w]+$/u

/**
 * State used to split a selector list only at top-level commas.
 */
interface CssSelectorListScanState {
  /**
   * Text accumulated for the current selector.
   */
  current: string

  /**
   * Active string delimiter, absent outside quoted text.
   */
  quote: '"' | "'" | undefined

  /**
   * Whether the preceding backslash escapes the next character.
   */
  isEscaped: boolean

  /**
   * Unclosed square brackets around attribute selectors.
   */
  bracketDepth: number

  /**
   * Unclosed parentheses around selector function arguments.
   */
  parenDepth: number

  /**
   * Completed selector list members in source order.
   */
  selectors: string[]
}

/**
 * Normalize a CSS selector for stable comparison.
 *
 * @param selector - Raw selector text
 * @returns Selector with comments removed and whitespace collapsed
 */
export function normalizeCssSelector(selector: string): string {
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
  const state: CssSelectorListScanState = {
    current: '',
    quote: undefined,
    isEscaped: false,
    bracketDepth: 0,
    parenDepth: 0,
    selectors: [],
  }

  for (let index = 0; index < selector.length; index++) {
    const char = selector[index]

    if (appendQuotedSelectorChar(state, char)) {
      continue
    }

    const commentEnd = findCssCommentEnd(selector, index)
    if (commentEnd !== index) {
      index = commentEnd
      state.current += ' '
      continue
    }

    if (openSelectorQuote(state, char)) {
      continue
    }

    updateSelectorNestingDepth(state, char)

    if (isTopLevelSelectorSeparator(state, char)) {
      commitSelectorItem(state)
      continue
    }

    state.current += char
  }

  commitSelectorItem(state)

  return state.selectors
}

/**
 * Append a character while inside a quoted selector segment.
 *
 * @param state - Mutable selector-list scan state
 * @param char - Current character to process
 * @returns Whether the character was handled as part of a quoted segment
 */
function appendQuotedSelectorChar(
  state: CssSelectorListScanState,
  char: string,
): boolean {
  if (!state.quote) {
    return false
  }

  state.current += char

  if (state.isEscaped) {
    state.isEscaped = false
    return true
  }

  if (char === '\\') {
    state.isEscaped = true
    return true
  }

  if (char === state.quote) {
    state.quote = undefined
  }

  return true
}

/**
 * Find the end of a CSS block comment at the current offset.
 *
 * @param text - Selector source text
 * @param start - Current scan offset
 * @returns Offset of the comment end, or the original offset when no comment starts
 */
function findCssCommentEnd(text: string, start: number): number {
  if (text[start] !== '/' || text[start + 1] !== '*') {
    return start
  }

  const end = text.indexOf('*/', start + 2)
  return end === -1 ? text.length : end + 1
}

/**
 * Open a quoted selector segment when the current character starts one.
 *
 * @param state - Mutable selector-list scan state
 * @param char - Current character to process
 * @returns Whether the current character opened a quote
 */
function openSelectorQuote(
  state: CssSelectorListScanState,
  char: string,
): boolean {
  if (char !== '"' && char !== "'") {
    return false
  }

  state.quote = char
  state.current += char

  return true
}

/**
 * Update bracket and parenthesis nesting depth for selector parsing.
 *
 * @param state - Mutable selector-list scan state
 * @param char - Current character to process
 */
function updateSelectorNestingDepth(
  state: CssSelectorListScanState,
  char: string,
): void {
  if (char === '[') {
    state.bracketDepth++
  }
  if (char === ']' && state.bracketDepth > 0) {
    state.bracketDepth--
  }
  if (char === '(') {
    state.parenDepth++
  }
  if (char === ')' && state.parenDepth > 0) {
    state.parenDepth--
  }
}

/**
 * Check whether a comma separates selector-list items at top level.
 *
 * @param state - Current selector-list scan state
 * @param char - Current character to process
 * @returns Whether the current comma is outside brackets and parentheses
 */
function isTopLevelSelectorSeparator(
  state: CssSelectorListScanState,
  char: string,
): boolean {
  return char === ',' && state.bracketDepth === 0 && state.parenDepth === 0
}

/**
 * Commit the current selector item into the scan result.
 *
 * @param state - Mutable selector-list scan state
 */
function commitSelectorItem(state: CssSelectorListScanState): void {
  const normalized = normalizeCssSelector(state.current)

  if (normalized) {
    state.selectors.push(normalized)
  }

  state.current = ''
}

/**
 * Collect CSS custom property declarations from stylesheet text.
 *
 * @param text - Stylesheet source text
 * @param options - Parser options controlling source metadata and trust
 * @returns Declarations with selector, at-rule, and source-order metadata
 */
export function collectCssVarDeclarations(
  text: string,
  options: CollectCssVarDeclarationOptions,
): CssVarDeclaration[] {
  if (!text.includes('--')) {
    return []
  }
  const declarations: CssVarDeclaration[] = []
  let sourceOrder = options.sourceOrderOffset ?? 0
  const trustedSelectors = new Set(
    options.trustedSelectors.map(normalizeCssSelector),
  )
  const topLevelSelector = normalizeCssSelector(
    options.topLevelSelector ?? ':root',
  )

  function pushDeclaration(
    declaration: Pick<
      CssVarDeclaration,
      'isImportant' | 'name' | 'nameRange' | 'value' | 'valueRange'
    >,
    normalizedSelector: string,
    selectorContext: readonly string[],
    atRuleContext: readonly string[],
  ): void {
    declarations.push({
      ...declaration,
      atRuleContext: [...atRuleContext],
      selector: normalizedSelector,
      normalizedSelector,
      selectorContext: [...selectorContext],
      sourceOrder,
      filePath: options.filePath,
      ...(options.includeSourceText ? { sourceText: text } : {}),
      isTrusted: trustedSelectors.has(normalizedSelector),
    })
    sourceOrder++
  }

  function collectTopLevelDeclarations(
    segment: string,
    segmentStart: number,
    atRuleContext: readonly string[],
  ): void {
    if (!options.includeTopLevelDeclarations || !topLevelSelector) {
      return
    }

    for (const declaration of scanCssVarDeclarations(segment, segmentStart)) {
      pushDeclaration(
        declaration,
        topLevelSelector,
        [topLevelSelector],
        atRuleContext,
      )
    }
  }

  function collectRuleDeclarations(
    body: string,
    bodyStart: number,
    prelude: string,
    atRuleContext: readonly string[],
  ): void {
    const declarationsInRule = scanCssVarDeclarations(body, bodyStart)
    if (declarationsInRule.length === 0) {
      return
    }
    const selectorItems = splitCssSelectorList(prelude)

    for (const declaration of declarationsInRule) {
      for (const normalizedSelector of selectorItems) {
        pushDeclaration(
          declaration,
          normalizedSelector,
          selectorItems,
          atRuleContext,
        )
      }
    }
  }

  function walkRange(
    start: number,
    end: number,
    atRuleContext: readonly string[] = [],
  ): void {
    let blockStart = start

    while (blockStart < end) {
      const openBrace = findNextOpenBrace(text, blockStart, end)
      if (openBrace === -1) {
        collectTopLevelDeclarations(
          text.slice(blockStart, end),
          blockStart,
          atRuleContext,
        )
        return
      }

      const closeBrace = findMatchingCloseBrace(text, openBrace, end)
      if (closeBrace === -1) {
        collectTopLevelDeclarations(
          text.slice(blockStart, end),
          blockStart,
          atRuleContext,
        )
        return
      }

      collectTopLevelDeclarations(
        text.slice(blockStart, openBrace),
        blockStart,
        atRuleContext,
      )

      const prelude = normalizeCssSelector(
        getCssPrelude(text.slice(blockStart, openBrace)),
      )
      const bodyStart = openBrace + 1
      const body = text.slice(bodyStart, closeBrace)

      if (prelude) {
        if (prelude.startsWith('@')) {
          walkRange(bodyStart, closeBrace, [...atRuleContext, prelude])
        } else {
          collectRuleDeclarations(body, bodyStart, prelude, atRuleContext)
        }
      }

      blockStart = closeBrace + 1
    }
  }

  walkRange(0, text.length)

  return declarations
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
): void {
  const stack: CssSourceContext[] = []
  let context = createCssSourceContext('', [], [])
  let statementStart = 0
  let quote: '"' | "'" | undefined
  let isEscaped = false
  let parenDepth = 0

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    const next = text[index + 1]

    if (quote) {
      if (isEscaped) {
        isEscaped = false
      } else if (char === '\\') {
        isEscaped = true
      } else if (char === quote) {
        quote = undefined
      }
      continue
    }

    if (char === '/' && next === '*') {
      const close = text.indexOf('*/', index + 2)
      index = close === -1 ? text.length : close + 1
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      continue
    }

    visit(index, context)

    if (char === '(') {
      parenDepth++
      continue
    }
    if (char === ')' && parenDepth > 0) {
      parenDepth--
      continue
    }
    if (parenDepth > 0) {
      continue
    }

    if (char === '{') {
      const prelude = normalizeCssSelector(text.slice(statementStart, index))
      stack.push(context)
      context = prelude.startsWith('@')
        ? createCssSourceContext(
            context.normalizedSelector,
            context.selectorContext,
            [...context.atRuleContext, prelude],
          )
        : createCssSourceContext(
            prelude,
            splitCssSelectorList(prelude),
            context.atRuleContext,
          )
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
 * Scan a rule body or declaration segment for custom property declarations.
 *
 * @param body - CSS declaration text
 * @param bodyStart - Document offset corresponding to the start of the body
 * @returns Parsed custom property name/value pairs
 */
function scanCssVarDeclarations(
  body: string,
  bodyStart: number,
): Pick<
  CssVarDeclaration,
  'isImportant' | 'name' | 'nameRange' | 'value' | 'valueRange'
>[] {
  const declarations: Pick<
    CssVarDeclaration,
    'isImportant' | 'name' | 'nameRange' | 'value' | 'valueRange'
  >[] = []
  let current = ''
  let currentStart = 0
  let quote: '"' | "'" | undefined
  let isEscaped = false
  let parenDepth = 0
  let blockDepth = 0

  function commit(): void {
    if (blockDepth > 0) {
      current = ''
      return
    }

    const colonIndex = current.indexOf(':')
    if (colonIndex === -1) {
      current = ''
      return
    }

    const rawName = current.slice(0, colonIndex)
    const rawValue = current.slice(colonIndex + 1)
    const name = rawName.trim()
    const { isImportant, value } = parseCssDeclarationValue(rawValue)

    if (CSS_VAR_NAME_REGEX.test(name) && value) {
      const nameStart = currentStart + rawName.indexOf(name)
      const valueStart = currentStart + colonIndex + 1 + rawValue.indexOf(value)
      declarations.push({
        isImportant,
        name,
        value,
        nameRange: {
          start: bodyStart + nameStart,
          end: bodyStart + nameStart + name.length,
        },
        valueRange: {
          start: bodyStart + valueStart,
          end: bodyStart + valueStart + value.length,
        },
      })
    }

    current = ''
  }

  for (let index = 0; index < body.length; index++) {
    const char = body[index]
    const next = body[index + 1]

    if (quote) {
      current += char
      if (isEscaped) {
        isEscaped = false
        continue
      }
      if (char === '\\') {
        isEscaped = true
        continue
      }
      if (char === quote) {
        quote = undefined
      }

      continue
    }

    if (char === '/' && next === '*') {
      const end = body.indexOf('*/', index + 2)
      const commentEnd = end === -1 ? body.length : end + 2
      current += ' '.repeat(commentEnd - index)
      index = commentEnd - 1
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }

    if (char === '{') {
      blockDepth++
      current = ''
      currentStart = index + 1
      continue
    }

    if (char === '}') {
      if (blockDepth > 0) {
        blockDepth--
        current = ''
        currentStart = index + 1
      }
      continue
    }

    if (blockDepth > 0) {
      continue
    }

    if (char === '(') {
      parenDepth++
    } else if (char === ')' && parenDepth > 0) {
      parenDepth--
    }

    if (char === ';' && parenDepth === 0) {
      commit()
      currentStart = index + 1
      continue
    }

    current += char
  }

  commit()

  return declarations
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

/**
 * Extract the selector or at-rule prelude before a block.
 *
 * @param text - Text before an opening brace
 * @returns Prelude text after the last top-level declaration terminator
 */
function getCssPrelude(text: string): string {
  let quote: '"' | "'" | undefined
  let isEscaped = false
  let parenDepth = 0
  let bracketDepth = 0
  let preludeStart = 0

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    const next = text[index + 1]

    if (quote) {
      if (isEscaped) {
        isEscaped = false
        continue
      }
      if (char === '\\') {
        isEscaped = true
        continue
      }
      if (char === quote) {
        quote = undefined
      }

      continue
    }

    if (char === '/' && next === '*') {
      const close = text.indexOf('*/', index + 2)
      index = close === -1 ? text.length : close + 1
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      continue
    }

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

    if (char === ';' && parenDepth === 0 && bracketDepth === 0) {
      preludeStart = index + 1
    }
  }

  return text.slice(preludeStart)
}

/**
 * Find the next structural opening brace outside strings and comments.
 *
 * @param text - Source text
 * @param start - Start offset
 * @param end - End offset
 * @returns Offset of the next opening brace, or -1
 */
function findNextOpenBrace(text: string, start: number, end: number): number {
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
function findMatchingCloseBrace(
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
  let quote: '"' | "'" | undefined
  let isEscaped = false

  for (let index = start; index < end; index++) {
    const char = text[index]
    const next = text[index + 1]

    if (quote) {
      if (isEscaped) {
        isEscaped = false
        continue
      }
      if (char === '\\') {
        isEscaped = true
        continue
      }
      if (char === quote) {
        quote = undefined
      }

      continue
    }

    if (char === '/' && next === '*') {
      const close = text.indexOf('*/', index + 2)
      index = close === -1 ? end : close + 1
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      continue
    }

    if (targets.includes(char)) {
      return index
    }
  }

  return -1
}
