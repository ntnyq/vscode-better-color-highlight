import { onDeactivate, ref } from 'reactive-vscode'
import type { Ref } from 'reactive-vscode'
import { Hover, languages, MarkdownString, Range, Uri, workspace } from 'vscode'
import type { ColorReferenceLocation } from '../../engine/detection'
import {
  getStrategies,
  shouldProcessLanguage,
} from '../../engine/detection/registry'
import { config } from '../../extension/config'
import { shouldTrackDocument } from '../../extension/editor-filter'
import { readObjectConfigValue } from '../../shared/config-value'
import { logger } from '../../shared/logger'
import { isUriString } from '../../shared/workspace/file-system'
import {
  buildColorHoverMarkdown,
  COLOR_HOVER_COMMANDS,
  getColorHover,
  type ColorHoverMatchCache,
} from './color-hover'

/**
 * Register optional hover details for detected colors.
 *
 * @param dependencyRevision - Reactive revision used to invalidate cached
 *   matches after dependency changes.
 */
export function useColorHover(
  dependencyRevision: Readonly<Ref<number>> = ref(0),
) {
  let disposed = false
  let matchCache: ColorHoverMatchCache = new Map()
  const closeDisposable = workspace.onDidCloseTextDocument(() => {
    // Reopened documents can reuse both URI and version. Replace the cache so
    // pending requests for closed documents cannot repopulate the active map.
    matchCache.clear()
    matchCache = new Map()
  })
  const disposable = languages.registerHoverProvider('*', {
    async provideHover(document, position, cancellationToken) {
      if (
        !config.enable ||
        !config.enableHover ||
        !shouldTrackDocument(document)
      ) {
        return
      }

      if (!shouldProcessLanguage(document.languageId, config.languages)) {
        return
      }

      if (cancellationToken.isCancellationRequested) {
        return
      }

      const text = document.getText()
      const offset = document.offsetAt(position)
      const version = document.version
      const revision = dependencyRevision.value
      const matchCacheKey = createHoverMatchCacheKey(
        document.uri.toString(),
        version,
        document.languageId,
        revision,
        workspace.isTrusted,
      )
      const hover = await getColorHover({
        cancellationToken,
        config,
        detectors: getStrategies(
          document.languageId,
          config,
          document.uri.toString(),
        ),
        filePath: document.uri.toString(),
        languageId: document.languageId,
        matchCache,
        matchCacheKey,
        onDetectorError: message => logger.error(message),
        offset,
        text,
        workspaceIsTrusted: workspace.isTrusted,
      })

      if (
        !hover ||
        disposed ||
        cancellationToken.isCancellationRequested ||
        document.isClosed ||
        document.version !== version ||
        dependencyRevision.value !== revision ||
        !config.enable ||
        !config.enableHover
      ) {
        return
      }

      const markdown = new MarkdownString(
        buildColorHoverMarkdown(
          hover,
          config.enableColorNavigation ? buildDefinitionLink : undefined,
        ),
        true,
      )
      markdown.isTrusted = { enabledCommands: COLOR_HOVER_COMMANDS }

      return new Hover(
        markdown,
        new Range(
          document.positionAt(hover.range.start),
          document.positionAt(hover.range.end),
        ),
      )
    },
  })

  onDeactivate(() => {
    disposed = true
    matchCache.clear()
    closeDisposable.dispose()
    disposable.dispose()
  })
}

/**
 * Use editor resource links without adding commands to the hover allowlist.
 * Other document providers still show a plain filename and line number.
 *
 * @param location - One-based declaration coordinates and source path.
 * @returns A Markdown-safe editor link, or undefined for an unsupported URI
 *   scheme.
 */
function buildDefinitionLink({
  filePath,
  line,
  column,
}: ColorReferenceLocation) {
  const uri = isUriString(filePath) ? Uri.parse(filePath) : Uri.file(filePath)
  if (!['file', 'vscode-remote', 'vscode-vfs'].includes(uri.scheme)) {
    return
  }
  const target = uri
    .with({ fragment: '' })
    .toString()
    .replaceAll('(', '%28')
    .replaceAll(')', '%29')
  return `${target}#L${line},${column}`
}

/**
 * Create a stable key for reusable hover detector results.
 *
 * @param uri - Document URI string
 * @param documentVersion - VS Code text-document version
 * @param languageId - VS Code document language identifier
 * @param dependencyRevision - Cross-file stylesheet dependency revision
 * @param workspaceIsTrusted - Whether cross-file reads are currently allowed
 * @returns Serialized hover cache key
 */
export function createHoverMatchCacheKey(
  uri: string,
  documentVersion: number,
  languageId: string,
  dependencyRevision: number,
  workspaceIsTrusted: boolean,
): string {
  return JSON.stringify({
    uri,
    documentVersion,
    languageId,
    dependencyRevision,
    workspaceIsTrusted,
    matchWords: config.matchWords,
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
    matchAnsiEscapeCodes: config.matchAnsiEscapeCodes,
    ansiPalette: readObjectConfigValue(config, 'ansiPalette', {}),
    matchRgbWithNoFunction: config.matchRgbWithNoFunction,
    rgbWithNoFunctionLanguages: config.rgbWithNoFunctionLanguages,
    matchHslWithNoFunction: config.matchHslWithNoFunction,
    hslWithNoFunctionLanguages: config.hslWithNoFunctionLanguages,
  })
}
