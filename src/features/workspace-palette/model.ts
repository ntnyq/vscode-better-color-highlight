import { getColorPresentations } from '../../shared/color/presentation'
import type { ColorPresentations } from '../../shared/color/presentation'
import type { WorkspaceColorOccurrence, WorkspacePaletteResult } from './types'

type WorkspaceScanStats = Omit<WorkspacePaletteResult, 'groups'>

export const MAX_PALETTE_COLOR_COUNT = 1024

interface MutableWorkspaceColorGroup {
  readonly color: string
  readonly occurrences: WorkspaceColorOccurrence[]
  readonly presentations: ColorPresentations
}

/**
 * Group unique valid occurrences by color and sort groups by frequency.
 */
export function groupWorkspaceColorOccurrences(
  occurrences: readonly WorkspaceColorOccurrence[],
  stats: WorkspaceScanStats,
): WorkspacePaletteResult {
  const groups = new Map<string, MutableWorkspaceColorGroup>()
  const seenOccurrences = new Set<string>()
  let occurrenceTruncated = stats.occurrenceTruncated

  for (const occurrence of occurrences) {
    const occurrenceKey = `${occurrence.uri}:${occurrence.start}:${occurrence.end}:${occurrence.color}`
    if (seenOccurrences.has(occurrenceKey)) {
      continue
    }
    seenOccurrences.add(occurrenceKey)

    const group = groups.get(occurrence.color)
    if (group) {
      group.occurrences.push(occurrence)
      continue
    }
    const presentations = getColorPresentations(occurrence.color)
    if (!presentations) {
      continue
    }
    if (groups.size >= MAX_PALETTE_COLOR_COUNT) {
      occurrenceTruncated = true
      continue
    }
    groups.set(occurrence.color, {
      color: occurrence.color,
      occurrences: [occurrence],
      presentations,
    })
  }

  for (const group of groups.values()) {
    group.occurrences.sort(compareOccurrences)
  }

  return {
    groups: [...groups.values()].sort(
      (left, right) =>
        right.occurrences.length - left.occurrences.length ||
        compareStrings(left.color, right.color),
    ),
    ...stats,
    occurrenceTruncated,
  }
}

/**
 * Order occurrences by URI and then source offset.
 */
function compareOccurrences(
  left: WorkspaceColorOccurrence,
  right: WorkspaceColorOccurrence,
): number {
  return compareStrings(left.uri, right.uri) || left.start - right.start
}

/**
 * Compare strings by code-unit order for deterministic sorting.
 */
function compareStrings(left: string, right: string): number {
  if (left < right) {
    return -1
  }
  if (left > right) {
    return 1
  }
  return 0
}
