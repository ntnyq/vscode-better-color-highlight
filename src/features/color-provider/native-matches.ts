import type { ColorMatch } from '../../engine/detection'
import { parseResolvedColor } from '../../shared/color/presentation'

/** Bound native entries retained for one document. */
export const MAX_DOCUMENT_COLOR_COUNT = 10_000

/** Select unique editable colors in source order for the native picker.
 * @yields {object} An editable match and its resolved color.
 */
export function* nativeColorMatches(
  matches: readonly ColorMatch[],
  unique = false,
) {
  let remaining = MAX_DOCUMENT_COLOR_COUNT
  let previous: string | undefined
  let color: ReturnType<typeof parseResolvedColor> = null
  // Detector arbitration already returns distinct ranges in source order.
  const seen = unique ? undefined : new Set<string>()

  for (const match of matches) {
    if (match.editMode === 'read-only') {
      continue
    }

    if (seen) {
      const key = `${match.start}:${match.end}`

      if (seen.has(key)) {
        continue
      }

      seen.add(key)
    }

    if (previous !== match.color) {
      previous = match.color
      color = parseResolvedColor(match.color)
    }

    if (!color) {
      continue
    }

    yield { match, color }
    remaining--

    if (remaining <= 0) {
      return
    }
  }
}
