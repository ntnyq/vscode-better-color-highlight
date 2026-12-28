import { EndOfLine, type Range, Range as VscodeRange } from 'vscode'
import type { ColorMatch } from '../../../engine/detection'

export interface DecorationRanges {
  /** Inline marks without a ruler entry. */
  inline: Range[]
  /** Inline marks that also supply their own ruler entry. */
  combined: Range[]
  /** Ruler-only entries, including native swatches. */
  ruler: Range[]
}

interface OverviewOptions {
  eol: EndOfLine
  nativeMatches?: ReadonlySet<ColorMatch>
}

export function planOverview(
  ranges: Range[],
  matches: readonly ColorMatch[],
  sparse: DecorationRanges,
  options: OverviewOptions,
): DecorationRanges {
  const merged = mergeRulerLines(ranges)

  if (merged.length * 2 <= ranges.length) {
    return {
      inline: sparse.combined,
      combined: [],
      ruler: merged,
    }
  }

  // Keep isolated marks on their inline type. Only split off runs if
  // doing so removes at least a quarter of this color's ruler entries.
  if (merged.length * 4 > ranges.length * 3) {
    return sparse
  }

  const mixed = compactRuns(ranges, matches, options)

  return (mixed.ruler.length + mixed.combined.length) * 4 <= ranges.length * 3
    ? mixed
    : sparse
}

/** VS Code recomputes every overview range on each keystroke. The ruler
 * only needs the union of covered lines for each color in source order.
 */
function mergeRulerLines(ranges: Range[]) {
  const merged: Range[] = []
  let first: Range | undefined
  let last: Range | undefined

  for (const range of ranges) {
    if (first && last && range.start.line > last.end.line + 1) {
      merged.push(
        first === last ? first : new VscodeRange(first.start, last.end),
      )
      first = undefined
    }

    first ??= range
    last = range
  }

  if (first && last) {
    merged.push(first === last ? first : new VscodeRange(first.start, last.end))
  }

  return merged
}

/** Merge only touching spans, allowing the line terminator between them.
 * A gap could contain extra visual lines in a narrow, wrapped split.
 */
function compactRuns(
  ranges: Range[],
  matches: readonly ColorMatch[],
  { eol, nativeMatches }: OverviewOptions,
) {
  const inline: Range[] = []
  const combined: Range[] = []
  const ruler: Range[] = []
  const newline = eol === EndOfLine.CRLF ? 2 : 1

  for (let first = 0; first < ranges.length;) {
    const last = runEnd(first, ranges, matches, newline)

    if (last === first) {
      const target =
        nativeMatches?.has(matches[first]) === true ? ruler : combined

      target.push(ranges[first])
      first++
      continue
    }

    ruler.push(new VscodeRange(ranges[first].start, ranges[last].end))

    for (let index = first; index <= last; index++) {
      if (nativeMatches?.has(matches[index]) !== true) {
        inline.push(ranges[index])
      }
    }

    first = last + 1
  }

  return {
    inline,
    combined,
    ruler,
  }
}

function runEnd(
  first: number,
  ranges: Range[],
  matches: readonly ColorMatch[],
  newline: number,
) {
  let last = first

  while (last + 1 < ranges.length) {
    const lines = ranges[last + 1].start.line - ranges[last].end.line
    const gap = matches[last + 1].start - matches[last].end

    if (lines > 1 || gap !== lines * newline) {
      break
    }

    last++
  }

  return last
}
