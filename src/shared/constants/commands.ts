/**
 * Internal commands
 */
export const INTERNAL_COMMANDS = {
  /**
   * Open the contrast checker with the colors from a diagnostic.
   */
  checkContrastPair: 'color-highlight.internal.checkContrastPair',

  /**
   * Disable contrast diagnostics in the current workspace.
   */
  disableContrastDiagnostics:
    'color-highlight.internal.disableContrastDiagnostics',

  /**
   * Read the latest highlight state for a document or the active editor.
   */
  getHighlightState: 'color-highlight.internal.getHighlightState',

  /**
   * Select the background source associated with a diagnostic.
   */
  revealContrastBackground: 'color-highlight.internal.revealContrastBackground',

  /**
   * Select the foreground source associated with a diagnostic.
   */
  revealContrastForeground: 'color-highlight.internal.revealContrastForeground',
} as const
