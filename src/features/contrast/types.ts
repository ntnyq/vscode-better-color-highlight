import type { RgbaColor } from '../../shared/color/presentation'

/**
 * Half-open UTF-16 range within the document being checked.
 */
export interface ContrastRange {
  /**
   * Offset immediately after the source span.
   */
  readonly end: number

  /**
   * Offset of the first character in the span.
   */
  readonly start: number
}

/**
 * Resolved color and the original expression needed to validate a diagnostic
 * action.
 */
export interface ResolvedContrastColor {
  /**
   * Detector output in rgb() or rgba() form.
   */
  readonly color: string

  /**
   * Exact source text at the time the pair was resolved.
   */
  readonly originalText: string

  /**
   * Document range of the original color expression or utility.
   */
  readonly range: ContrastRange
}

/**
 * Foreground and background known to apply within the same source context.
 */
export interface ResolvedContrastPair {
  /**
   * Color behind the text in this context.
   */
  readonly background: ResolvedContrastColor

  /**
   * Identifier of the CSS block, inline style, or class attribute and variant
   * group.
   */
  readonly contextKey: string

  /**
   * Text color to composite over the background.
   */
  readonly foreground: ResolvedContrastColor

  /**
   * Colon-separated Tailwind variants, empty for CSS and unprefixed utilities.
   */
  readonly variantKey: string
}

/**
 * WCAG results for text composited over a known opaque background.
 */
export interface DeterminateColorContrast {
  /**
   * Whether the unrounded ratio reaches 4.5 to 1 for AAA large text.
   */
  readonly aaaLargeText: boolean

  /**
   * Whether the unrounded ratio reaches 7 to 1 for AAA normal text.
   */
  readonly aaaNormalText: boolean

  /**
   * Whether the unrounded ratio reaches 3 to 1 for AA large text.
   */
  readonly aaLargeText: boolean

  /**
   * Whether the unrounded ratio reaches 4.5 to 1 for AA normal text.
   */
  readonly aaNormalText: boolean

  /**
   * Text color after compositing any transparency over the background.
   */
  readonly effectiveForeground: RgbaColor

  /**
   * Discriminator indicating that the contrast ratio can be calculated.
   */
  readonly kind: 'determinate'

  /**
   * Unrounded luminance contrast ratio from 1 for equal luminance to 21 for
   * black and white.
   */
  readonly ratio: number
}

/**
 * WCAG comparison or an indeterminate result when the background needs an
 * underlying canvas.
 */
export type ColorContrastEvaluation =
  | DeterminateColorContrast
  | {
      readonly kind: 'indeterminate'
      readonly reason: 'translucent-background'
    }
