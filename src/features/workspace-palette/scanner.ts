import { workspace } from 'vscode'
import type { CancellationToken, TextDocument, Uri } from 'vscode'
import type { ColorMatch, StrategyContext } from '../../engine/detection'
import {
  getStrategies,
  shouldProcessLanguage,
} from '../../engine/detection/registry'
import { runColorDetectors } from '../../engine/detection/run-detectors'
import type { NestedScopedConfigs } from '../../meta'
import { parseResolvedColor } from '../../shared/color/presentation'
import { readObjectConfigValue } from '../../shared/config-value'
import { isCancelled } from '../../shared/guards'
import { logger } from '../../shared/logger'
import { visitInOrder } from '../../shared/sequential'
import { createWorkspaceReadBudget } from '../../shared/workspace/read-budget'
import {
  groupWorkspaceColorOccurrences,
  MAX_PALETTE_COLOR_COUNT,
} from './model'
import type { WorkspaceColorOccurrence, WorkspacePaletteResult } from './types'

/**
 * Maximum workspace files considered before applying per-document filters.
 */
const MAX_CANDIDATE_COUNT = 256

/**
 * Request one extra URI to detect when the file limit truncates the search.
 */
const FIND_FILES_RESULT_LIMIT = MAX_CANDIDATE_COUNT + 1

/**
 * Hard byte limit checked against file metadata and the UTF-8 document text.
 */
const MAX_SOURCE_BYTE_LENGTH = 512 * 1024

/**
 * Number of leading UTF-16 code units inspected for a binary NUL marker.
 */
const BINARY_PROBE_LENGTH = 8 * 1024

/**
 * Maximum distinct dependency paths shared by all documents in one scan.
 */
const MAX_DEPENDENCY_READ_COUNT = 512

/**
 * Maximum unique valid color locations retained from a single document.
 */
const MAX_OCCURRENCES_PER_FILE = 2000

/**
 * Maximum occurrences stored across all colors and documents in a scan.
 */
const MAX_RETAINED_OCCURRENCE_COUNT = 20_000

/**
 * Snapshot of file filters and color detection settings for a workspace scan.
 */
export interface WorkspacePaletteScanConfig {
  /**
   * HEX overrides for the first 16 ANSI palette entries.
   */
  readonly ansiPalette: NestedScopedConfigs['ansiPalette']

  /**
   * Files, directories, and globs searched for custom property definitions.
   */
  readonly cssVariablePaths: readonly string[]

  /**
   * Selectors allowed to supply custom properties from other stylesheets.
   */
  readonly cssVariableTrustedSelectors: readonly string[]

  /**
   * Policy for scanning JSON tokens and strings, with off also disabling YAML
   * token detection.
   */
  readonly designTokenJsonMode: NestedScopedConfigs['designTokenJsonMode']

  /**
   * Language patterns to include, with exclusions prefixed by an exclamation
   * mark.
   */
  readonly languages: readonly string[]

  /**
   * Enable bare HSL triplets in the configured languages.
   */
  readonly matchHslWithNoFunction: boolean

  /**
   * Detect foreground and background colors in ANSI SGR sequences.
   */
  readonly matchAnsiEscapeCodes: boolean

  /**
   * Enable bare RGB triplets in the configured languages.
   */
  readonly matchRgbWithNoFunction: boolean

  /**
   * Enable named-color detection outside stylesheet languages when the matching
   * mode permits it.
   */
  readonly matchWords: boolean

  /**
   * Configured UTF-16 length limit. Nonpositive values disable this check while
   * the byte limit still applies.
   */
  readonly maxFileSize: number

  /**
   * Policy for distinguishing CSS color names from ordinary identifiers.
   */
  readonly namedColorMatchMode: NestedScopedConfigs['namedColorMatchMode']

  /**
   * Allow custom property lookups in configured external stylesheets.
   */
  readonly resolveCssVariablesAcrossFiles: boolean

  /**
   * Allow relative design token references in a trusted workspace.
   */
  readonly resolveDesignTokensAcrossFiles: boolean

  /**
   * Allow Sass variable lookup through stylesheet dependencies.
   */
  readonly resolveScssVariablesAcrossFiles: boolean

  /**
   * Language patterns eligible for bare RGB triplets.
   */
  readonly rgbWithNoFunctionLanguages: readonly string[]

  /**
   * Language patterns eligible for bare HSL triplets.
   */
  readonly hslWithNoFunctionLanguages: readonly string[]

