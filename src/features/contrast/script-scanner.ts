import {
  skipQuotedJsLikeText,
  findNextLineStart,
  skipRegexLiteral,
} from './script-literals'

export { findAstroFrontmatterEnd } from './script-literals'
/**
 * Lexical context for skipping JavaScript expressions embedded in markup.
 */
export class JsLikeScanState {
  /**
   * Whether a slash may begin a regular expression at this position.
   */
  canStartRegex = true

  /**
   * Stack identifying control headers and ordinary parenthesized expressions.
   */
  readonly parenthesisContexts: ParenthesisContext[] = []

  /**
   * Control header expected at the next opening parenthesis, or null for an
   * ordinary expression.
   */
  pendingControlParenthesis:
    | 'control'
    | 'for-await-header'
    | 'for-header'
    | null = null

  /**
   * Whether the next identifier follows member access and should be treated as
   * a property name.
   */
  previousSignificantToken: 'member-access' | 'other' = 'other'
  /**
   * Advance over a JavaScript-like token and update regex and delimiter context.
   */
  skipJsLikeToken(text: string, start: number): number {
    const char = text[start]
    const next = text[start + 1] ?? ''

    if (/\s/u.test(char)) {
      return start + 1
    }

    if (isStringQuote(char)) {
      this.pendingControlParenthesis = null
      this.canStartRegex = false
      this.previousSignificantToken = 'other'

      return skipQuotedJsLikeText(text, start, char)
    }

    if (char === '/') {
      return this.scanSlash(text, start)
    }

    if (/[$_a-z]/iu.test(char)) {
      return this.scanIdentifier(text, start)
    }

    if (/\d/u.test(char)) {
      const end = skipNumber(start + 1, text)

      this.pendingControlParenthesis = null
      this.canStartRegex = false
      this.previousSignificantToken = 'other'

      return end
    }

    if (isMemberAccess(char, next)) {
      this.pendingControlParenthesis = null
      this.canStartRegex = false
      this.previousSignificantToken = 'member-access'

      return start + (char === '?' ? 2 : 1)
    }

    return this.scanPunctuation(text, start)
  }
  private readIdentifier(start: number, text: string) {
    let end = start + 1

    while (end < text.length && /[$\w]/u.test(text[end])) {
      end++
    }

    const identifier = text.slice(start, end)
    const isMemberProperty = this.previousSignificantToken === 'member-access'
    const forHeader = getActiveForHeader(this)
    const pendingControlParenthesis = this.pendingControlParenthesis

    this.pendingControlParenthesis = null

    if (
      !isMemberProperty &&
      identifier === 'await' &&
      pendingControlParenthesis === 'for-header'
    ) {
      this.pendingControlParenthesis = 'for-await-header'
    } else if (
      !isMemberProperty &&
      CONTROL_STATEMENT_KEYWORDS.has(identifier)
    ) {
      this.pendingControlParenthesis =
        identifier === 'for' ? 'for-header' : 'control'
    }

    return {
      isMemberProperty,
      identifier,
      forHeader,
      end,
    }
  }
  private scanIdentifier(text: string, start: number): number {
    const { isMemberProperty, identifier, forHeader, end } =
      this.readIdentifier(start, text)

    const isForOfOperator = updateForOperator(
      isMemberProperty,
      identifier,
      forHeader,
    )

    this.canStartRegex =
      (!isMemberProperty && REGEX_PREFIX_KEYWORDS.has(identifier)) ||
      isForOfOperator
    this.previousSignificantToken = 'other'

    return end
  }
  private scanSlash(text: string, start: number): number {
    const char = text[start]
    const next = text[start + 1]

    if (char === '/' && next === '/') {
      return findNextLineStart(text, start)
    }

    if (char === '/' && next === '*') {
      const close = text.indexOf('*/', start + 2)

      return close === -1 ? text.length : close + 2
    }

    if (char === '/' && this.canStartRegex) {
      this.pendingControlParenthesis = null
      this.canStartRegex = false
      this.previousSignificantToken = 'other'

      return skipRegexLiteral(text, start)
    }

    {
      this.pendingControlParenthesis = null
      this.canStartRegex = true
      this.previousSignificantToken = 'other'

      return start + (next === '=' ? 2 : 1)
    }
  }
  private scanPunctuation(text: string, start: number): number {
    const char = text[start]
    const next = text[start + 1]

    if (char === '(') {
      return this.scanOpeningParenthesis(text, start)
    }

    if (char === ')') {
      const context = this.parenthesisContexts.pop()

      this.canStartRegex = context !== undefined && context !== 'normal'
      this.pendingControlParenthesis = null
      this.previousSignificantToken = 'other'

      return start + 1
    }

    if ((char === '+' || char === '-') && next === char) {
      this.pendingControlParenthesis = null
      this.canStartRegex = false
      this.previousSignificantToken = 'other'

      return start + 2
    }

    updateHeader(this, char)
    this.pendingControlParenthesis = null
    this.canStartRegex = !/[)\].}]/u.test(char)
    this.previousSignificantToken = 'other'

    return start + 1
  }
  private scanOpeningParenthesis(text: string, start: number): number {
    const forHeader = getActiveForHeader(this)

    if (forHeader && !forHeader.hasSeparator) {
      forHeader.hasLhsToken = true
    }

    this.parenthesisContexts.push(
      this.pendingControlParenthesis === 'for-header' ||
        this.pendingControlParenthesis === 'for-await-header'
        ? createForHeaderContext()
        : (this.pendingControlParenthesis ?? 'normal'),
    )
    this.pendingControlParenthesis = null
    this.canStartRegex = true
    this.previousSignificantToken = 'other'

    return start + 1
  }
}

