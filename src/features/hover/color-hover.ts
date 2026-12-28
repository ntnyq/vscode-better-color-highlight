import type {
  ColorDetector,
  ColorEditMode,
  ColorMatch,
  ColorReference,
  ColorReferenceLocation,
  ColorSourceKind,
  StrategyContext,
} from '../../engine/detection'
import { shouldProcessLanguage } from '../../engine/detection/registry'
import { runColorDetectors } from '../../engine/detection/run-detectors'
import { isArgbSourceKind } from '../../engine/presentation/source-color'
import { isNumericHex } from '../../extension/commands/source-format'
import type { NestedScopedConfigs } from '../../meta'
import {
  getColorPresentations,
  type ColorPresentations,
} from '../../shared/color/presentation'
import { createColorSwatch } from '../../shared/color/swatch'
import { readObjectConfigValue } from '../../shared/config-value'
import { isNonEmptyString, isCancelled } from '../../shared/guards'
import { actionIcons } from './action-icons'
import { createReferenceLocator, formatReferenceChain } from './reference-chain'

/**
 * Copy command identifiers keyed by presentation format.
 */
const COPY_COMMANDS = {
  /**
   * Copy the displayed HEX value to the clipboard.
   */
  hex: 'color-highlight.copyColorAsHex',

  /**
   * Copy the displayed HSL value to the clipboard.
   */
  hsl: 'color-highlight.copyColorAsHsl',

  /**
   * Copy the displayed OKLCH value to the clipboard.
   */
  oklch: 'color-highlight.copyColorAsOklch',

  /**
   * Copy the displayed RGB value to the clipboard.
   */
  rgb: 'color-highlight.copyColorAsRgb',
} as const

/**
 * Replace command identifiers keyed by presentation format.
 */
const REPLACE_COMMANDS = {
  /**
   * Replace the source range with the HEX presentation.
   */
  hex: 'color-highlight.replaceColorAsHex',

  /**
   * Replace the source range with the HSL presentation.
   */
  hsl: 'color-highlight.replaceColorAsHsl',

  /**
   * Replace the source range with the OKLCH presentation.
   */
  oklch: 'color-highlight.replaceColorAsOklch',

  /**
   * Replace the source range with the RGB presentation.
   */
  rgb: 'color-highlight.replaceColorAsRgb',
} as const

/**
 * Command invoked by both opacity controls with opposite alpha deltas.
 */
const ADJUST_ALPHA_COMMAND = 'color-highlight.adjustColorAlpha'

/**
 * Command identifiers allowed in trusted color hover Markdown.
 */
export const COLOR_HOVER_COMMANDS = [
  ...Object.values(COPY_COMMANDS),
  ...Object.values(REPLACE_COMMANDS),
  ADJUST_ALPHA_COMMAND,
]

const HOVER_FORMATS = ['hex', 'rgb', 'hsl', 'oklch'] as const

/**
 * Maximum completed document revisions retained before evicting the oldest.
 */
const MAX_COLOR_HOVER_MATCH_CACHE_SIZE = 32

/**
 * Minimal cancellation state required by the hover lookup.
 */
interface CancellationLike {
  /**
   * Whether to abandon the request and skip caching its results.
   */
  readonly isCancellationRequested: boolean
}

/**
 * Successfully completed detector results keyed by document/config revision.
 */
export type ColorHoverMatchCache = Map<string, ColorMatch[]>

/**
 * Hover data for a detected color under the cursor.
 */
export interface ColorHover {
  /**
   * Variable or token inputs captured while resolving this color.
   */
  readonly references?: readonly ColorReference[]

  /**
   * Whether source-editing actions are safe for this match.
   */
  readonly editMode?: ColorEditMode

  /**
   * Resolved rgb()/rgba() color value for the detected source text.
   */
  readonly originalColor: string

  /**
   * Exact source text covered by the detected color range.
   */
  readonly originalText: string

  /**
   * Copy-ready color representations shown in the hover.
   */
  readonly presentations: ColorPresentations

  /**
   * Language-specific source syntax used by editing adapters.
   */
  readonly sourceKind?: ColorSourceKind

  /**
   * Source range of the color match in document offsets.
   */
  readonly range: {
    /**
     * Start offset of the color match, inclusive.
     */
    readonly start: number

    /**
     * End offset of the color match, exclusive.
     */
    readonly end: number
  }

  /**
   * URI of the document that produced the hover.
   */
  readonly uri: string
}

/**
 * Inputs required to resolve color hover content for a document offset.
 */
export interface ColorHoverOptions {
  /**
   * Optional cancellation token from VS Code hover requests.
   */
  readonly cancellationToken?: CancellationLike

  /**
   * Current extension configuration snapshot.
   */
  readonly config: NestedScopedConfigs

  /**
   * Color detectors applicable to the current language.
   */
  readonly detectors: readonly ColorDetector[]