  /**
   * Additional search roots for Sass module specifiers.
   */
  readonly scssLoadPaths: readonly string[]

  /**
   * Base palette version or automatic selection from Tailwind syntax.
   */
  readonly tailwindColorMode: NestedScopedConfigs['tailwindColorMode']

  /**
   * Configured sources for Tailwind theme declarations and imports.
   */
  readonly tailwindStylesheetPaths: readonly string[]

  /**
   * Interpret alpha first in eight-digit HEX literals handled by the generic
   * detector.
   */
  readonly useARGB: boolean

  /**
   * Nonempty glob excluding paths from the workspace search.
   */
  readonly workspacePaletteExclude: string

  /**
   * Nonempty glob selecting candidate workspace files.
   */
  readonly workspacePaletteInclude: string
}

/**
 * Running file counts and independent limits reported during palette discovery.
 */
export interface WorkspacePaletteProgress {
  /**
   * Whether a color or occurrence limit has restricted the scan so far.
   */
  readonly occurrenceTruncated: boolean

  /**
   * Sum of scanned and skipped files so far.
   */
  readonly processedFileCount: number

  /**
   * Documents that completed color detection, including those with no matches.
   */
  readonly scannedFileCount: number

  /**
   * Candidates excluded by filters, size limits, or access failures.
   */
  readonly skippedFileCount: number

  /**
   * Candidate count after applying the file limit and before document filters.
   */
  readonly totalFileCount: number

  /**
   * Whether the search returned more files than the candidate limit.
   */
  readonly truncated: boolean
}

/**
 * Matches and color identities retained across documents during a single scan.
 */
interface OccurrenceRetentionState {
  /**
   * Whether a per-file, distinct-color, or total occurrence limit was reached.
   */
  occurrenceTruncated: boolean

  /**
   * Valid source locations collected so far in scan order.
   */
  readonly occurrences: WorkspaceColorOccurrence[]

  /**
   * Color keys that can still receive occurrences after the distinct-color
   * limit is reached.
   */
  readonly retainedColors: Set<string>
}

/**
 * Settings and host capabilities supplied for a single palette scan.
 */
export interface ScanWorkspacePaletteOptions {
  /**
   * Cancel discovery and detection without returning a partial palette.
   */
  readonly cancellationToken: CancellationToken

  /**
   * Settings copied at scan start to isolate the run from later changes.
   */
  readonly config: WorkspacePaletteScanConfig

  /**
   * Optional observer of processed file counts and truncation flags.
   */
  readonly onProgress?: (progress: WorkspacePaletteProgress) => void

  /**
   * Whether detectors may perform trust-dependent cross-file lookups.
   */
  readonly workspaceIsTrusted: boolean
}

/**
 * Error reported for empty search patterns or a failed workspace glob search.
 */
export class WorkspacePaletteScanConfigurationError extends Error {
  /**
   * Stable error name for identifying palette configuration failures.
   */
  public readonly name = 'WorkspacePaletteScanConfigurationError'

  /**
   * Describe the failed search and retain its original error when available.
   *
   * @param message - Explanation of the invalid pattern or failed search.
   * @param options - Optional underlying error cause.
   */
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options)
  }
}

/**
 * Scan a deterministic, bounded set of workspace documents for colors.
 *
 * @param options - Search settings, trust state, progress callback, and
 *   cancellation token.
 * @returns A grouped palette with scan statistics, or null on cancellation.
 * @throws {WorkspacePaletteScanConfigurationError} If either glob is empty
 *   or the workspace search fails.
 */
