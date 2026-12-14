/**
 * Source range for one design token expression.
 */
export interface DesignTokenRange {
  /**
   * Inclusive UTF-16 offset in the token document.
   */
  readonly start: number

  /**
   * Exclusive UTF-16 offset in the token document.
   */
  readonly end: number
}

/**
 * One parsed design token with semantic and source metadata.
 */
export interface DesignTokenEntry {
  /**
   * Source span of the token key used as a definition target.
   */
  readonly definitionRange?: DesignTokenRange

  /**
   * Semantic path from the root group, excluding the special $root key.
   */
  readonly path: readonly string[]

  /**
   * Expression to highlight, such as a reference or structured color
   * components.
   */
  readonly range: DesignTokenRange

  /**
   * String from $ref identifying a local or external pointer target.
   */
  readonly reference?: string

  /**
   * Effective $type declared on the token or inherited from its group.
   */
  readonly type?: string

  /**
   * Parsed $value before resolving aliases or converting color components.
   */
  readonly value?: unknown
}

/**
 * Syntax-independent parsed design token document.
 */
export interface ParsedDesignTokenDocument {
  /**
   * Parsed document tree used to follow JSON Pointer segments.
   */
  readonly root: unknown

  /**
   * Collected token declarations and their source positions.
   */
  readonly tokens: readonly DesignTokenEntry[]
}

/**
 * Component accepted by the DTCG color format.
 */
export type DtcgColorComponent = number | 'none'

/**
 * Structured DTCG color value.
 */
export interface DtcgColorValue {
  /**
   * Opacity from 0 for transparent to 1 for opaque.
   * @default 1
   */
  readonly alpha?: number

  /**
   * Identifier that determines component order, units, and valid ranges.
   */
  readonly colorSpace: string

  /**
   * Three coordinates in the declared space, with none for missing components.
   */
  readonly components: readonly DtcgColorComponent[]

  /**
   * Six-digit RGB fallback used when a component is missing.
   */
  readonly hex?: string
}
