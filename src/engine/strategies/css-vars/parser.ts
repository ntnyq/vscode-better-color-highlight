import { parseCssDeclarationValue } from '../../../shared/css/declaration'
import type { ColorSourceRange } from '../../definition/types'
import { normalizeCssSelector, splitCssSelectorList } from './selectors'
import {
  findNextOpenBrace,
  findMatchingCloseBrace,
  getCssPrelude,
} from './structure'

export { type CssSourceContext, walkCssCode } from './structure'
export { normalizeCssSelector, splitCssSelectorList } from './selectors'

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

  return new DeclarationCollector(text, options).collect()
}

class DeclarationCollector {
  private readonly text: string
  private readonly options: CollectCssVarDeclarationOptions
  private readonly declarations: CssVarDeclaration[] = []
  private sourceOrder: number
  private readonly trustedSelectors: Set<string>
  private readonly topLevelSelector: string
  constructor(text: string, options: CollectCssVarDeclarationOptions) {
    this.text = text
    this.options = options
    this.sourceOrder = options.sourceOrderOffset ?? 0
    this.trustedSelectors = new Set(
      options.trustedSelectors.map(normalizeCssSelector),
    )
    this.topLevelSelector = normalizeCssSelector(
      options.topLevelSelector ?? ':root',
    )
  }
  private pushDeclaration(
    declaration: Pick<
      CssVarDeclaration,
      'isImportant' | 'name' | 'nameRange' | 'value' | 'valueRange'
    >,
    normalizedSelector: string,
    selectorContext: readonly string[],
    atRuleContext: readonly string[],
  ) {
    this.declarations.push({
      ...declaration,
      atRuleContext: [...atRuleContext],
      selector: normalizedSelector,
      normalizedSelector,
      selectorContext: [...selectorContext],
      sourceOrder: this.sourceOrder,
      filePath: this.options.filePath,
      ...(this.options.includeSourceText === true
        ? { sourceText: this.text }
        : {}),
      isTrusted: this.trustedSelectors.has(normalizedSelector),
    })
    this.sourceOrder++
  }

  private collectTopLevelDeclarations(
    segment: string,
    segmentStart: number,
    atRuleContext: readonly string[],
  ) {
    if (
      this.options.includeTopLevelDeclarations !== true ||
      !this.topLevelSelector
    ) {
      return
    }

    for (const declaration of scanCssVarDeclarations(segment, segmentStart)) {
      this.pushDeclaration(
        declaration,
        this.topLevelSelector,
        [this.topLevelSelector],
        atRuleContext,
      )
    }
  }

  private collectRuleDeclarations(
    body: string,
    bodyStart: number,
    prelude: string,
    atRuleContext: readonly string[],
  ) {
    const declarationsInRule = scanCssVarDeclarations(body, bodyStart)

    if (declarationsInRule.length === 0) {
      return
    }

    const selectorItems = splitCssSelectorList(prelude)

    for (const declaration of declarationsInRule) {
      for (const normalizedSelector of selectorItems) {
        this.pushDeclaration(
          declaration,
          normalizedSelector,
          selectorItems,
          atRuleContext,
        )
      }
    }
  }

  private walkRange(
    start: number,
    end: number,
    atRuleContext: readonly string[] = [],
  ) {
    let blockStart = start

    while (blockStart < end) {
      const openBrace = findNextOpenBrace(this.text, blockStart, end)

      if (openBrace === -1) {
        this.collectTopLevelDeclarations(
          this.text.slice(blockStart, end),
          blockStart,
          atRuleContext,
        )

        return
      }

      const closeBrace = findMatchingCloseBrace(this.text, openBrace, end)

      if (closeBrace === -1) {
        this.collectTopLevelDeclarations(
          this.text.slice(blockStart, end),
          blockStart,
          atRuleContext,
        )

        return
      }

      this.collectTopLevelDeclarations(
        this.text.slice(blockStart, openBrace),
        blockStart,
        atRuleContext,
      )

      const prelude = normalizeCssSelector(
        getCssPrelude(this.text.slice(blockStart, openBrace)),
      )
      const bodyStart = openBrace + 1
      const body = this.text.slice(bodyStart, closeBrace)

      if (prelude) {
        if (prelude.startsWith('@')) {
          this.walkRange(bodyStart, closeBrace, [...atRuleContext, prelude])
        } else {
          this.collectRuleDeclarations(body, bodyStart, prelude, atRuleContext)
        }
      }

      blockStart = closeBrace + 1
    }
  }

