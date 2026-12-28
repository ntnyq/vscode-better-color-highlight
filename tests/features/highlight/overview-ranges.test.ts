import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import type {
  Range,
  TextDocumentContentChangeEvent,
  TextEditorDecorationType,
} from 'vscode'
import { OverviewRanges } from '../../../src/features/highlight/decorations/overview-ranges'

const type = fromPartial<TextEditorDecorationType>({})
const active = new Set([type])

function range(first: number, last = first, character = 0) {
  return fromPartial<Range>({
    start: { line: first, character },
    end: { line: last, character: character + 4 },
    isSingleLine: first === last,
  })
}

function edit(first: number, last = first, text = 'x') {
  return fromPartial<TextDocumentContentChangeEvent>({
    range: range(first, last),
    text,
  })
}

describe('overview decoration reuse', () => {
  it('requires identical offsets, colors, marker style and native coverage', () => {
    const cache = new OverviewRanges()
    const match = { start: 4, end: 8, color: 'red' }
    const groups = { red: [match] }
    const input = { groups, markerType: 'dot-before' } as const

    cache.remember(type, [range(0, 0, 4)])
    cache.capture(input, 1)
    cache.changed([{ ...edit(0), rangeOffset: 1, rangeLength: 1 }])
    expect(cache.reuse({ ...input, groups: { red: [{ ...match }] } })).toBe(1)
    expect(cache.reuse({ ...input, markerType: 'dot-after' })).toBeUndefined()
    expect(cache.reuse({ ...input, groups: { blue: [match] } })).toBeUndefined()
    expect(
      cache.reuse({ ...input, groups: { red: [{ ...match, end: 9 }] } }),
    ).toBeUndefined()
    const native = { ...input, nativeMatches: new Set([match]) }

    expect(cache.reuse(native)).toBeUndefined()
    cache.capture(native, 0)
    expect(cache.reuse(native)).toBe(0)
    cache.clear()
    expect(cache.reuse(native)).toBeUndefined()
  })

  it('falls back for sticky boundaries, overlapping or length-changing edits', () => {
    const cache = new OverviewRanges()
    const groups = { red: [{ start: 4, end: 8, color: 'red' }] }
    const input = { groups, markerType: 'dot-after' } as const

    for (const [rangeOffset, rangeLength, text] of [
      [3, 1, 'x'],
      [5, 1, 'x'],
      [8, 1, 'x'],
      [10, 0, 'x'],
      [10, 1, '\n'],
    ] as const) {
      cache.remember(type, [range(0, 0, 4)])
      cache.finish(active)
      cache.capture(input, 1)
      cache.changed([{ ...edit(0), rangeOffset, rangeLength, text }])
      expect(cache.reuse(input)).toBeUndefined()
    }
  })

  it('checks all coordinates and invalidates a merged range edited in the middle', () => {
    const cache = new OverviewRanges()
    const ranges = [range(0), range(5, 8)]

    cache.remember(type, ranges)
    cache.changed([edit(12)])
    expect(cache.unchanged(type, [range(0), range(5, 8)])).toBe(true)
    expect(cache.unchanged(type, [range(0), range(5, 8, 1)])).toBe(false)
    expect(cache.unchanged(type, [range(0), range(5, 7)])).toBe(false)
    expect(cache.unchanged(type, [range(0)])).toBe(false)
    cache.changed([edit(6)])
    expect(cache.unchanged(type, ranges)).toBe(false)
    cache.remember(type, ranges)
    cache.finish(active)
    expect(cache.unchanged(type, ranges)).toBe(true)
    cache.finish(new Set())
    expect(cache.unchanged(type, ranges)).toBe(false)
  })

  it('discards previous positions after line insertion, deletion or a full reset', () => {
    const cache = new OverviewRanges()
    const ranges = [range(10)]

    for (const change of [edit(0, 0, '\r\n'), edit(1, 3, '')]) {
      cache.remember(type, ranges)
      cache.changed([edit(15), change])
      expect(cache.unchanged(type, ranges)).toBe(false)
    }

    cache.remember(type, ranges)
    cache.clear()
    expect(cache.unchanged(type, ranges)).toBe(false)
  })
})
