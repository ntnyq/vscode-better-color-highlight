import { waitFor } from '@ntnyq/utils'
import { isCancelled, isNonEmptyString } from '../../../shared/guards'
import { visitInOrder } from '../../../shared/sequential'
import type { ColorDefinitionTarget } from '../../definition/types'
import type { ColorReference, ColorMatch } from '../../detection'
import {
  scanCssColorFunctions,
  parseCssColorExpression,
  formatCssColor,
} from '../css-color/parser'
import {
  type ResolveCssVarMatchOptions,
  indexCssVarOptions,
  selectIndexedCssVarDeclaration,
} from './cascade'
import {
  createExpansionBudget,
  expandCssColorVariables,
  resolveCssVarUsage,
} from './expansion'
import type { CssVarDeclaration } from './parser'
import {
  findCssVarUsages,
  getOutermostCssVarUsages,
  isSkippedCssCustomPropertyValueUsage,
  findInnermostCssVarUsage,
} from './usages'

export {
  type ResolveCssVarMatchOptions,
  selectCssVarDeclaration,
} from './cascade'
export {
  type CssVarUsage,
  CSS_VAR_CALL_REGEX,
  type CssVarSourceContext,
  findCssVarUsages,
} from './usages'

/**
 * Result of selecting a declaration before evaluating its value.
 */
export type CssVarCandidateResolution =
  | {
      readonly status: 'found'
      readonly declaration: CssVarDeclaration
    }
  | {
      readonly status: 'missing'
    }
  | {
      readonly status: 'ambiguous'
    }

/**
 * Color lookup outcome distinguishing missing or invalid bindings from
 * ambiguity and valid non-color values.
 */
export type CssVarResolution =
  | {
      readonly status: 'resolved'
      readonly color: string
      readonly references?: readonly ColorReference[]
    }
  | {
      readonly status: 'missing'
    }
  | {
      readonly status: 'ambiguous'
    }
  | {
      readonly status: 'invalid'
    }
  | {
      readonly status: 'non-color'
    }

/**
 * After the first batch, allow a few milliseconds of work between timer
 * yields. Fast lookups still check cancellation on every iteration.
 */
const YIELD_INTERVAL_MS = 4

/**
 * Resolve CSS custom property usages in document text to highlight colors.
 *
 * @param text - Document text to scan
 * @param input - Current-file and external declaration sets
 * @returns Color matches for resolvable `var(...)` usages
 */
export async function resolveCssVarMatches(
  text: string,
  input: ResolveCssVarMatchOptions,
): Promise<ColorMatch[]> {
  if (isCancelled(input.strategyContext?.signal)) {
    return []
  }

  const usages = findCssVarUsages(text)

  if (usages.length === 0) {
    return []
  }

  const options = indexCssVarOptions(input)
  const matches: ColorMatch[] = []
  const checkpoint = createScanCheckpoint()
  const scan = { options, matches, usages, checkpoint }

  if (await collectFunctionMatches(text, scan)) {
    return []
  }

  if (await collectUsageMatches(text, scan)) {
    return []
  }

  return isCancelled(options.strategyContext?.signal) ? [] : matches
}

interface CssVarScan {
  options: ReturnType<typeof indexCssVarOptions>
  usages: ReturnType<typeof findCssVarUsages>
  matches: ColorMatch[]
  checkpoint: () => Promise<void> | undefined
}

/** Share one yield interval across color-function and standalone variable scans. */
function createScanCheckpoint() {
  let workCount = 0
  let nextYieldAt = 0

  return () => {
    if (++workCount % 256 !== 0 || performance.now() < nextYieldAt) {
      return undefined
    }

    return waitFor(0).then(() => {
      nextYieldAt = performance.now() + YIELD_INTERVAL_MS

      return undefined
    })
  }
}

