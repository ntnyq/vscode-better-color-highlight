/**
 * Half-open range of UTF-16 offsets in a source document.
 */
export interface ColorSourceRange {
  /**
   * Offset of the first code unit in the range.
   */
  readonly start: number

  /**
   * Offset immediately after the range.
   */
  readonly end: number
}

/**
 * Location link from a color reference to the declaration it resolves to.
 */
export interface ColorDefinitionTarget {
  /**
   * Reference span in the requesting document.
   */
  readonly originRange: ColorSourceRange

  /**
   * Path or URI of the document containing the declaration.
   */
  readonly targetFilePath: string

  /**
   * Declaration span used for the definition preview.
   */
  readonly targetRange: ColorSourceRange

  /**
   * Part of the declaration to select when navigating to it.
   */
  readonly targetSelectionRange: ColorSourceRange

  /**
   * Optional source snapshot to validate after opening an asynchronous target.
   */
  readonly targetText?: string
}
