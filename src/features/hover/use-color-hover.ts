import { onDeactivate, ref } from 'reactive-vscode'
import type { Ref } from 'reactive-vscode'
import type { CancellationToken, TextDocument } from 'vscode'
import { Hover, languages, MarkdownString, Range, Uri, workspace } from 'vscode'
import type { ColorReferenceLocation } from '../../engine/detection'
import {
  getStrategies,
  shouldProcessLanguage,
} from '../../engine/detection/registry'
import { config } from '../../extension/config'
import { shouldTrackDocument } from '../../extension/editor-filter'
import { readObjectConfigValue } from '../../shared/config-value'
import { isCancelled } from '../../shared/guards'
import { logger } from '../../shared/logger'
import { isUriString } from '../../shared/workspace/file-system'
import type { ColorHover } from './color-hover'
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
      if (skipHover(document)) {
        return undefined
      }

      if (isCancelled(cancellationToken)) {
        return undefined
      }

      const version = document.version
      const revision = dependencyRevision.value
      const hover = await lookupHover({
        document,
        offset: document.offsetAt(position),
        cancellationToken,
        revision,
        matchCache,
      })

      if (
        !hover ||
        disposed ||
        isCancelled(cancellationToken) ||
        document.isClosed ||
        document.version !== version ||
        dependencyRevision.value !== revision ||
        !isHoverEnabled()
      ) {
        return undefined
      }

      return renderHover(hover, document)
    },
  })

  onDeactivate(() => {
    disposed = true
    matchCache.clear()
    closeDisposable.dispose()
    disposable.dispose()
  })
}

function lookupHover({
  document,
  offset,
  cancellationToken,
  revision,
  matchCache,
}: {
  document: TextDocument
  offset: number
  cancellationToken: CancellationToken
  revision: number
  matchCache: ColorHoverMatchCache
}) {
  const text = document.getText()
  const matchCacheKey = createHoverMatchCacheKey({
    uri: document.uri.toString(),
    documentVersion: document.version,
    languageId: document.languageId,
    dependencyRevision: revision,
    workspaceIsTrusted: workspace.isTrusted,
  })

  return getColorHover({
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
}

function skipHover(document: TextDocument) {
  return (
    !isHoverEnabled() ||
    !shouldTrackDocument(document) ||
    !shouldProcessLanguage(document.languageId, config.languages)
  )
}

function renderHover(hover: ColorHover, document: TextDocument) {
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
    return undefined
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
export function createHoverMatchCacheKey({
  uri,
  documentVersion,
  languageId,
  dependencyRevision,
  workspaceIsTrusted,
}: {
  uri: string
  documentVersion: number
  languageId: string
  dependencyRevision: number
  workspaceIsTrusted: boolean
}): string {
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

function isHoverEnabled() {
  return config.enable && config.enableHover
}