export async function scanWorkspacePalette({
  cancellationToken,
  config: inputConfig,
  onProgress,
  workspaceIsTrusted,
}: ScanWorkspacePaletteOptions): Promise<WorkspacePaletteResult | null> {
  const config = createWorkspacePaletteScanConfig(inputConfig)
  const include = validateGlob(config.workspacePaletteInclude, 'include')
  const exclude = validateGlob(config.workspacePaletteExclude, 'exclude')

  const uris = await findWorkspaceUris(include, exclude, cancellationToken)

  if (!uris) {
    return null
  }

  const truncated = uris.length > MAX_CANDIDATE_COUNT
  const candidates = selectCandidates(uris)
  const retention: OccurrenceRetentionState = {
    occurrenceTruncated: false,
    occurrences: [],
    retainedColors: new Set(),
  }
  const workspaceReadBudget = createWorkspaceReadBudget(
    MAX_DEPENDENCY_READ_COUNT,
  )
  const progress = createProgressReporter(
    retention,
    candidates.length,
    truncated,
    onProgress,
  )
  const uriResult = await visitInOrder(
    candidates,
    createPaletteVisitor(
      {
        config,
        cancellationToken,
        workspaceIsTrusted,
        retention,
        workspaceReadBudget,
      },
      progress.reportProgress,
    ),
  )

  if (uriResult !== undefined && uriResult !== 'stop') {
    return uriResult
  }

  if (isCancelled(cancellationToken)) {
    return null
  }

  return groupWorkspaceColorOccurrences(retention.occurrences, {
    occurrenceTruncated: retention.occurrenceTruncated,
    ...progress.counts,
    truncated,
  })
}

/**
 * Retain valid unique occurrences within per-file, color, and total limits.
 */
function retainFileOccurrences(
  matches: readonly ColorMatch[],
  text: string,
  uri: string,
  state: OccurrenceRetentionState,
) {
  let truncated = false

  const seen = new Set<string>()
  let retainedCount = 0

  for (const match of matches) {
    if (!isValidMatchRange(match.start, match.end, text.length)) {
      continue
    }

    const key = `${match.start}:${match.end}:${match.color}`

    if (seen.has(key) || !parseResolvedColor(match.color)) {
      continue
    }

    if (retainedCount >= MAX_OCCURRENCES_PER_FILE) {
      truncated = true
      break
    }

    if (
      !state.retainedColors.has(match.color) &&
      state.retainedColors.size >= MAX_PALETTE_COLOR_COUNT
    ) {
      truncated = true
      continue
    }

    seen.add(key)

    if (state.occurrences.length >= MAX_RETAINED_OCCURRENCE_COUNT) {
      truncated = true
      break
    }

    state.retainedColors.add(match.color)
    state.occurrences.push({
      color: match.color,
      end: match.end,
      sourceText: text.slice(match.start, match.end),
      start: match.start,
      uri,
    })
    retainedCount++
  }

  return truncated
}

/**
 * Clone every scan-relevant setting into a plain immutable-by-ownership value.
 *
 * @param config - Live extension settings or a previous scan snapshot.
 * @returns A snapshot with independent copies of arrays and palette overrides.
 */
export function createWorkspacePaletteScanConfig(
  config: WorkspacePaletteScanConfig,
): WorkspacePaletteScanConfig {
  return {
    ...config,
    ansiPalette: {
      ...readObjectConfigValue(config, 'ansiPalette', {}),
    },
    cssVariablePaths: [...config.cssVariablePaths],
    cssVariableTrustedSelectors: [...config.cssVariableTrustedSelectors],
    hslWithNoFunctionLanguages: [...config.hslWithNoFunctionLanguages],
    languages: [...config.languages],
    rgbWithNoFunctionLanguages: [...config.rgbWithNoFunctionLanguages],
    scssLoadPaths: [...config.scssLoadPaths],
    tailwindStylesheetPaths: [...config.tailwindStylesheetPaths],
  }
}

/**
 * Find bounded workspace files, returning null on cancellation.
 */
async function findWorkspaceUris(
  include: string,
  exclude: string,
  cancellationToken: CancellationToken,
): Promise<readonly Uri[] | null> {
  if (isCancelled(cancellationToken)) {
    return null
  }

  try {
    const uris = await workspace.findFiles(
      include,
      exclude,
      FIND_FILES_RESULT_LIMIT,
      cancellationToken,
    )

    return isCancelled(cancellationToken) ? null : uris
  } catch (error) {
    if (isCancelled(cancellationToken)) {
      return null
    }

    throw new WorkspacePaletteScanConfigurationError(
      'The workspace palette include or exclude glob is invalid.',
      { cause: error },
    )
  }
}

/**
 * Exclude oversized, binary-looking, or language-filtered documents from scans.
 */
function shouldSkipDocument(
  text: string,
  languageId: string,
  config: WorkspacePaletteScanConfig,
): boolean {
  return (
    new TextEncoder().encode(text).byteLength > MAX_SOURCE_BYTE_LENGTH ||
    (config.maxFileSize > 0 && text.length > config.maxFileSize) ||
    text.slice(0, BINARY_PROBE_LENGTH).includes('\0') ||
    !shouldProcessLanguage(languageId, config.languages)
  )
}

