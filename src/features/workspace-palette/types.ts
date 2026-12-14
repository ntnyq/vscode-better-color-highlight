import type { ColorPresentations } from '../../shared/color/presentation'

/**
 * One color chosen for comparison, optionally tied to a source occurrence.
 */
export interface ContrastColorSelection {
  /**
   * Resolved rgb() or rgba() value to compare.
   */
  readonly color: string

  /**
   * Original location when the selection came from a specific expression.
   */
  readonly occurrence?: WorkspaceColorOccurrence
}

/**
 * Optional selections and reusable palette for an interactive contrast check.
 */
export interface ContrastCommandInput {
  /**
   * Preselected background, otherwise chosen from the palette.
   */
  readonly background?: ContrastColorSelection

  /**
   * Preselected text color, otherwise chosen from the palette.
   */
  readonly foreground?: ContrastColorSelection

  /**
   * Existing scan to reuse when choosing or changing colors.
   */
  readonly palette?: WorkspacePaletteResult
}

/**
 * A detected color and the source snapshot needed to validate navigation.
 */
export interface WorkspaceColorOccurrence {
  /**
   * Resolved rgb() or rgba() string used to group equivalent spellings.
   */
  readonly color: string

  /**
   * Exclusive UTF-16 end offset of the match in its document.
   */
  readonly end: number

  /**
   * Matched expression checked against the document before navigation.
   */
  readonly sourceText: string

  /**
   * Inclusive UTF-16 start offset of the match in its document.
   */
  readonly start: number

  /**
   * Serialized URI of the document containing this occurrence.
   */
  readonly uri: string
}

/**
 * All retained occurrences and copy formats for one resolved color.
 */
export interface WorkspaceColorGroup {
  /**
   * Resolved color string shared by every occurrence in the group.
   */
  readonly color: string

  /**
   * Unique locations ordered by document URI and then start offset.
   */
  readonly occurrences: readonly WorkspaceColorOccurrence[]

  /**
   * Formatted values available for display and clipboard actions.
   */
  readonly presentations: ColorPresentations
}

/**
 * Grouped colors and scan statistics for a completed workspace search.
 */
export interface WorkspacePaletteResult {
  /**
   * Colors ordered by decreasing occurrence count with ties sorted by color
   * string.
   */
  readonly groups: readonly WorkspaceColorGroup[]

  /**
   * Whether color or occurrence limits restricted the retained matches.
   */
  readonly occurrenceTruncated: boolean

  /**
   * Documents processed by the detectors, including files with no matches.
   */
  readonly scannedFileCount: number

  /**
   * Candidates skipped because they were inaccessible, oversized, binary, or
   * filtered by language.
   */
  readonly skippedFileCount: number

  /**
   * Whether the workspace search exceeded the candidate file limit.
   */
  readonly truncated: boolean
}