function collectFunctionMatches(
  text: string,
  { usages, options, matches, checkpoint }: CssVarScan,
) {
  let usageIndex = 0
  const candidates = scanCssColorFunctions(text).toSorted(
    (a, b) => a.start - b.start,
  )

  return visitInOrder(candidates, candidate => {
    const pause = checkpoint()

    return pause ? pause.then(() => collect(candidate)) : collect(candidate)
  })

  function collect(candidate: (typeof candidates)[number]) {
    if (isCancelled(options.strategyContext?.signal)) {
      return true
    }

    while (usages[usageIndex]?.originRange.start < candidate.start) {
      usageIndex++
    }

    const usage = usages.at(usageIndex)

    if (!usage || usage.originRange.end > candidate.end) {
      return undefined
    }

    const expanded = expandCssColorVariables(candidate.source, {
      context: usage,
      options,
      seen: new Set(),
      depth: 0,
      claimExpansion: createExpansionBudget(),
    })

    if (expanded.status !== 'resolved') {
      return undefined
    }

    const parsed = parseCssColorExpression(expanded.value)

    if (parsed) {
      matches.push({
        start: candidate.start,
        end: candidate.end,
        color: formatCssColor(parsed),
        ...(expanded.references && { references: expanded.references }),
      })
    }

    return undefined
  }
}

function collectUsageMatches(
  text: string,
  { usages, options, matches, checkpoint }: CssVarScan,
) {
  let scannedOffset = 0
  let declarationStart = -1

  return visitInOrder(getOutermostCssVarUsages(usages), async usage => {
    const pause = checkpoint()

    if (pause) {
      await pause
    }

    if (isCancelled(options.strategyContext?.signal)) {
      return true
    }

    for (; scannedOffset < usage.originRange.start; scannedOffset++) {
      if (isBoundary(text, scannedOffset)) {
        declarationStart = scannedOffset
      }
    }

    if (isSkippedCssCustomPropertyValueUsage(text, usage, declarationStart)) {
      return undefined
    }

    const result = await resolveCssVarUsage(usage, {
      context: usage,
      options,
      seen: new Set(),
      depth: 0,
      canUseInvalidFallback: true,
    })

    if (result.status !== 'resolved') {
      return undefined
    }

    matches.push({
      start: usage.originRange.start,
      end: usage.originRange.end,
      color: result.color,
      ...(result.references && { references: result.references }),
    })

    return undefined
  })
}

function isBoundary(text: string, scannedOffset: number) {
  return (
    text[scannedOffset] === ';' ||
    text[scannedOffset] === '{' ||
    text[scannedOffset] === '}'
  )
}

/**
 * Resolve the CSS variable usage at an offset to its color-valued declaration.
 *
 * @param text - Document text containing the usage
 * @param offset - Offset within the `var(...)` call
 * @param input - Current-file and external declaration sets
 * @returns Definition target, or null when resolution is unsafe or non-color
 */
export async function resolveCssVarDefinition(
  text: string,
  offset: number,
  input: ResolveCssVarMatchOptions,
): Promise<ColorDefinitionTarget | null> {
  if (isCancelled(input.strategyContext?.signal)) {
    return null
  }

  const options = indexCssVarOptions(input)
  const usage = findInnermostCssVarUsage(findCssVarUsages(text), offset)

  if (!usage) {
    return null
  }

  const candidate = selectIndexedCssVarDeclaration(usage.name, options, usage)

  if (
    candidate.status !== 'found' ||
    !isNonEmptyString(candidate.declaration.filePath)
  ) {
    return null
  }

  const resolution = await resolveCssVarUsage(
    { name: usage.name },
    {
      context: usage,
      options,
      seen: new Set(),
      depth: 0,
      canUseInvalidFallback: false,
    },
  )

  if (
    resolution.status !== 'resolved' ||
    isCancelled(options.strategyContext?.signal)
  ) {
    return null
  }

  return {
    originRange: usage.originRange,
    targetFilePath: candidate.declaration.filePath,
    targetRange: {
      start: candidate.declaration.nameRange.start,
      end: candidate.declaration.valueRange.end,
    },
    targetSelectionRange: candidate.declaration.nameRange,
    ...(candidate.declaration.sourceText === undefined
      ? {}
      : { targetText: candidate.declaration.sourceText }),
  }
}