  /**
   * Current document URI string or file path.
   */
  readonly filePath: string

  /**
   * VS Code language identifier for the document.
   */
  readonly languageId: string

  /**
   * Optional detector-result cache owned by the hover provider.
   */
  readonly matchCache?: ColorHoverMatchCache

  /**
   * Stable cache key for the document, dependency, and configuration revision.
   */
  readonly matchCacheKey?: string

  /**
   * Document offset where the hover was requested.
   */
  readonly offset: number

  /**
   * Optional detector failure reporter.
   */
  readonly onDetectorError?: (message: string) => void

  /**
   * Full document text to scan.
   */
  readonly text: string

  /**
   * Whether the current workspace is trusted for cross-file reads.
   */
  readonly workspaceIsTrusted?: boolean
}

/**
 * Find hover data for the color match under a document offset.
 *
 * @param options - Hover lookup options.
 * @returns Color hover data, or null when disabled or no color is under offset.
 */
export async function getColorHover(
  options: ColorHoverOptions,
): Promise<ColorHover | null> {
  if (!options.config.enableHover) {
    return null
  }

  return await getColorAtOffset(options, true)
}

/**
 * Resolve color data for commands and hover independently of hover visibility.
 *
 * @param options - Document snapshot, lookup offset, and detector settings.
 * @param includeReferences - Collect reference locations for hover links.
 * @returns The innermost color at the offset, or null if unavailable or
 *   cancelled.
 */
export async function getColorAtOffset(
  options: ColorHoverOptions,
  includeReferences = false,
): Promise<ColorHover | null> {
  const { cancellationToken, config, languageId, offset, text } = options

  if (isCancelled(cancellationToken)) {
    return null
  }

  if (!config.enable) {
    return null
  }

  if (!shouldProcessLanguage(languageId, config.languages)) {
    return null
  }

  if (config.maxFileSize > 0 && text.length > config.maxFileSize) {
    return null
  }

  const matches = await getHoverMatches(options, includeReferences)

  if (isCancelled(cancellationToken)) {
    return null
  }

  const match = findMatchAtOffset(matches, offset)

  return match ? createColorHover(match, options) : null
}

/** Build the detector context only when a scan is needed. */
function createHoverContext(
  options: ColorHoverOptions,
  includeReferences: boolean,
): StrategyContext {
  const {
    cancellationToken,
    config,
    filePath,
    languageId,
    text,
    workspaceIsTrusted,
  } = options

  return {
    locateReference: includeReferences
      ? createReferenceLocator(filePath, text)
      : undefined,
    ansiPalette: readObjectConfigValue(config, 'ansiPalette', {}),
    languageId,
    signal: cancellationToken,
    filePath,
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
    workspaceIsTrusted,
  }
}

/** Only cache complete scans. Concurrent requests can be cancelled independently. */
async function getHoverMatches(
  options: ColorHoverOptions,
  includeReferences: boolean,
) {
  const {
    cancellationToken,
    detectors,
    matchCache,
    matchCacheKey,
    onDetectorError,
    text,
  } = options
  const cached = isNonEmptyString(matchCacheKey)
    ? matchCache?.get(matchCacheKey)
    : undefined

  if (cached) {
    return cached
  }

  const status = { detectorFailed: false }
  const matches = await runColorDetectors({
    context: createHoverContext(options, includeReferences),
    detectors,
    onDetectorError(message) {
      status.detectorFailed = true
      onDetectorError?.(message)
    },
    text,
  })

  if (
    matchCache &&
    isNonEmptyString(matchCacheKey) &&
    !status.detectorFailed &&
    !isCancelled(cancellationToken)
  ) {
    cacheCompletedMatches(matchCache, matchCacheKey, matches)
  }

  return matches
}

/** Preserve source-specific presentation and edit permissions for the selected match. */
function createColorHover(
  match: ColorMatch,
  { config, filePath, text }: ColorHoverOptions,
): ColorHover | null {
  const presentations = getColorPresentations(match.color, {
    useARGB: config.useARGB || isArgbSourceKind(match.sourceKind),
  })

  if (!presentations) {
    return null
  }

  return {
    ...(match.editMode ? { editMode: match.editMode } : {}),
    ...(match.references && { references: match.references }),
    originalColor: match.color,
    originalText: text.slice(match.start, match.end),
    presentations,
    ...(match.sourceKind ? { sourceKind: match.sourceKind } : {}),
    range: {
      start: match.start,
      end: match.end,
    },
    uri: filePath,
  }
}

/**
 * Cache completed hover matches, evicting oldest entries to respect the limit.
 */
