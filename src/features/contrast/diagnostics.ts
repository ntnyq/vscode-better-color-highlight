import {
  Diagnostic,
  DiagnosticRelatedInformation,
  DiagnosticSeverity,
  Location,
  Range,
} from 'vscode'
import type { TextDocument, Uri } from 'vscode'
import { parseResolvedColor } from '../../shared/color/presentation'
import { evaluateColorContrast } from './evaluate'
import type { ResolvedContrastPair } from './types'

/**
 * Stable identifier used to filter quick fixes to low-contrast warnings.
 */
export const CONTRAST_DIAGNOSTIC_CODE = 'low-color-contrast'

/**
 * Extension label shown in Problems and checked when offering quick fixes.
 */
export const CONTRAST_DIAGNOSTIC_SOURCE = 'Better Color Highlight'

/**
 * Warning paired with the resolved source colors needed by its commands.
 */
export interface ContrastDiagnosticEntry {
  /**
   * VS Code warning attached to the foreground expression.
   */
  readonly diagnostic: Diagnostic

  /**
   * Foreground and background with their original source ranges.
   */
  readonly pair: ResolvedContrastPair
}

/**
 * Contrast entries for one specific revision of a document.
 */
interface StoredDocumentDiagnostics {
  /**
   * Warnings indexed by the exact endpoints of their foreground ranges.
   */
  readonly entries: ReadonlyMap<string, ContrastDiagnosticEntry>

  /**
   * Document version shared by all entries in this snapshot.
   */
  readonly version: number
}

/**
 * Latest diagnostic entries, indexed without mutating VS Code diagnostics.
 */
export class ContrastDiagnosticStore {
  /**
   * Latest diagnostic snapshot for each serialized document URI.
   */
  readonly #documents = new Map<string, StoredDocumentDiagnostics>()

  /**
   * Discard the saved color pairs for all documents.
   */
  public clear(): void {
    this.#documents.clear()
  }

  /**
   * Remove the diagnostic snapshot for one document.
   *
   * @param uri - Document URI or its serialized form.
   */
  public delete(uri: Pick<Uri, 'toString'> | string): void {
    this.#documents.delete(uriKey(uri))
  }

  /**
   * Look up a warning only while the document version and range match.
   *
   * @param uri - Document URI or its serialized form.
   * @param version - Version of the document requesting the action.
   * @param range - Exact foreground diagnostic range.
   * @returns The saved warning and colors, or undefined for a stale or missing
   *   entry.
   */
  public get(
    uri: Pick<Uri, 'toString'> | string,
    version: number,
    range: Pick<Range, 'end' | 'start'>,
  ): ContrastDiagnosticEntry | undefined {
    const stored = this.#documents.get(uriKey(uri))
    if (!stored || stored.version !== version) {
      return undefined
    }
    return stored.entries.get(rangeKey(range))
  }

  /**
   * Replace the previous diagnostic snapshot for a document.
   *
   * @param uri - Document URI or its serialized form.
   * @param version - Document version used to calculate the warnings.
   * @param entries - Complete set of contrast warnings for this revision.
   */
  public set(
    uri: Pick<Uri, 'toString'> | string,
    version: number,
    entries: readonly ContrastDiagnosticEntry[],
  ): void {
    this.#documents.set(uriKey(uri), {
      entries: new Map(
        entries.map(entry => [rangeKey(entry.diagnostic.range), entry]),
      ),
      version,
    })
  }
}

/**
 * Shared lookup for the diagnostic publisher, quick fixes, and command
 * handlers.
 */
export const contrastDiagnosticStore = new ContrastDiagnosticStore()

/**
 * Convert deterministic contrast pairs into extension-owned diagnostics.
 *
 * @param document - Source snapshot used to convert offsets to editor
 *   positions.
 * @param pairs - Resolved colors from matching CSS or utility contexts.
 * @returns Warnings for determinate ratios below the normal-text AA threshold.
 */
export function createContrastDiagnosticEntries(
  document: Pick<TextDocument, 'positionAt' | 'uri'>,
  pairs: readonly ResolvedContrastPair[],
): ContrastDiagnosticEntry[] {
  const entries: ContrastDiagnosticEntry[] = []

  for (const pair of pairs) {
    const foreground = parseResolvedColor(pair.foreground.color)
    const background = parseResolvedColor(pair.background.color)
    if (!foreground || !background) {
      continue
    }

    const evaluation = evaluateColorContrast(foreground, background)
    if (evaluation.kind !== 'determinate' || evaluation.ratio >= 4.5) {
      continue
    }

    const foregroundRange = toRange(document, pair.foreground.range)
    const backgroundRange = toRange(document, pair.background.range)
    const diagnostic = new Diagnostic(
      foregroundRange,
      `Color contrast ${evaluation.ratio.toFixed(2)}:1 is below WCAG AA 4.5:1 for normal text.`,
      DiagnosticSeverity.Warning,
    )
    diagnostic.source = CONTRAST_DIAGNOSTIC_SOURCE
    diagnostic.code = CONTRAST_DIAGNOSTIC_CODE
    diagnostic.relatedInformation = [
      new DiagnosticRelatedInformation(
        new Location(document.uri, backgroundRange),
        'Background color',
      ),
    ]
    entries.push({ diagnostic, pair })
  }

  return entries
}

/**
 * Convert source offsets to a VS Code document range.
 */
function toRange(
  document: Pick<TextDocument, 'positionAt'>,
  range: { readonly end: number; readonly start: number },
): Range {
  return new Range(
    document.positionAt(range.start),
    document.positionAt(range.end),
  )
}

/**
 * Serialize range endpoints into a diagnostic lookup key.
 */
function rangeKey(range: Pick<Range, 'end' | 'start'>): string {
  return `${range.start.line}:${range.start.character}:${range.end.line}:${range.end.character}`
}

/**
 * Normalize a URI object or existing string into a lookup key.
 */
function uriKey(uri: Pick<Uri, 'toString'> | string): string {
  return typeof uri === 'string' ? uri : uri.toString()
}
