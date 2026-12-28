import { EndOfLine, Range, Uri, workspace } from 'vscode'
import type {
  CancellationToken,
  LocationLink,
  Position,
  TextDocument,
} from 'vscode'
import type {
  ColorDefinitionTarget,
  ColorSourceRange,
} from '../../engine/definition/types'
import type { StrategyContext } from '../../engine/detection'
import { shouldProcessLanguage } from '../../engine/detection/registry'
import { config } from '../../extension/config'
import { isCancelled } from '../../shared/guards'
import { logger } from '../../shared/logger'
import { resolveColorDefinition } from './resolve-color-definition'

/**
 * CRLF, CR, and LF sequences used to reconcile file and editor offsets.
 */
const LINE_ENDING_REGEX = /\r\n?|\n/gu

/**
 * Provide a precise VS Code definition link for a color reference.
 *
 * @param document - Origin document whose version must remain current.
 * @param position - Cursor position within the reference.
 * @param cancellationToken - Cancellation state of the definition request.
 * @returns A single verified link, or undefined for disabled, stale, or
 *   unresolved lookups.
 */
export async function provideColorDefinition(
  document: TextDocument,
  position: Position,
  cancellationToken: CancellationToken,
): Promise<LocationLink[] | undefined> {
  if (skipDocument(cancellationToken, document)) {
    return undefined
  }

  const text = document.getText()
  const version = document.version
  const stale = () =>
    isCancelled(cancellationToken) ||
    document.isClosed ||
    document.version !== version

  if (exceedsFileLimit(text)) {
    return undefined
  }

  try {
    const target = await resolveColorDefinition(
      text,
      document.offsetAt(position),
      createStrategyContext(document, cancellationToken),
    )

    if (!target || stale()) {
      return undefined
    }

    const targetUri = toUri(target.targetFilePath)
    const targetDocument = await openTarget(targetUri, document)

    if (stale() || targetDocument.isClosed) {
      return undefined
    }

    const toTargetRange = getTargetRangeConverter(
      targetDocument,
      target.targetText,
    )

    if (!toTargetRange) {
      return undefined
    }

    return createLocationLinks(document, target, targetUri, toTargetRange)
  } catch (error) {
    logger.error(
      `Color definition provider failed: ${error instanceof Error ? error.toString() : String(error)}`,
    )
  }

  return undefined
}

function exceedsFileLimit(text: string) {
  return config.maxFileSize > 0 && text.length > config.maxFileSize
}

function skipDocument(
  cancellationToken: CancellationToken,
  document: TextDocument,
) {
  return (
    !config.enable ||
    !config.enableColorNavigation ||
    isCancelled(cancellationToken) ||
    !shouldProcessLanguage(document.languageId, config.languages)
  )
}

function createLocationLinks(
  document: TextDocument,
  target: ColorDefinitionTarget,
  targetUri: Uri,
  toTargetRange: (range: ColorSourceRange) => Range,
): LocationLink[] {
  return [
    {
      originSelectionRange: toRange(document, target.originRange),
      targetUri,
      targetRange: toTargetRange(target.targetRange),
      targetSelectionRange: toTargetRange(target.targetSelectionRange),
    },
  ]
}

/**
 * Check the source snapshot and account for line endings normalized by VS Code.
 */
function getTargetRangeConverter(
  document: TextDocument,
  sourceText: string | undefined,
): ((range: ColorSourceRange) => Range) | undefined {
  const currentText = sourceText === undefined ? undefined : document.getText()

  if (sourceText === undefined || currentText === sourceText) {
    return range => toRange(document, range)
  }

  const eol = document.eol === EndOfLine.CRLF ? '\r\n' : '\n'

  if (sourceText.replaceAll(LINE_ENDING_REGEX, eol) !== currentText) {
    return undefined
  }

  const toDocumentOffset = (offset: number) =>
    sourceText.slice(0, offset).replaceAll(LINE_ENDING_REGEX, eol).length

  return range =>
    toRange(document, {
      start: toDocumentOffset(range.start),
      end: toDocumentOffset(range.end),
    })
}

/**
 * Build definition resolution context from document, settings, and trust state.
 */
function createStrategyContext(
  document: TextDocument,
  signal: CancellationToken,
): StrategyContext {
  return {
    languageId: document.languageId,
    signal,
    filePath: document.uri.toString(),
    namedColorMatchMode: config.namedColorMatchMode,
    tailwindColorMode: config.tailwindColorMode,
    tailwindStylesheetPaths: config.tailwindStylesheetPaths,
    resolveScssVariablesAcrossFiles: config.resolveScssVariablesAcrossFiles,
    scssLoadPaths: config.scssLoadPaths,
    resolveCssVariablesAcrossFiles: config.resolveCssVariablesAcrossFiles,
    cssVariablePaths: config.cssVariablePaths,
    cssVariableTrustedSelectors: config.cssVariableTrustedSelectors,
    designTokenJsonMode: config.designTokenJsonMode,
    resolveDesignTokensAcrossFiles: config.resolveDesignTokensAcrossFiles,
    useARGB: config.useARGB,
    workspaceIsTrusted: workspace.isTrusted,
  }
}

/**
 * Convert definition source offsets to a VS Code range.
 */
function toRange(document: TextDocument, range: ColorSourceRange): Range {
  return new Range(
    document.positionAt(range.start),
    document.positionAt(range.end),
  )
}

/**
 * Convert a URI string or local path, preserving Windows drive-path handling.
 */
function toUri(value: string): Uri {
  return !/^[a-z]:[/\\]/iu.test(value) && /^[a-z][\d+.a-z-]*:/iu.test(value)
    ? Uri.parse(value)
    : Uri.file(value)
}

async function openTarget(targetUri: Uri, document: TextDocument) {
  return targetUri.toString() === document.uri.toString()
    ? document
    : workspace.openTextDocument(targetUri)
}
