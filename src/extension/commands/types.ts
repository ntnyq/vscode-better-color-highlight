import type { ColorSourceKind } from '../../engine/detection'
import type { ColorPresentationFormat } from '../../shared/color/presentation'

/**
 * Color presentation formats supported by copy and replacement commands.
 */
export type CopyColorFormat = ColorPresentationFormat

/**
 * Half-open UTF-16 range serialized in a color editing command.
 */
export interface OffsetRange {
  /**
   * Document offset immediately after the expression.
   */
  readonly end: number

  /**
   * Document offset of the first character to replace.
   */
  readonly start: number
}

/**
 * Hover command arguments for replacing a color with a formatted value.
 */
export interface ReplaceColorPayload {
  /**
   * Expected text at the range, checked before applying the edit.
   */
  readonly originalText: string

  /**
   * Source span captured when the hover was built.
   */
  readonly range: OffsetRange

  /**
   * Native syntax that blocks generic CSS replacement when present.
   */
  readonly sourceKind?: ColorSourceKind

  /**
   * Document URI used to validate the active editor.
   */
  readonly uri: string

  /**
   * Formatted replacement before preserving the original HEX style.
   */
  readonly value: string
}

/**
 * Source and resolved color needed to change opacity from a hover action.
 */
export interface AdjustColorAlphaPayload {
  /**
   * Signed change on the 0–1 alpha scale, applied before clamping.
   */
  readonly delta: number

  /**
   * Resolved rgb() or rgba() value before the adjustment.
   */
  readonly originalColor: string

  /**
   * Original expression used to validate the edit and preserve syntax.
   */
  readonly originalText: string

  /**
   * Source span captured when the hover was built.
   */
  readonly range: OffsetRange

  /**
   * Language-specific formatter to use for a native color expression.
   */
  readonly sourceKind?: ColorSourceKind

  /**
   * Document URI that must still match the active editor.
   */
  readonly uri: string
}