/**
 * Compare strings by code-unit order for deterministic sorting.
 */
function compareCodeUnits(left: string, right: string): number {
  if (left < right) {
    return -1
  }

  if (left > right) {
    return 1
  }

  return 0
}

/**
 * Reject an empty workspace scan glob and return the original pattern.
 */
function validateGlob(value: string, name: 'exclude' | 'include'): string {
  if (value.trim().length === 0) {
    throw new WorkspacePaletteScanConfigurationError(
      `The workspace palette ${name} glob must not be empty.`,
    )
  }

  return value
}

/**
 * Check that a match is a nonempty integer range within the source text.
 */
function isValidMatchRange(
  start: number,
  end: number,
  length: number,
): boolean {
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end > start &&
    end <= length
  )
}

async function openCandidate(uri: Uri, token: CancellationToken) {
  try {
    const stat = await workspace.fs.stat(uri)

    if (isCancelled(token) || stat.size > MAX_SOURCE_BYTE_LENGTH) {
      return undefined
    }

    return await workspace.openTextDocument(uri)
  } catch {
    return undefined
  }
}

interface PaletteScanContext {
  config: WorkspacePaletteScanConfig
  cancellationToken: CancellationToken
  workspaceIsTrusted: boolean
  retention: OccurrenceRetentionState
  workspaceReadBudget: ReturnType<typeof createWorkspaceReadBudget>
}

function createPaletteVisitor(
  input: PaletteScanContext,
  reportProgress: (result?: 'skipped' | 'scanned') => void,
) {
  const { config, cancellationToken, retention } = input

  return async (uri: Uri) => {
    if (retention.occurrences.length >= MAX_RETAINED_OCCURRENCE_COUNT) {
      retention.occurrenceTruncated = true
      reportProgress()

      return 'stop' as const
    }

    if (isCancelled(cancellationToken)) {
      return null
    }

    const document = await openCandidate(uri, cancellationToken)

    if (isCancelled(cancellationToken)) {
      return null
    }

    if (!document) {
      reportProgress('skipped')

      return undefined
    }

    const text = document.getText()

    if (shouldSkipDocument(text, document.languageId, config)) {
      reportProgress('skipped')

      return undefined
    }

    const context = paletteStrategyContext(input, document)

    if (isCancelled(cancellationToken)) {
      return null
    }

    const matches = await runColorDetectors({
      context,
      detectors: getStrategies(
        document.languageId,
        config,
        document.uri.toString(),
      ),
      onDetectorError: message => logger.error(message),
      text,
    })

    if (isCancelled(cancellationToken)) {
      return null
    }

    if (
      retainFileOccurrences(matches, text, document.uri.toString(), retention)
    ) {
      retention.occurrenceTruncated = true
    }

    reportProgress('scanned')

    return undefined
  }
}

function paletteStrategyContext(
  input: PaletteScanContext,
  document: TextDocument,
) {
  const { config, cancellationToken, workspaceReadBudget, workspaceIsTrusted } =
    input
  const context: StrategyContext = {
    signal: cancellationToken,
    ansiPalette: config.ansiPalette,
    languageId: document.languageId,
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
    workspaceIsTrusted,
    workspaceReadBudget,
  }

  return context
}

function selectCandidates(uris: readonly Uri[]) {
  const candidates = uris
    .toSorted((left, right) =>
      compareCodeUnits(left.toString(), right.toString()),
    )
    .slice(0, MAX_CANDIDATE_COUNT)

  return candidates
}

function createProgressReporter(
  retention: OccurrenceRetentionState,
  totalFileCount: number,
  truncated: boolean,
  onProgress: ScanWorkspacePaletteOptions['onProgress'],
) {
  const counts = { scannedFileCount: 0, skippedFileCount: 0 }
  const reportProgress = (result?: 'skipped' | 'scanned') => {
    if (result === 'scanned') {
      counts.scannedFileCount++
    }

    if (result === 'skipped') {
      counts.skippedFileCount++
    }

    const { scannedFileCount, skippedFileCount } = counts

    onProgress?.({
      occurrenceTruncated: retention.occurrenceTruncated,
      processedFileCount: scannedFileCount + skippedFileCount,
      scannedFileCount,
      skippedFileCount,
      totalFileCount,
      truncated,
    })
  }

  return {
    counts,
    reportProgress,
  }
}
