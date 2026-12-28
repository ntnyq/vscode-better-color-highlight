import type { ColorMatch } from '../../engine/detection'
import { groupColorMatchesWithinLimits } from '../../engine/detection/color-match'
import { config } from '../../extension/config'
import { logger } from '../../shared/logger'
import {
  cancelSwatchQuery,
  coveredMatches,
  reconcileSwatches,
} from '../color-provider/swatch-coverage'
import type { DocumentView } from './document-view'
import {
  MAX_HIGHLIGHT_COLOR_COUNT,
  MAX_HIGHLIGHT_MATCH_COUNT,
  logHighlightTruncation,
  applyDecorations,
} from './highlight-run'
import { setHighlightState } from './state'
import type { useNativeDotLimit } from './use-native-dot-limit'

export interface RenderSettings {
  swatchSettings: ReturnType<typeof useNativeDotLimit>
}

function prepareGroups(filePath: string, matches: readonly ColorMatch[]) {
  const groupedMatches = groupColorMatchesWithinLimits(matches, {
    maxColorCount: MAX_HIGHLIGHT_COLOR_COUNT,
    maxMatchCount: MAX_HIGHLIGHT_MATCH_COUNT,
  })
  const { groups, matchCount, truncated } = groupedMatches
  const colors = Object.keys(groups)

  if (config.debug) {
    const colorCount = colors.length

    logger.info(
      `[debug] Found ${matchCount} matches with ${colorCount} unique colors in ${filePath}`,
    )
    logHighlightTruncation(filePath, {
      detectedMatchCount: matches.length,
      retainedMatchCount: matchCount,
      retainedColorCount: colorCount,
      truncated,
    })

    for (const [color, colorMatches] of Object.entries(groups)) {
      logger.info(`[debug]   ${color}: ${colorMatches.length} occurrence(s)`)
    }
  }

  return {
    groups,
    matchCount,
    colors,
    retained: Object.values(groups).flat(),
  }
}

/** Reuse detected matches while marker settings and native coverage change. */
export function createRenderer(
  view: DocumentView,
  matches: readonly ColorMatch[],
  request: RenderSettings,
  isStale: () => boolean,
) {
  const doc = view.document
  const plan = prepareGroups(doc.uri.fsPath, matches)
  let revision = 0
  let lastSignature: string | undefined
  const paint = createPainter(view, plan)

  let coverage: ReadonlySet<ColorMatch> | undefined
  const checks = createIdleChecks(request, matches.length)

  async function render() {
    if (isStale()) {
      return
    }

    const settings = request.swatchSettings()
    const signature = JSON.stringify(settings)
    const { nativeLimit: limit, dots, picker } = settings

    // A style-only change can reuse the pending or completed coverage query.
    if (lastSignature === signature) {
      paint(coverage)

      return
    }

    lastSignature = signature
    checks.begin()
    const run = ++revision
    const current = () => !isStale() && run === revision

    if (!limit || !plan.matchCount || !dots) {
      coverage = undefined
      paint()

      await syncPicker(doc, signature, limit > 0 && plan.matchCount > 0)

      return
    }

    const nativeMatches = await coveredMatches(
      doc,
      plan.retained,
      { limit, runSignature: signature },
      expired => {
        if (!current()) {
          return
        }

        if (expired) {
          checks.expire()
          coverage = undefined
        }

        paint(coverage)
      },
    )

    if (current()) {
      if (!picker) {
        checks.schedule(nativeMatches)
      }

      coverage = nativeMatches
      paint(coverage)
    }
  }

  return Object.assign(render, { dispose: () => checks.cancel() })
}

async function syncPicker(
  doc: DocumentView['document'],
  signature: string,
  enabled: boolean,
) {
  if (enabled) {
    await reconcileSwatches(doc, signature)
  } else {
    cancelSwatchQuery(doc)
  }
}

// No provider registration event is exposed. Cover delayed activation with a
// finite burst, renewed by focus, active editor, configuration or text changes.
function createIdleChecks(request: RenderSettings, count: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const delays = count >= 1000 ? [1000] : [500, 1000, 2000]
  let index = 0
  let scheduled = false

  function cancel() {
    clearTimeout(timer)
    timer = undefined
  }

  return {
    cancel,
    begin() {
      cancel()

      if (!scheduled) {
        index = 0
      }

      scheduled = false
    },
    expire() {
      // Accept the late result without starting another idle query.
      index = delays.length
    },
    schedule(result?: ReadonlySet<ColorMatch>) {
      // An empty response is valid. A rejected request ends this burst.
      if (result === undefined) {
        return
      }

      if (index < delays.length && request.swatchSettings.isFocused()) {
        timer = setTimeout(() => {
          if (request.swatchSettings.isFocused()) {
            scheduled = true
            request.swatchSettings.refresh()
          }
        }, delays[index++])
      }
    },
  }
}

function sameCoverage(
  a?: ReadonlySet<ColorMatch>,
  b?: ReadonlySet<ColorMatch>,
) {
  return (
    (a?.size ?? 0) === (b?.size ?? 0) &&
    (!a || [...a].every(match => b?.has(match) === true))
  )
}

function createPainter(
  view: DocumentView,
  { groups, matchCount, colors }: ReturnType<typeof prepareGroups>,
) {
  const doc = view.document
  let previous: ReadonlySet<ColorMatch> | undefined
  let style: string | undefined

  return function paint(nativeMatches?: ReadonlySet<ColorMatch>) {
    const { markerType, markRuler, debug } = config
    const nextStyle = `${markerType}:${markRuler}`

    if (style === nextStyle && sameCoverage(previous, nativeMatches)) {
      return
    }

    previous = nativeMatches
    style = nextStyle
    view.render((editors, cache) => {
      const dotCount = applyDecorations({ doc, editors }, cache, groups, {
        nativeMatches,
        matchCount,
        markerType,
        markRuler,
        debug,
      })

      setHighlightState({
        dotCount,
        colorCount: colors.length,
        colors,
        languageId: doc.languageId,
        matchCount,
        uri: doc.uri.toString(),
      })
    })
  }
}