/**
 * State for recognizing the contextual of operator inside a for loop header.
 */
interface ForHeaderContext {
  /**
   * Nesting depth of braces and square brackets in the current header.
   */
  delimiterDepth: number

  /**
   * Whether a top-level semicolon has identified a traditional for loop.
   */
  hasClassicSemicolon: boolean

  /**
   * Whether a potential binding has appeared before the iteration operator.
   */
  hasLhsToken: boolean

  /**
   * Whether the top-level of operator has already been consumed.
   */
  hasSeparator: boolean

  /**
   * Discriminator for a loop header on the parenthesis stack.
   */
  readonly kind: 'for-header'
}

/**
 * Meaning of an opening parenthesis used to interpret a slash after its closing
 * delimiter.
 */
type ParenthesisContext = 'control' | 'normal' | ForHeaderContext

/**
 * Declaration keywords that alone do not establish a loop binding.
 */
const FOR_DECLARATION_KEYWORDS = new Set(['const', 'let', 'var'])

/**
 * Keywords introducing a parenthesized control header before a statement.
 */
const CONTROL_STATEMENT_KEYWORDS = new Set([
  'catch',
  'for',
  'if',
  'switch',
  'while',
  'with',
])

/**
 * Keywords after which a slash may start a regular expression literal.
 */
const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
])

/**
 * Skip a balanced or moustache host expression while respecting lexical tokens.
 */
export function findHostExpressionEnd(
  text: string,
  start: number,
  kind: 'balanced' | 'moustache',
): number {
  let index = kind === 'moustache' ? start + 2 : start
  let depth = 0
  const state = new JsLikeScanState()

  for (; index < text.length; index++) {
    const char = text[index]
    const next = text[index + 1] ?? ''

    if (closesMoustache(kind, depth, char, next)) {
      return index + 2
    }

    if (char === '{') {
      recordForHeaderDelimiter(state, char)
      depth++
      state.canStartRegex = true
      state.previousSignificantToken = 'other'
    } else if (char === '}') {
      recordForHeaderDelimiter(state, char)
      depth--

      if (kind === 'balanced' && depth === 0) {
        return index + 1
      }

      state.canStartRegex = false
      state.previousSignificantToken = 'other'
    } else {
      index = state.skipJsLikeToken(text, index) - 1
    }
  }

  return text.length
}

function closesMoustache(
  kind: string,
  depth: number,
  char: string,
  next: string,
) {
  return kind === 'moustache' && depth === 0 && char === '}' && next === '}'
}

function skipNumber(start: number, text: string) {
  let end = start

  while (end < text.length && /[.\d_a-fx]/iu.test(text[end])) {
    end++
  }

  return end
}

function isStringQuote(char: string) {
  return char === '"' || char === "'" || char === '`'
}

function isMemberAccess(char: string, next: string) {
  return char === '.' || (char === '?' && next === '.')
}

/**
 * Initialize the state used to distinguish for-of and classic for headers.
 */
function createForHeaderContext(): ForHeaderContext {
  return {
    delimiterDepth: 0,
    hasClassicSemicolon: false,
    hasLhsToken: false,
    hasSeparator: false,
    kind: 'for-header',
  }
}

/**
 * Return the for-header context at the top of the parenthesis stack.
 */
function getActiveForHeader(
  state: JsLikeScanState,
): ForHeaderContext | undefined {
  const context = state.parenthesisContexts.at(-1)

  return typeof context === 'object' ? context : undefined
}

/**
 * Track nested delimiters and left-hand tokens in the active for header.
 */
function recordForHeaderDelimiter(state: JsLikeScanState, delimiter: string) {
  const context = getActiveForHeader(state)

  if (!context) {
    return
  }

  if (delimiter === '{' || delimiter === '[') {
    if (!context.hasSeparator) {
      context.hasLhsToken = true
    }

    context.delimiterDepth++
  } else {
    context.delimiterDepth = Math.max(0, context.delimiterDepth - 1)
  }
}

function updateHeader(state: JsLikeScanState, char: string) {
  const forHeader = getActiveForHeader(state)

  if (forHeader) {
    if (char === ';' && forHeader.delimiterDepth === 0) {
      forHeader.hasClassicSemicolon = true
    } else if (char === '{' || char === '[' || char === '}' || char === ']') {
      recordForHeaderDelimiter(state, char)
    }
  }
}

function updateForOperator(
  isMemberProperty: boolean,
  identifier: string,
  forHeader: ForHeaderContext | undefined,
) {
  const isForOfOperator = matchesForOf(isMemberProperty, identifier, forHeader)

  if (isForOfOperator && forHeader) {
    Object.assign(forHeader, { hasSeparator: true })
  } else if (
    forHeader &&
    !forHeader.hasClassicSemicolon &&
    !forHeader.hasSeparator &&
    !FOR_DECLARATION_KEYWORDS.has(identifier)
  ) {
    Object.assign(forHeader, { hasLhsToken: true })
  }

  return isForOfOperator
}

function matchesForOf(
  isMemberProperty: boolean,
  identifier: string,
  forHeader: ForHeaderContext | undefined,
) {
  return (
    !isMemberProperty &&
    identifier === 'of' &&
    forHeader?.delimiterDepth === 0 &&
    !forHeader.hasClassicSemicolon &&
    forHeader.hasLhsToken &&
    !forHeader.hasSeparator
  )
}
