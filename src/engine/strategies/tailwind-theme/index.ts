import { rgbString } from '../../../shared/color'
import { isNonEmptyString, isCancelled } from '../../../shared/guards'
import type { ColorMatch, StrategyContext } from '../../detection'
import { resolveTailwindColorValueImmediately } from './color'
import { parseTailwindThemeSource } from './parser'
import {
  resolveTailwindTheme,
  resolveTailwindThemeImmediately,
} from './resolver'
import { loadTailwindThemeSources } from './sources'
import type { TailwindColorTheme } from './types'
import {
  findTailwindColorUtilities,
  type TailwindColorUtility,
} from './utility'

/**
 * Detection settings with optional palette overrides for standalone utility
 * scans.
 */
type TailwindDetectorContext = Partial<StrategyContext> & {
  readonly hasV4Signal?: boolean
  readonly mode?: 'auto' | 'v3' | 'v4'
}

/**
 * A parsed utility and the display color obtained from the active theme.
 */
export interface ResolvedTailwindColorUtility {
  /**
   * Resolved rgb() or rgba() value after applying the opacity modifier.
   */
  readonly color: string

  /**
   * Original token range, variants, and value used for contrast checks and
   * highlighting.
   */
  readonly utility: TailwindColorUtility
}

/**
 * Detect Tailwind color utilities from the current or configured theme.
 *
 * @param text - Document containing utilities and any local theme declarations.
 * @returns Read-only color matches resolved without external files.
 */
export function findTailwindThemeColors(text: string): ColorMatch[]

/**
 * Detect Tailwind utility colors with optional configured theme loading.
 *
 * @param text - Current document containing the utility tokens.
 * @param context - Theme mode, source paths, and permissions for dependency
 *   reads.
 * @returns Matches immediately for local themes or asynchronously for
 *   configured sources.
 */
export function findTailwindThemeColors(
  text: string,
  context: TailwindDetectorContext,
): ColorMatch[] | Promise<ColorMatch[]>

/**
 * Detect Tailwind utility colors with optional configured theme loading.
 *
 * @param text - Source to scan for Tailwind utilities.
 * @param context - Optional palette and stylesheet settings.
 * @returns Read-only matches covering complete utilities, including their
 *   variants.
 */
export function findTailwindThemeColors(
  text: string,
  context?: TailwindDetectorContext,
): ColorMatch[] | Promise<ColorMatch[]> {
  const resolved = resolveTailwindColorUtilities(text, context)

  return resolved instanceof Promise
    ? projectResolvedUtilities(resolved)
    : toColorMatches(resolved)
}

/**
 * Resolve Tailwind utility colors and retain their parsed source metadata.
 *
 * @param text - Document containing utility tokens and any embedded theme.
 * @returns Resolved utilities using the local theme and base palette.
 */
export function resolveTailwindColorUtilities(
  text: string,
): ResolvedTailwindColorUtility[]

/**
 * Resolve Tailwind utilities, loading configured sources when applicable.
 *
 * @param text - Source snapshot used for token offsets.
 * @param context - Theme mode and permissions for external stylesheets.
 * @returns Resolved utilities or a promise when configured sources must be
 *   loaded.
 */
export function resolveTailwindColorUtilities(
  text: string,
  context?: TailwindDetectorContext,
): ResolvedTailwindColorUtility[] | Promise<ResolvedTailwindColorUtility[]>

/**
 * Resolve Tailwind utilities against a local or configured color theme.
 *
 * @param text - Document containing the candidate utilities.
 * @param context - Theme selection and optional dependency settings.
 * @returns Parsed utilities paired with their colors after applying opacity.
 */
export function resolveTailwindColorUtilities(
  text: string,
  context?: TailwindDetectorContext,
): ResolvedTailwindColorUtility[] | Promise<ResolvedTailwindColorUtility[]> {
  const normalizedContext = normalizeContext(context)

  if (shouldLoadConfiguredTheme(normalizedContext)) {
    return findWithConfiguredTheme(text, normalizedContext)
  }

  const utilities = findTailwindColorUtilities(text)

  if (utilities.length === 0) {
    return []
  }

  const source = parseTailwindThemeSource(text, normalizedContext.filePath)
  const theme = resolveTailwindThemeImmediately([source], {
    mode: normalizedContext.tailwindColorMode,
  })

  return resolveUtilities(utilities, theme)
}

/**
 * Load configured theme sources and resolve utilities unless cancelled.
 */
async function findWithConfiguredTheme(
  text: string,
  context: StrategyContext,
): Promise<ResolvedTailwindColorUtility[]> {
  if (isCancelled(context.signal)) {
    return []
  }

  const utilities = findTailwindColorUtilities(text)

  if (utilities.length === 0) {
    return []
  }

  const sources = await loadTailwindThemeSources(text, context)

  if (isCancelled(context.signal)) {
    return []
  }

  const theme = await resolveTailwindTheme(sources, {
    mode: context.tailwindColorMode,
  })

  if (isCancelled(context.signal)) {
    return []
  }

  return resolveUtilities(utilities, theme)
}

