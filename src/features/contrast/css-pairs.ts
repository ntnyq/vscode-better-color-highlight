import type {
  StrategyContext,
  ColorMatch,
  ColorDetector,
} from '../../engine/detection'
import {
  findHexARGB,
  findHexRGBA,
  findColorFunctions,
  findHwb,
  findNamedColors,
  findCssVars,
  findLessVars,
  findScssVars,
  findStylusVars,
} from '../../engine/strategies'
import { parseResolvedColor } from '../../shared/color/presentation'
import { isCancelled, isNonEmptyString } from '../../shared/guards'
import { visitInOrder } from '../../shared/sequential'
import {
  type CssCandidatePair,
  collectBlockCandidatePairs,
  collectDeclarationPair,
  type CssCandidate,
} from './declarations'
import { evaluateColorContrast } from './evaluate'
import type { MarkupContexts } from './markup-contexts'
import {
  MARKUP_LANGUAGES,
  collectStaticMarkupContexts,
} from './markup-contexts'
import {
  isStaticAttributeValue,
  createEmbeddedCssProjection,
  createNamedColorProjection,
} from './projection'
import type { ResolvedContrastPair, ResolvedContrastColor } from './types'

/**
 * Languages scanned as standalone stylesheets for contrast pairs.
 */
const STYLE_LANGUAGES = new Set([
  'css',
  'less',
  'sass',
  'scss',
  'styl',
  'stylus',
])

/**
 * Resolve deterministic CSS declaration pairs from one bounded source.
 *
 * @param text - Stylesheet or markup document with embedded CSS.
 * @param context - Language and parser settings used to resolve declarations.
 * @returns Foreground and background colors from the same block or inline style
 *   with determinate contrast.
 */
export async function findCssContrastPairs(
  text: string,
  context: StrategyContext,
): Promise<ResolvedContrastPair[]> {
  const isStandalone = STYLE_LANGUAGES.has(context.languageId)
  const isMarkup = MARKUP_LANGUAGES.has(context.languageId)

  if (!isStandalone && !isMarkup) {
    return []
  }

  const markup = isMarkup
    ? collectStaticMarkupContexts(text, context.languageId)
    : { attributes: [], styles: [] }
  const candidates: CssCandidatePair[] = []

  if (isStandalone) {
    candidates.push(...collectBlockCandidatePairs(text, 0, text.length, 'css'))
  } else {
    collectStylePairs(markup, candidates, text, context)
  }

  if (candidates.length === 0) {
    return []
  }

  const resolutionContext: StrategyContext = isStandalone
    ? context
    : {
        ...context,
        languageId: 'css',
        namedColorMatchMode: 'always',
      }
  const resolutionText = isStandalone
    ? text
    : createEmbeddedCssProjection(text, markup, context.languageId)
  const matches = await runCssDetectorsOnce(resolutionText, resolutionContext)
  const colorsByRange = indexMatchesByRange(matches)

  return candidates.flatMap(candidate => {
    const foreground = resolveCandidate(
      text,
      candidate.foreground,
      colorsByRange,
    )
    const background = resolveCandidate(
      text,
      candidate.background,
      colorsByRange,
    )

    return foreground && background && isDeterminate(foreground, background)
      ? [
          {
            background,
            contextKey: candidate.background.contextKey,
            foreground,
            variantKey: '',
          },
        ]
      : []
  })
}

function collectStylePairs(
  markup: MarkupContexts,
  candidates: CssCandidatePair[],
  text: string,
  context: StrategyContext,
) {
  for (const style of markup.styles) {
    candidates.push(
      ...collectBlockCandidatePairs(
        text,
        style.start,
        style.end,
        style.contextPrefix,
      ),
    )
  }

  for (const attribute of markup.attributes) {
    if (
      attribute.name !== 'style' ||
      !isStaticAttributeValue(text, attribute, context.languageId)
    ) {
      continue
    }

    const pair = collectDeclarationPair(
      text,
      attribute.valueStart,
      attribute.valueEnd,
      `inline:${attribute.valueStart}`,
    )

    if (pair) {
      candidates.push(pair)
    }
  }
}

/**
 * Run applicable CSS color detectors once, tolerating failures and
 * cancellation.
 */
async function runCssDetectorsOnce(
  text: string,
  context: StrategyContext,
): Promise<ColorMatch[]> {
  if (isCancelled(context.signal)) {
    return []
  }

  const detectors = cssDetectors(context)
  const namedColorText = createNamedColorProjection(text)

  if (context.signal) {
    const matches: ColorMatch[] = []

    const detectorResult = await visitInOrder(detectors, async detector => {
      if (isCancelled(context.signal)) {
        return []
      }

      try {
        const result = await detector(
          detector === findNamedColors ? namedColorText : text,
          context,
        )

        if (isCancelled(context.signal)) {
          return []
        }

        for (const match of result) {
          matches.push(match)
        }
      } catch {
        if (isCancelled(context.signal)) {
          return []
        }
      }

      return undefined
    })

    if (detectorResult !== undefined) {
      return detectorResult
    }

    return matches
  }

  const results = await Promise.all(
    detectors.map(async detector => {
      try {
        return await detector(
          detector === findNamedColors ? namedColorText : text,
          context,
        )
      } catch {
        return []
      }
    }),
  )

  return results.flat()
}

function cssDetectors(context: StrategyContext) {
  const detectors: ColorDetector[] = [
    context.useARGB === true ? findHexARGB : findHexRGBA,
    findColorFunctions,
    findHwb,
  ]

  if (context.namedColorMatchMode !== 'never') {
    detectors.push(findNamedColors)
  }

  if (['css', 'less', 'scss'].includes(context.languageId)) {
    detectors.push(findCssVars)
  }

  if (context.languageId === 'less') {
    detectors.push(findLessVars)
  } else if (context.languageId === 'scss') {
    detectors.push(findScssVars)
  } else if (context.languageId === 'styl' || context.languageId === 'stylus') {
    detectors.push(findStylusVars)
  }

  return detectors
}

/**
 * Index distinct detected colors by their exact source ranges.
 */
function indexMatchesByRange(
  matches: readonly ColorMatch[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const indexed = new Map<string, Set<string>>()

  for (const match of matches) {
    const key = `${match.start}:${match.end}`
    const colors = indexed.get(key) ?? new Set<string>()

    colors.add(match.color)
    indexed.set(key, colors)
  }

  return indexed
}

/**
 * Resolve a candidate only when its exact range has one detected color.
 */
function resolveCandidate(
  text: string,
  candidate: CssCandidate,
  colorsByRange: ReadonlyMap<string, ReadonlySet<string>>,
): ResolvedContrastColor | null {
  const colors = colorsByRange.get(`${candidate.start}:${candidate.end}`)

  if (colors?.size !== 1) {
    return null
  }

  const color = colors.values().next().value

  return isNonEmptyString(color)
    ? {
        color,
        originalText: text.slice(candidate.start, candidate.end),
        range: { end: candidate.end, start: candidate.start },
      }
    : null
}

/**
 * Check whether both colors parse and produce a determinate contrast result.
 */
function isDeterminate(
  foreground: ResolvedContrastColor,
  background: ResolvedContrastColor,
): boolean {
  const parsedForeground = parseResolvedColor(foreground.color)
  const parsedBackground = parseResolvedColor(background.color)

  return Boolean(
    parsedForeground &&
    parsedBackground &&
    evaluateColorContrast(parsedForeground, parsedBackground).kind ===
      'determinate',
  )
}