function cacheCompletedMatches(
  matchCache: ColorHoverMatchCache,
  matchCacheKey: string,
  matches: ColorMatch[],
) {
  while (
    !matchCache.has(matchCacheKey) &&
    matchCache.size >= MAX_COLOR_HOVER_MATCH_CACHE_SIZE
  ) {
    const oldestKey = matchCache.keys().next().value

    if (oldestKey === undefined) {
      break
    }

    matchCache.delete(oldestKey)
  }

  matchCache.set(matchCacheKey, matches)
}

/**
 * Build markdown shown in the VS Code color hover.
 *
 * @param hover - Color strings, actions, and resolved references.
 * @param definitionLink - Optional link builder for navigable definitions.
 * @returns Trusted markdown body with command links.
 */
export function buildColorHoverMarkdown(
  hover: ColorHover,
  definitionLink?: (location: ColorReferenceLocation) => string | undefined,
): string {
  const { presentations } = hover
  const swatch = createColorSwatch(hover.originalColor, presentations)
  const table = [
    '| Format&ensp; | Value | &nbsp;Actions&nbsp; |',
    '| :--- | :--- | :---: |',
    ...HOVER_FORMATS.map(format => formatPresentationRow(hover, format)),
  ]

  if (canEditColor(hover)) {
    table.push(formatAlphaRow(hover))
  }

  const lines = [
    swatch !== null
      ? `![Color preview ${presentations.hex} at ${presentations.alpha} opacity](${swatch})`
      : '**Color Highlight**',
    table.join('\n'),
  ]

  if (hover.references && hover.references.length > 0) {
    lines.push(
      formatReferenceChain(hover.references, presentations.hex, definitionLink),
    )
  }

  return lines.join('\n\n')
}

function formatPresentationRow(
  hover: ColorHover,
  format: keyof typeof COPY_COMMANDS,
) {
  const value = hover.presentations[format]
  const label = format.toUpperCase()
  const actions = [
    action('copy', `Copy ${label}`, COPY_COMMANDS[format], value),
  ]

  if (
    canReplaceColor(hover) &&
    (format === 'hex' || !isNumericHex(hover.originalText))
  ) {
    actions.push(
      action('replace', `Replace with ${label}`, REPLACE_COMMANDS[format], {
        originalText: hover.originalText,
        range: hover.range,
        uri: hover.uri,
        value,
      }),
    )
  }

  return formatHoverRow(label, value, actions)
}

/**
 * Whether alpha edits are allowed for this source, including native syntax.
 */
function canEditColor(hover: ColorHover): boolean {
  return hover.editMode !== 'read-only'
}

/**
 * Whether generic CSS replacement syntax is valid for this source.
 */
function canReplaceColor(hover: ColorHover): boolean {
  return canEditColor(hover) && hover.editMode !== 'source'
}

function action(
  icon: keyof typeof actionIcons,
  title: string,
  command: string,
  payload: unknown,
) {
  return `[![${title}](${actionIcons[icon]})](${buildCommandLink(command, payload)} "${title}")`
}

function formatHoverRow(label: string, value: string, actions: string[]) {
  return `| ${label} | \`${value}\` | ${actions.join(' ')} |`
}

function formatAlphaRow(hover: ColorHover) {
  const basePayload = {
    originalColor: hover.originalColor,
    originalText: hover.originalText,
    range: hover.range,
    ...(hover.sourceKind ? { sourceKind: hover.sourceKind } : {}),
    uri: hover.uri,
  }

  return formatHoverRow('Alpha', hover.presentations.alpha, [
    action(
      'decrease',
      'Decrease opacity by 10 percentage points',
      ADJUST_ALPHA_COMMAND,
      {
        ...basePayload,
        delta: -0.1,
      },
    ),
    action(
      'increase',
      'Increase opacity by 10 percentage points',
      ADJUST_ALPHA_COMMAND,
      {
        ...basePayload,
        delta: 0.1,
      },
    ),
  ])
}

/**
 * Build a VS Code command URI with one serialized argument.
 *
 * @param command - Command identifier to invoke.
 * @param payload - Color string or edit arguments passed to the command.
 * @returns Encoded command URI suitable for a Markdown link.
 */
function buildCommandLink(command: string, payload: unknown): string {
  // Markdown link delimiters are left untouched by encodeURIComponent.
  const args = encodeURIComponent(JSON.stringify([payload]))
    .replaceAll('(', '%28')
    .replaceAll(')', '%29')

  return `command:${command}?${args}`
}

/**
 * Find the smallest color match that contains an offset.
 *
 * @param matches - Candidate color matches.
 * @param offset - Document offset to test.
 * @returns The innermost matching color range, if one exists.
 */
function findMatchAtOffset(
  matches: readonly ColorMatch[],
  offset: number,
): ColorMatch | undefined {
  let best: ColorMatch | undefined

  for (const match of matches) {
    if (
      offset >= match.start &&
      offset < match.end &&
      (!best || match.end - match.start < best.end - best.start)
    ) {
      best = match
    }
  }

  return best
}
