/**
 * Tailwind palette compatibility mode.
 */
export type TailwindColorMode = 'auto' | 'v3' | 'v4'

/**
 * Half-open source range.
 */
export interface TailwindSourceRange {
  /**
   * Exclusive UTF-16 end offset in the source document.
   */
  readonly end: number

  /**
   * Inclusive UTF-16 start offset in the source document.
   */
  readonly start: number
}

/**
 * A value and its exact location in a Tailwind theme source.
 */
export interface TailwindRangedValue {
  /**
   * Path or URI of the stylesheet containing the declaration.
   */
  readonly filePath?: string

  /**
   * Span from the property name through the end of its value.
   */
  readonly range: TailwindSourceRange

  /**
   * Original declaration value without surrounding whitespace.
   */
  readonly value: string

  /**
   * Source span of the value alone, excluding the colon and semicolon.
   */
  readonly valueRange: TailwindSourceRange
}

/**
 * One resolved theme color with optional source information.
 */
export interface TailwindThemeColor {
  /**
   * Terminal stylesheet declaration, omitted for built-in palette entries.
   */
  readonly source?: TailwindRangedValue

  /**
   * Resolved rgb() or rgba() string before utility opacity adjustments.
   */
  readonly value: string
}

/**
 * The palette and compatibility metadata shared by Tailwind consumers.
 */
export interface TailwindColorTheme {
  /**
   * Resolved colors keyed by utility value, such as blue-500 or brand.
   */
  readonly colors: ReadonlyMap<string, TailwindThemeColor>

  /**
   * Whether a wildcard reset cleared earlier color definitions in the cascade.
   */
  readonly hasColorNamespaceReset: boolean

  /**
   * Whether any input source contains a recognized v4 directive or theme block.
   */
  readonly hasV4Signal: boolean

  /**
   * Palette version selected after evaluating automatic mode.
   */
  readonly mode: TailwindColorMode
}

/**
 * Palette-selection context accepted by the synchronous base detector.
 */
export interface TailwindColorContext {
  /**
   * Treat the document as v4 in automatic mode even before scanning its
   * sources.
   * @default false
   */
  readonly hasV4Signal?: boolean

  /**
   * VS Code language identifier of the document being scanned.
   * @default 'plaintext'
   */
  readonly languageId?: string

  /**
   * Palette compatibility mode requested for this document.
   * @default 'auto'
   */
  readonly mode?: TailwindColorMode
}
