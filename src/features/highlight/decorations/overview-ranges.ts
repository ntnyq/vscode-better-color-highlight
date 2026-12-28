import type {
  Range,
  TextDocumentContentChangeEvent,
  TextEditorDecorationType,
} from 'vscode'
import type { ColorMatch, ColorMatchGroup } from '../../../engine/detection'
import type { MarkerType } from '../types'

interface OverviewInput {
  groups: ColorMatchGroup
  markerType: MarkerType
  nativeMatches?: ReadonlySet<ColorMatch>
}

/** The host moves decorations as text changes. Reuse only exact, untouched
 * ranges from the last paint, even if the detector returns the same offsets.
 */
export class OverviewRanges {
  private readonly previous = new Map<TextEditorDecorationType, Uint32Array>()
  private snapshot?: {
    offsets: Map<string, Uint32Array>
    markerType: MarkerType
    dotCount: number
  }
  private firstOffset = Infinity
  private lastOffset = -1
  private firstLine = Infinity
  private lastLine = -1

  public changed(changes: readonly TextDocumentContentChangeEvent[]) {
    if (!this.previous.size) {
      return
    }

    for (const { range, text, rangeLength, rangeOffset } of changes) {
      if (!range.isSingleLine || /[\r\n]/u.test(text)) {
        this.clear()

        return
      }

      // Only equal-length, single-line replacements preserve all positions
      // outside the edit. Keep the per-type comparison for other edits.
      if (rangeLength !== text.length || !Number.isSafeInteger(rangeOffset)) {
        this.snapshot = undefined
      }

      this.firstOffset = Math.min(this.firstOffset, rangeOffset)
      this.lastOffset = Math.max(this.lastOffset, rangeOffset + rangeLength)
      this.firstLine = Math.min(this.firstLine, range.start.line)
      this.lastLine = Math.max(this.lastLine, range.end.line)
    }
  }

  /** Compare fresh detector results before allocating editor positions. */
  public reuse(input: OverviewInput | undefined) {
    if (!input) {
      this.clear()

      return undefined
    }

    const { groups, markerType, nativeMatches } = input
    const snapshot = this.snapshot

    if (
      !snapshot ||
      snapshot.markerType !== markerType ||
      snapshot.offsets.size !== Object.keys(groups).length
    ) {
      return undefined
    }

    for (const [color, matches] of Object.entries(groups)) {
      const offsets = snapshot.offsets.get(color)

      if (!offsets || !this.sameGroup(matches, offsets, nativeMatches)) {
        return undefined
      }
    }

    this.resetChanges()

    return snapshot.dotCount
  }

  private sameGroup(
    matches: readonly ColorMatch[],
    offsets: Uint32Array,
    nativeMatches?: ReadonlySet<ColorMatch>,
  ) {
    if (matches.length * 3 !== offsets.length) {
      return false
    }

    let index = 0

    for (const match of matches) {
      // Include both edges because the host may grow sticky ranges.
      if (
        (match.start <= this.lastOffset && match.end >= this.firstOffset) ||
        offsets[index++] !== match.start ||
        offsets[index++] !== match.end ||
        offsets[index++] !== Number(nativeMatches?.has(match) ?? false)
      ) {
        return false
      }
    }

    return true
  }

  public capture(input: OverviewInput | undefined, dotCount: number) {
    if (!input) {
      return
    }

    const { groups, markerType, nativeMatches } = input
    const offsets = new Map<string, Uint32Array>()

    for (const [color, matches] of Object.entries(groups)) {
      const values = new Uint32Array(matches.length * 3)
      let index = 0

      for (const match of matches) {
        values[index++] = match.start
        values[index++] = match.end
        values[index++] = Number(nativeMatches?.has(match) ?? false)
      }

      offsets.set(color, values)
    }

    this.snapshot = { offsets, markerType, dotCount }
  }

  public unchanged(type: TextEditorDecorationType, ranges: readonly Range[]) {
    const previous = this.previous.get(type)

    if (previous?.length !== ranges.length * 4) {
      return false
    }

    let index = 0

    for (const { start, end } of ranges) {
      if (start.line <= this.lastLine && end.line >= this.firstLine) {
        return false
      }

      if (
        previous[index++] !== start.line ||
        previous[index++] !== start.character ||
        previous[index++] !== end.line ||
        previous[index++] !== end.character
      ) {
        return false
      }
    }

    return true
  }

  public remember(type: TextEditorDecorationType, ranges: readonly Range[]) {
    // Retain coordinates only, never the document or editor objects.
    const next = new Uint32Array(ranges.length * 4)
    let index = 0

    for (const { start, end } of ranges) {
      next[index++] = start.line
      next[index++] = start.character
      next[index++] = end.line
      next[index++] = end.character
    }

    this.previous.set(type, next)
  }

  public finish(active: ReadonlySet<TextEditorDecorationType>) {
    for (const type of this.previous.keys()) {
      if (!active.has(type)) {
        this.previous.delete(type)
      }
    }

    this.resetChanges()
  }

  private resetChanges() {
    this.firstOffset = Infinity
    this.lastOffset = -1
    this.firstLine = Infinity
    this.lastLine = -1
  }

  public clear() {
    this.previous.clear()
    this.snapshot = undefined
    this.resetChanges()
  }
}