  collect() {
    this.walkRange(0, this.text.length)

    return this.declarations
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
  const scanner = new DeclarationScanner(bodyStart)

  for (let index = 0; index < body.length; index++) {
    index = scanner.consume(body, index)
  }

  scanner.commit()

  return scanner.declarations
}

class DeclarationScanner {
  readonly declarations: ReturnType<typeof scanCssVarDeclarations> = []
  private readonly bodyStart: number
  constructor(bodyStart: number) {
    this.bodyStart = bodyStart
  }
  private current = ''
  private currentStart = 0
  private quote: '"' | "'" | undefined
  private isEscaped = false
  private parenDepth = 0
  private blockDepth = 0

  commit() {
    if (this.blockDepth > 0) {
      this.current = ''

      return
    }

    const colonIndex = this.current.indexOf(':')

    if (colonIndex === -1) {
      this.current = ''

      return
    }

    const rawName = this.current.slice(0, colonIndex)
    const rawValue = this.current.slice(colonIndex + 1)
    const name = rawName.trim()
    const { isImportant, value } = parseCssDeclarationValue(rawValue)

    if (CSS_VAR_NAME_REGEX.test(name) && value) {
      const nameStart = this.currentStart + rawName.indexOf(name)
      const valueStart =
        this.currentStart + colonIndex + 1 + rawValue.indexOf(value)

      this.declarations.push({
        isImportant,
        name,
        value,
        nameRange: {
          start: this.bodyStart + nameStart,
          end: this.bodyStart + nameStart + name.length,
        },
        valueRange: {
          start: this.bodyStart + valueStart,
          end: this.bodyStart + valueStart + value.length,
        },
      })
    }

    this.current = ''
  }

  consume(body: string, index: number) {
    const char = body[index]

    const skipped = this.consumeTrivia(body, index)

    if (skipped !== null) {
      return skipped
    }

    if (this.consumeBrace(char, index) || this.blockDepth > 0) {
      return index
    }

    if (char === '(') {
      this.parenDepth++
    } else if (char === ')' && this.parenDepth > 0) {
      this.parenDepth--
    }

    if (char === ';' && this.parenDepth === 0) {
      this.commit()
      this.currentStart = index + 1

      return index
    }

    this.current += char

    return index
  }
  private consumeTrivia(body: string, index: number) {
    const char = body[index]
    const next = body[index + 1]

    if (this.quote) {
      this.current += char

      if (this.isEscaped) {
        this.isEscaped = false

        return index
      }

      if (char === '\\') {
        this.isEscaped = true

        return index
      }

      if (char === this.quote) {
        this.quote = undefined
      }

      return index
    }

    if (char === '/' && next === '*') {
      const end = body.indexOf('*/', index + 2)
      const commentEnd = end === -1 ? body.length : end + 2

      this.current += ' '.repeat(commentEnd - index)

      return commentEnd - 1
    }

    if (char === '"' || char === "'") {
      this.quote = char
      this.current += char

      return index
    }

    return null
  }
  private consumeBrace(char: string, index: number) {
    if (char === '{') {
      this.blockDepth++
      this.current = ''
      this.currentStart = index + 1

      return true
    }

    if (char === '}') {
      if (this.blockDepth > 0) {
        this.blockDepth--
        this.current = ''
        this.currentStart = index + 1
      }

      return true
    }

    return false
  }
}
