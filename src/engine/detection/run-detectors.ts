import { isCancelled } from '../../shared/guards'
import { visitInOrder } from '../../shared/sequential'
import type { ColorDetector, ColorMatch, StrategyContext } from './'
import { arbitrateColorMatches } from './color-match'

/**
 * Inputs for one detector run.
 */
export interface RunColorDetectorsOptions {
  /**
   * Context shared by every detector.
   */
  readonly context: StrategyContext

  /**
   * Detectors applicable to the current document.
   */
  readonly detectors: readonly ColorDetector[]

  /**
   * Optional isolated detector failure reporter.
   */
  readonly onDetectorError?: (message: string) => void

  /**
   * Optional successful detector result observer.
   */
  readonly onDetectorResult?: (
    name: string,
    matches: readonly ColorMatch[],
  ) => void

  /**
   * Full source text passed to every detector.
   */
  readonly text: string
}

/**
 * Run detectors sequentially when cancellable and concurrently otherwise.
 *
 * @param options - Detector inputs and optional observers
 * @returns Matches in source order after overlap resolution, or an empty
 *   array on cancellation
 */
export async function runColorDetectors({
  context,
  detectors,
  onDetectorError,
  onDetectorResult,
  text,
}: RunColorDetectorsOptions): Promise<ColorMatch[]> {
  if (context.signal) {
    const matches: ColorMatch[] = []

    const detectorResult = await visitInOrder(detectors, async detector => {
      if (isCancelled(context.signal)) {
        return []
      }

      const detectorName = detector.name || 'anonymous'

      try {
        const result = await detector(text, context)

        if (isCancelled(context.signal)) {
          return []
        }

        onDetectorResult?.(detectorName, result)

        for (const match of result) {
          matches.push(match)
        }
      } catch (error) {
        if (isCancelled(context.signal)) {
          return []
        }

        onDetectorError?.(
          `Color detector "${detectorName}" failed: ${String(error)}`,
        )
      }

      return undefined
    })

    if (detectorResult !== undefined) {
      return detectorResult
    }

    return arbitrateColorMatches(matches)
  }

  const results = await Promise.all(
    detectors.map(async detector => {
      const detectorName = detector.name || 'anonymous'

      try {
        const matches = await detector(text, context)

        onDetectorResult?.(detectorName, matches)

        return matches
      } catch (error) {
        onDetectorError?.(
          `Color detector "${detectorName}" failed: ${String(error)}`,
        )

        return []
      }
    }),
  )

  return arbitrateColorMatches(results.flat())
}
