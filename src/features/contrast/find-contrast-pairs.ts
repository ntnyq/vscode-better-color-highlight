import type { StrategyContext } from '../../engine/detection'
import { isCancelled } from '../../shared/guards'
import { findCssContrastPairs } from './css-pairs'
import { findTailwindContrastPairs } from './tailwind-pairs'
import type { ResolvedContrastPair } from './types'

/**
 * Maximum document length in UTF-16 code units accepted for contrast analysis.
 */
const MAX_SOURCE_LENGTH = 512 * 1024

/**
 * Find deterministic same-context foreground/background color pairs.
 *
 * @param text - Complete source snapshot for both CSS and utility detection.
 * @param context - Document language, resolution settings, and cancellation
 *   state.
 * @returns Unique pairs in source order, or an empty list if cancelled or over
 *   the length limit.
 */
export async function findContrastPairs(
  text: string,
  context: StrategyContext,
): Promise<readonly ResolvedContrastPair[]> {
  if (text.length > MAX_SOURCE_LENGTH) {
    return []
  }

  if (isCancelled(context.signal)) {
    return []
  }

  const cssPairs = await findCssContrastPairs(text, context)

  if (isCancelled(context.signal)) {
    return []
  }

  const tailwindPairs = await findTailwindContrastPairs(text, context)

  if (isCancelled(context.signal)) {
    return []
  }

  const results = [cssPairs, tailwindPairs]
  const seen = new Set<string>()

  return results
    .flat()
    .toSorted((left, right) => pairStart(left) - pairStart(right))
    .filter(pair => {
      const key = [
        pair.contextKey,
        pair.foreground.range.start,
        pair.foreground.range.end,
        pair.background.range.start,
        pair.background.range.end,
      ].join(':')

      if (seen.has(key)) {
        return false
      }

      seen.add(key)

      return true
    })
}

/**
 * Return the earliest source offset in a foreground/background pair.
 */
function pairStart(pair: ResolvedContrastPair): number {
  return Math.min(pair.foreground.range.start, pair.background.range.start)
}
