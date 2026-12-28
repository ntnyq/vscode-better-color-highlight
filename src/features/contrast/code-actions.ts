import { CodeAction, CodeActionKind } from 'vscode'
import type {
  CancellationToken,
  CodeActionContext,
  CodeActionProvider,
  Diagnostic,
  Range,
  TextDocument,
} from 'vscode'
import { INTERNAL_COMMANDS } from '../../shared/constants/commands'
import { isCancelled } from '../../shared/guards'
import {
  CONTRAST_DIAGNOSTIC_CODE,
  CONTRAST_DIAGNOSTIC_SOURCE,
} from './diagnostics'
import type { ContrastDiagnosticStore } from './diagnostics'

/**
 * Serializable lookup key passed from a contrast quick fix to its command.
 */
export interface ContrastDiagnosticCommandPayload {
  /**
   * Foreground diagnostic range in zero-based VS Code line and character
   * coordinates.
   */
  readonly range: {
    /**
     * Exclusive end of the diagnostic in the captured document version.
     */
    readonly end: { readonly character: number; readonly line: number }

    /**
     * Position of the first character of the foreground expression.
     */
    readonly start: { readonly character: number; readonly line: number }
  }

  /**
   * URI of the document that owns the diagnostic.
   */
  readonly uri: string

  /**
   * Document version used to reject stale quick fixes.
   */
  readonly version: number
}

/**
 * Create Quick Fixes for exact, current diagnostics owned by this extension.
 *
 * @param store - Source pairs indexed by document version and exact diagnostic
 *   range.
 * @returns A provider that offers commands only for matching contrast warnings.
 */
export function createContrastCodeActionProvider(
  store: ContrastDiagnosticStore,
): CodeActionProvider {
  return {
    provideCodeActions(
      document: TextDocument,
      _range: Range,
      context: CodeActionContext,
      token: CancellationToken,
    ): CodeAction[] {
      if (isCancelled(token)) {
        return []
      }

      const actions: CodeAction[] = []

      for (const diagnostic of context.diagnostics) {
        if (
          isCancelled(token) ||
          !isOwnedDiagnostic(diagnostic) ||
          !store.get(document.uri, document.version, diagnostic.range)
        ) {
          continue
        }

        const payload = toPayload(document, diagnostic.range)

        actions.push(
          createAction(
            'Check these colors',
            INTERNAL_COMMANDS.checkContrastPair,
            diagnostic,
            payload,
          ),
          createAction(
            'Go to foreground color',
            INTERNAL_COMMANDS.revealContrastForeground,
            diagnostic,
            payload,
          ),
          createAction(
            'Go to background color',
            INTERNAL_COMMANDS.revealContrastBackground,
            diagnostic,
            payload,
          ),
          createAction(
            'Disable contrast diagnostics',
            INTERNAL_COMMANDS.disableContrastDiagnostics,
            diagnostic,
            payload,
          ),
        )
      }

      return actions
    },
  }
}

/**
 * Create a quick fix command associated with a contrast diagnostic.
 */
function createAction(
  title: string,
  command: string,
  diagnostic: Diagnostic,
  payload: ContrastDiagnosticCommandPayload,
): CodeAction {
  const action = new CodeAction(title, CodeActionKind.QuickFix)

  action.diagnostics = [diagnostic]
  action.command = { arguments: [payload], command, title }

  return action
}

/**
 * Check whether a diagnostic belongs to this extension's contrast checks.
 */
function isOwnedDiagnostic(diagnostic: Diagnostic): boolean {
  return (
    diagnostic.source === CONTRAST_DIAGNOSTIC_SOURCE &&
    diagnostic.code === CONTRAST_DIAGNOSTIC_CODE
  )
}

/**
 * Serialize a diagnostic range with its document URI and version.
 */
function toPayload(
  document: TextDocument,
  range: Range,
): ContrastDiagnosticCommandPayload {
  return {
    range: {
      end: { character: range.end.character, line: range.end.line },
      start: { character: range.start.character, line: range.start.line },
    },
    uri: document.uri.toString(),
    version: document.version,
  }
}