/**
 * The scanner emits each token range once. Reuse decoded arbitrary colors
 * within this document, applying opacity separately for each occurrence.
 */
function resolveUtilities(
  utilities: readonly TailwindColorUtility[],
  theme: TailwindColorTheme,
): ResolvedTailwindColorUtility[] {
  const matches: ResolvedTailwindColorUtility[] = []
  const arbitraryColors = new Map<string, string | null>()

  for (const utility of utilities) {
    const baseColor = resolveUtilityColor(utility, theme, arbitraryColors)

    if (!isNonEmptyString(baseColor)) {
      continue
    }

    const alpha = parseOpacityModifier(utility.opacity)

    if (utility.opacity !== undefined && alpha === undefined) {
      continue
    }

    const color = alpha === undefined ? baseColor : applyAlpha(baseColor, alpha)

    if (isNonEmptyString(color)) {
      matches.push({ color, utility })
    }
  }

  return matches
}

/**
 * Project resolved Tailwind utilities into detector color matches.
 */
function toColorMatches(
  resolved: readonly ResolvedTailwindColorUtility[],
): ColorMatch[] {
  return resolved.map(({ color, utility }) => ({
    color,
    editMode: 'read-only',
    end: utility.end,
    start: utility.start,
  }))
}

/**
 * Await resolved Tailwind utilities and project them into color matches.
 */
async function projectResolvedUtilities(
  resolved: Promise<readonly ResolvedTailwindColorUtility[]>,
): Promise<ColorMatch[]> {
  return toColorMatches(await resolved)
}

/**
 * Resolve an arbitrary color or look up a named theme color for a utility.
 */
function resolveUtilityColor(
  utility: TailwindColorUtility,
  theme: TailwindColorTheme,
  arbitraryColors: Map<string, string | null>,
): string | null {
  if (utility.kind === 'arbitrary') {
    const cached = arbitraryColors.get(utility.value)

    if (cached !== undefined) {
      return cached
    }

    const color = resolveTailwindColorValueImmediately(utility.value)

    arbitraryColors.set(utility.value, color)

    return color
  }

  const name =
    utility.kind === 'property' && utility.value.startsWith('--color-')
      ? utility.value.slice('--color-'.length)
      : utility.value

  return theme.colors.get(name)?.value ?? null
}

/**
 * Fill detector context defaults and apply explicit Tailwind v4 signals.
 */
function normalizeContext(
  context: TailwindDetectorContext = {},
): StrategyContext {
  const requestedMode = context.mode ?? context.tailwindColorMode ?? 'auto'

  return {
    ...context,
    languageId: context.languageId ?? 'plaintext',
    tailwindColorMode:
      requestedMode === 'auto' && context.hasV4Signal === true
        ? 'v4'
        : requestedMode,
  }
}

/**
 * Check whether trusted configured theme sources can be loaded.
 */
function shouldLoadConfiguredTheme(context: StrategyContext): boolean {
  return Boolean(
    context.workspaceIsTrusted === true &&
    isNonEmptyString(context.filePath) &&
    context.tailwindStylesheetPaths?.length,
  )
}

/**
 * Parse a static Tailwind opacity modifier and clamp it to zero through one.
 */
function parseOpacityModifier(value: string | undefined): number | undefined {
  if (value === undefined || value.startsWith('(')) {
    return undefined
  }

  const arbitrary = value.startsWith('[') && value.endsWith(']')
  const normalized = arbitrary ? value.slice(1, -1) : value

  if (!/^(?:\d+(?:\.\d+)?|\.\d+)%?$/u.test(normalized)) {
    return undefined
  }

  let numericValue: number

  if (normalized.endsWith('%')) {
    numericValue = Number(normalized.slice(0, -1)) / 100
  } else {
    numericValue = Number(normalized)

    if (!arbitrary) {
      numericValue /= 100
    }
  }

  return Number.isFinite(numericValue)
    ? Math.min(Math.max(numericValue, 0), 1)
    : undefined
}

/**
 * Multiply a serialized RGB color's existing alpha by the utility opacity.
 */
function applyAlpha(color: string, alpha: number): string | null {
  const channels = color.match(
    /^rgba?\((?<red>\d+), (?<green>\d+), (?<blue>\d+)(?:, (?<alpha>[\d.]+))?\)$/u,
  )
  const red = channels?.groups?.red
  const green = channels?.groups?.green
  const blue = channels?.groups?.blue
  const existingAlpha = readAlpha(channels)

  return channels
    ? rgbString(Number(red), Number(green), Number(blue), existingAlpha * alpha)
    : null
}

function readAlpha(channels: RegExpMatchArray | null) {
  return Number(channels?.groups?.alpha ?? 1)
}
