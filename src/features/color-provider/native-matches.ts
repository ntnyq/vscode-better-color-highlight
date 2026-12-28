import type { ColorMatch } from '../../engine/detection'

/** Bound native entries retained for one document. */
export const MAX_DOCUMENT_COLOR_COUNT = 10_000

// Bound the per-scan palette without limiting the number of returned colors.
const MAX_CACHED_COLORS = 256

function cachedResolver<T>(resolve: (source: string) => T | null) {
  const palette = new Map<string, T | null>()
  let previous: string | undefined
  let color: T | null = null

  return (source: string) => {
    // Preserve adjacent reuse after the bounded palette fills up.
    if (source !== previous) {
      previous = source
      const cached = palette.get(source)

      color = cached === undefined ? resolve(source) : cached

      if (cached === undefined && palette.size < MAX_CACHED_COLORS) {
        palette.set(source, color)
      }
    }

    return color
  }
}

/** Select unique editable colors in source order for the native picker.
 * @yields {object} An editable match and its resolved color.
 */
export function* nativeColorMatches<T>(
  matches: readonly ColorMatch[],
  unique: boolean,
  resolve: (source: string) => T | null,
) {
  let remaining = MAX_DOCUMENT_COLOR_COUNT
  const resolveOnce = cachedResolver(resolve)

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

    const color = resolveOnce(match.color)

    if (color === null) {
      continue
    }

    yield { match, color }
    remaining--

    if (remaining <= 0) {
      return
    }
  }
}
