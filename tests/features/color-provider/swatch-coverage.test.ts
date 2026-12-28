import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type * as Vscode from 'vscode'
import type { ColorInformation, Position, TextDocument } from 'vscode'
import { createSwatchAdjustment } from '../../../src/features/color-provider/default-swatches'
import {
  coordinateSwatches,
  coveredMatches,
  observeSwatches,
} from '../../../src/features/color-provider/swatch-coverage'

const execute = vi.hoisted(() => vi.fn<() => Promise<ColorInformation[]>>())

vi.mock(import('vscode'), () =>
  fromPartial<typeof Vscode>({
    commands: { executeCommand: execute },
  }),
)

const matches = [0, 5, 10].map(start => ({
  start,
  end: start + 4,
  color: 'rgb(170, 187, 204)',
}))

const abc = { red: 170 / 255, green: 187 / 255, blue: 204 / 255, alpha: 1 }

function entry(start: number, end = start + 4, color = abc): ColorInformation {
  return fromPartial({
    color,
    range: { start: { character: start }, end: { character: end } },
  })
}

function onLine(line: number) {
  return fromPartial<ColorInformation>({
    color: abc,
    range: { start: { line, character: 0 }, end: { line, character: 7 } },
  })
}

// Collect our contribution only when the host invokes the provider.
function provider(colors: () => ColorInformation[]) {
  return () => Promise.resolve(colors())
}

function fixture() {
  execute.mockReset()
  const doc = fromPartial<TextDocument>({
    version: 1,
    offsetAt: (position: Position) => position.character,
  })
  const listener = vi.fn<() => void>()
  const stop = observeSwatches(doc, listener)
  const refresh = vi.fn<() => void>()
  const own = [entry(0), entry(5), entry(10)]
  const supply = () => coordinateSwatches(doc, own, refresh)

  return {
    doc,
    listener,
    stop,
    refresh,
    supply,
  }
}

describe('language-specific fallback ranges', () => {
  const doc = fromPartial<TextDocument>({
    getText: () => '#f00 #f00',
    positionAt: (character: number) => fromPartial<Position>({ character }),
    offsetAt: (position: Position) => position.character,
  })
  const entries = [0, 5].map(start =>
    fromPartial<ColorInformation>({
      range: entry(start).range,
      color: { red: 1, green: 0, blue: 0, alpha: 1 },
    }),
  )

  it('keeps partial and duplicated results in auto and removes only the complete fallback', () => {
    const adjust = createSwatchAdjustment(doc, 'auto', 'never', 1)

    expect(adjust?.(entries, false)).toStrictEqual([])
    expect(adjust?.([entries[0]], false)).toStrictEqual([entries[0]])
    expect(adjust?.([entries[1]], false)).toStrictEqual([entries[1]])
    expect(adjust?.([...entries, entries[0]], false)).toHaveLength(3)
    expect(adjust?.(entries, true)).toBe(entries)
  })

  it('preserves an unknown functional range without losing neighboring default matches', () => {
    const source = fromPartial<TextDocument>({
      ...doc,
      getText: () => '#f00 rgb(1/2/3) #f00',
    })
    const adjust = createSwatchAdjustment(source, 'auto', 'never', 2)
    const uncertain = entry(5, 15)
    const end = fromPartial<ColorInformation>({
      range: entry(16).range,
      color: entries[0].color,
    })

    expect(adjust?.([entries[0], uncertain, end], false)).toStrictEqual([
      uncertain,
    ])
    expect(adjust?.([entries[0], end], false)).toStrictEqual([])
  })

  it('caches positions by version and isolates a channel disagreement', () => {
    const positionAt = vi.fn<TextDocument['positionAt']>((character: number) =>
      fromPartial<Position>({ character }),
    )
    const source = fromPartial<TextDocument>({ ...doc, version: 1, positionAt })
    const adjust = createSwatchAdjustment(source, 'auto', 'never', 1)
    const other = fromPartial<ColorInformation>({
      range: entry(5).range,
      color: { red: 0, green: 0, blue: 1, alpha: 1 },
    })

    expect(adjust?.([entries[0], other], false)).toStrictEqual([other])
    expect(adjust?.(entries, false)).toStrictEqual([])
    expect(positionAt).toHaveBeenCalledTimes(2)
    Object.assign(source, { version: 2 })
    expect(adjust?.(entries, false)).toStrictEqual([])
    expect(positionAt).toHaveBeenCalledTimes(4)
  })

  it('keeps dots when an empty provider suppresses fallback and preserves subsequent external slots', () => {
    const adjust = createSwatchAdjustment(doc, 'always', 'auto', 1)

    expect(adjust?.(entries, false)).toStrictEqual([])
    expect(adjust?.([...entries, entries[0]], false)).toStrictEqual([
      entries[0],
    ])
  })
})

describe('merged swatch coverage', () => {
  it('hides dots only for matching RGBA values inside the visible limit', async () => {
    const { doc, stop } = fixture()
    const match = { start: 0, end: 9, color: 'rgba(255, 0, 0, 0.502)' }
    const red = { red: 1, green: 0, blue: 0, alpha: 128 / 255 }

    execute.mockResolvedValue([
      entry(0, 9, { ...red, alpha: 1 }),
      entry(0, 9, { ...red, green: 1 }),
      entry(0, 9, red),
    ])

    for (const limit of [2, 3]) {
      const result = await coveredMatches(doc, [match], {
        limit,
        runSignature: String(limit),
      })

      expect(result?.has(match)).toBe(limit === 3)
    }

    stop()
  })

  it('allows one RGB rounding step for dots but requires the same alpha byte', async () => {
    const { doc, stop } = fixture()

    execute.mockResolvedValue([
      entry(0, 4, { ...abc, green: 188 / 255 }),
      entry(5, 9, { ...abc, green: 189 / 255 }),
      entry(10, 14, { ...abc, alpha: 254 / 255 }),
    ])
    const result = await coveredMatches(doc, matches, {
      limit: 3,
      runSignature: 'rounding',
    })

    expect(result).toStrictEqual(new Set([matches[0]]))
    stop()
  })

  it.each([1, 3])(
    'keeps a conflicting color with %i picker entries',
    async count => {
      const { doc, stop, refresh } = fixture()
      const own = matches.slice(0, count).map(match => entry(match.start))
      const external = entry(0, 4, { red: 1, green: 0, blue: 0, alpha: 1 })
      const supply = () => coordinateSwatches(doc, own, refresh)

      execute.mockImplementation(provider(() => [external, ...supply()]))
      const result = await coveredMatches(doc, matches, {
        limit: 1,
        runSignature: 'conflict',
      })

      expect(result).toStrictEqual(new Set())
      expect(supply()).toBe(own)
      expect(refresh).not.toHaveBeenCalled()
      stop()
    },
  )

  it('counts duplicate external slots before matching exact ranges in host order', async () => {
    const { doc } = fixture()

    execute.mockResolvedValue([entry(10), entry(10), entry(0, 3), entry(5)])
    const covered = await coveredMatches(doc, matches, {
      limit: 3,
      runSignature: 'a',
    })

    expect(covered).toStrictEqual(new Set([matches[2]]))
  })

  it('preserves distinct ends at the same start and counts repeated slots towards the limit', async () => {
    const { doc, stop } = fixture()
    const candidates = [3, 4, 5, 6].map(end => ({
      start: 0,
      end,
      color: matches[0].color,
    }))

    execute.mockResolvedValue([
      entry(0, 3),
      entry(0, 3),
      entry(0, 4),
      entry(0, 5),
      entry(0, 6),
    ])
    const covered = await coveredMatches(doc, candidates, {
      limit: 4,
      runSignature: 'same-start',
    })

    expect(covered).toStrictEqual(new Set(candidates.slice(0, 3)))
    stop()
  })

  it('filters only the exact overlap across splits as competing ranges change', async () => {
    const { doc, stop, refresh } = fixture()
    const own = Array.from({ length: 10_000 }, (_, line) => onLine(line))
    const supply = () => coordinateSwatches(doc, own, refresh)

    for (const [version, external] of [
      [2, [onLine(5000)]],
      [3, [onLine(5000), onLine(5001)]],
      [4, []],
    ] as const) {
      execute.mockImplementation(provider(() => [...external, ...supply()]))
      Object.assign(doc, { version })
      const options = { limit: 1, runSignature: String(version) }

      await Promise.all([
        coveredMatches(doc, matches, options),
        coveredMatches(doc, matches, options),
      ])
      const filtered = supply()

      expect(supply()).toBe(filtered)
      expect(filtered).toHaveLength(own.length - external.length)
      expect(filtered[4999]).toBe(own[4999])
      expect(filtered[5000]).toBe(own[5000 + external.length])
      expect(filtered.at(-1)).toBe(own.at(-1))
    }

    expect(execute).toHaveBeenCalledTimes(3)
    expect(refresh).not.toHaveBeenCalled()
    stop()
  })

  it('converts only the visible prefix to offsets even when a later overlap forces a recheck', async () => {
    const { doc, supply, stop } = fixture()
    const offsetAt = vi.spyOn(doc, 'offsetAt')

    execute.mockImplementation(provider(() => [...supply(), entry(10)]))
    const covered = await coveredMatches(doc, matches, {
      limit: 1,
      runSignature: 'large',
    })

    expect(covered).toStrictEqual(new Set([matches[0]]))
    expect(execute).toHaveBeenCalledTimes(2)
    expect(offsetAt).toHaveBeenCalledTimes(2)
    expect(supply()).toHaveLength(2)
    stop()
  })

  it('yields only shared ranges and restores them when a provider leaves', async () => {
    const { doc, supply, refresh, listener } = fixture()

    execute.mockImplementation(provider(() => [entry(10), ...supply()]))
    await expect(
      coveredMatches(doc, matches, { limit: 2, runSignature: 'a' }),
    ).resolves.toStrictEqual(new Set([matches[2], matches[0]]))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(listener).not.toHaveBeenCalled()
    expect(supply()).toHaveLength(2)
    expect(listener).not.toHaveBeenCalled()
    execute.mockImplementation(provider(supply))
    await expect(
      coveredMatches(doc, matches, { limit: 3, runSignature: 'b' }),
    ).resolves.toStrictEqual(new Set(matches))
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(supply()).toHaveLength(3)
  })

  it('does not re-register for each edit before the host requests swatches', async () => {
    const { doc, refresh, supply, stop } = fixture()

    execute.mockImplementation(provider(() => [entry(10), ...supply()]))

    for (let version = 2; version <= 12; version++) {
      Object.assign(doc, { version })
      const covered = await coveredMatches(doc, matches, {
        limit: 2,
        runSignature: 'a',
      })

      expect(covered).toStrictEqual(new Set([matches[2], matches[0]]))
    }

    expect(refresh).not.toHaveBeenCalled()
    expect(execute).toHaveBeenCalledTimes(11)
    stop()
  })

  it('preserves external slots on both sides and reuses the filtered result until the next version', async () => {
    const { doc, refresh, supply, stop } = fixture()

    Object.assign(doc, { version: 2 })
    execute.mockImplementation(
      provider(() => [entry(10), ...supply(), entry(0)]),
    )
    await expect(
      coveredMatches(doc, matches, { limit: 2, runSignature: 'mixed' }),
    ).resolves.toStrictEqual(new Set([matches[2], matches[1]]))
    expect(execute).toHaveBeenCalledTimes(1)
    const filtered = supply()

    expect(filtered).toStrictEqual([entry(5)])
    expect(supply()).toBe(filtered)
    Object.assign(doc, { version: 3 })
    execute.mockImplementation(provider(supply))
    await expect(
      coveredMatches(doc, matches, { limit: 3, runSignature: 'next' }),
    ).resolves.toStrictEqual(new Set(matches))
    expect(supply()).toHaveLength(3)
    expect(refresh).not.toHaveBeenCalled()
    stop()
  })

  it('asks the host for the order when two providers supply identical lists', async () => {
    const { doc, supply, stop } = fixture()

    Object.assign(doc, { version: 2 })
    execute.mockImplementation(
      provider(() => [...supply(), entry(0), entry(5), entry(10)]),
    )
    await expect(
      coveredMatches(doc, matches, {
        limit: 2,
        runSignature: 'ambiguous',
      }),
    ).resolves.toStrictEqual(new Set(matches.slice(0, 2)))
    expect(execute).toHaveBeenCalledTimes(2)
    expect(supply()).toStrictEqual([])
    stop()
  })

  it('rechecks interleaved contributions instead of guessing which duplicate to remove', async () => {
    const { doc, supply, stop } = fixture()

    Object.assign(doc, { version: 2 })
    execute
      .mockImplementationOnce(() => {
        const own = supply()

        return Promise.resolve([own[0], entry(10), own[1], own[2]])
      })
      .mockImplementationOnce(provider(() => [entry(10), ...supply()]))
    await expect(
      coveredMatches(doc, matches, {
        limit: 1,
        runSignature: 'interleaved',
      }),
    ).resolves.toStrictEqual(new Set([matches[2]]))
    expect(execute).toHaveBeenCalledTimes(2)
    stop()
  })

  it('confirms a provider change during an otherwise unchanged query only once', async () => {
    const { doc, supply, stop } = fixture()

    execute.mockImplementationOnce(provider(supply))
    await coveredMatches(doc, matches, { limit: 1, runSignature: 'initial' })
    execute.mockClear()

    execute
      .mockImplementationOnce(() => {
        const original = supply()

        supply()

        return Promise.resolve(original)
      })
      .mockImplementation(provider(() => [entry(20), ...supply()]))
    const result = await coveredMatches(doc, matches, {
      limit: 1,
      runSignature: 'concurrent',
    })

    expect(result).toStrictEqual(new Set())
    expect(execute).toHaveBeenCalledTimes(2)
    stop()
  })

  it('rechecks when a concurrent editor has already received the unfiltered list', async () => {
    const { doc, refresh, supply, stop } = fixture()

    Object.assign(doc, { version: 2 })
    execute
      .mockImplementationOnce(() => {
        supply()

        return Promise.resolve([...supply(), entry(0)])
      })
      .mockImplementationOnce(provider(() => [entry(0), ...supply()]))
    await expect(
      coveredMatches(doc, matches, {
        limit: 1,
        runSignature: 'concurrent',
      }),
    ).resolves.toStrictEqual(new Set([matches[0]]))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledTimes(2)
    stop()
  })

  it('coalesces host requests, prevents synchronous reentry and clears pending callbacks', async () => {
    vi.useFakeTimers()

    try {
      const { listener, supply, stop } = fixture()

      for (let count = 0; count < 100; count++) {
        supply()
      }

      expect(listener).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(100)
      expect(listener).toHaveBeenCalledTimes(1)
      supply()
      stop()
      await vi.runAllTimersAsync()
      expect(listener).toHaveBeenCalledTimes(1)
      expect(execute).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses one host result for both splits while applying their own limits', async () => {
    const { doc, supply } = fixture()
    const pending = Promise.withResolvers<ColorInformation[]>()

    execute.mockReturnValue(pending.promise)
    const first = coveredMatches(doc, matches, {
      limit: 1,
      runSignature: 'shared',
    })
    const split = coveredMatches(doc, matches, {
      limit: 2,
      runSignature: 'shared',
    })

    pending.resolve(supply())
    await expect(first).resolves.toStrictEqual(new Set([matches[0]]))
    await expect(split).resolves.toStrictEqual(new Set(matches.slice(0, 2)))
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('releases the fallback timer only after the last observer closes during a stalled command', async () => {
    vi.useFakeTimers()

    try {
      const { doc, stop, refresh, supply } = fixture()
      const stopSplit = observeSwatches(doc, vi.fn<() => void>())
      const pending = Promise.withResolvers<ColorInformation[]>()
      const fallback = vi.fn<() => void>()
      const finished = vi.fn<() => void>()

      execute.mockReturnValue(pending.promise)
      const result = coveredMatches(
        doc,
        matches,
        { limit: 3, runSignature: 'open' },
        fallback,
      )
      const trackCompletion = async () => {
        await result
        finished()
      }
      const completion = trackCompletion()
      const colors = supply()

      stop()
      await vi.advanceTimersByTimeAsync(1)
      expect(finished).not.toHaveBeenCalled()
      stopSplit()
      await vi.advanceTimersByTimeAsync(1)
      expect(finished).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      pending.resolve([...colors, entry(0)])
      await completion
      await vi.runAllTimersAsync()
      expect(fallback).not.toHaveBeenCalled()
      expect(refresh).not.toHaveBeenCalled()
      expect(execute).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('releases a stalled recheck when another scan supersedes it', async () => {
    const { doc, supply, refresh, stop } = fixture()
    const recheck = Promise.withResolvers<ColorInformation[]>()
    const entered: PromiseWithResolvers<void> = Promise.withResolvers()

    execute
      .mockImplementationOnce(provider(() => [entry(0), ...supply()]))
      .mockImplementationOnce(() => {
        entered.resolve()

        return recheck.promise
      })
      .mockImplementationOnce(provider(() => [entry(0), ...supply()]))
    const old = coveredMatches(doc, matches, {
      limit: 1,
      runSignature: 'first',
    })

    await entered.promise
    const current = coveredMatches(doc, matches, {
      limit: 2,
      runSignature: 'second',
    })

    await expect(old).resolves.toStrictEqual(new Set())
    expect(execute).toHaveBeenCalledTimes(2)
    recheck.resolve([])
    await expect(current).resolves.toStrictEqual(new Set(matches.slice(0, 2)))
    expect(refresh).toHaveBeenCalledTimes(1)
    stop()
  })

  it('shares a pending query between split editors and ignores stale versions', async () => {
    const { doc, refresh, supply } = fixture()
    const pending = Promise.withResolvers<ColorInformation[]>()

    execute.mockReturnValue(pending.promise)
    const first = coveredMatches(doc, matches, { limit: 2, runSignature: 'a' })
    const split = coveredMatches(doc, matches, { limit: 2, runSignature: 'a' })

    expect(execute).toHaveBeenCalledTimes(1)
    const colors = supply()

    Object.assign(doc, { version: 2 })
    pending.resolve([...colors, entry(0)])
    await expect(first).resolves.toStrictEqual(new Set())
    await expect(split).resolves.toStrictEqual(new Set())
    expect(refresh).not.toHaveBeenCalled()
    expect(supply()).toHaveLength(3)
  })

  it('keeps dots on failure and releases the observer when the editor closes', async () => {
    const { doc, stop, listener, supply } = fixture()

    execute.mockRejectedValueOnce(new Error('provider unavailable'))
    await expect(
      coveredMatches(doc, matches, { limit: 2, runSignature: 'a' }),
    ).resolves.toBeUndefined()
    execute.mockResolvedValue([entry(5)])
    await expect(
      coveredMatches(doc, matches, { limit: 2, runSignature: 'b' }),
    ).resolves.toStrictEqual(new Set([matches[1]]))
    stop()
    supply()
    expect(listener).not.toHaveBeenCalled()
    await expect(
      coveredMatches(doc, matches, { limit: 2, runSignature: 'c' }),
    ).resolves.toBeUndefined()
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('coalesces edits behind a slow host and runs only the latest version', async () => {
    const { doc, stop } = fixture()
    const pending = Promise.withResolvers<ColorInformation[]>()

    execute.mockReturnValueOnce(pending.promise).mockResolvedValue([entry(5)])
    const requests = Array.from({ length: 20 }, (_, version) => {
      Object.assign(doc, { version })

      return coveredMatches(doc, matches, { limit: 1, runSignature: 'edit' })
    })
    const last = requests.pop()

    for (const request of requests) {
      await expect(request).resolves.toStrictEqual(new Set())
    }

    expect(execute).toHaveBeenCalledTimes(1)
    pending.resolve([entry(0)])
    await expect(last).resolves.toStrictEqual(new Set([matches[1]]))
    expect(execute).toHaveBeenCalledTimes(2)
    stop()
  })

  it('discards a disposed provider response and confirms exactly once', async () => {
    vi.useFakeTimers()

    try {
      const { doc, stop } = fixture()
      const old = Promise.withResolvers<ColorInformation[]>()

      execute.mockReturnValueOnce(old.promise).mockResolvedValue([])
      const result = coveredMatches(doc, matches, {
        limit: 1,
        runSignature: 'removed',
      })

      await vi.advanceTimersByTimeAsync(5100)
      old.resolve([entry(0)])
      await expect(result).resolves.toStrictEqual(new Set())
      expect(execute).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    [4999, new Set([matches[1]])],
    [5000, undefined],
    [5500, undefined],
  ] as const)(
    'checks confirmation freshness at %i ms without another retry',
    async (delay, expected) => {
      vi.useFakeTimers()
      const { doc, stop } = fixture()

      try {
        const first = Promise.withResolvers<ColorInformation[]>()
        const second = Promise.withResolvers<ColorInformation[]>()

        execute
          .mockReturnValueOnce(first.promise)
          .mockReturnValueOnce(second.promise)
        const result = coveredMatches(doc, matches, {
          limit: 1,
          runSignature: 'confirmation',
        })

        await vi.advanceTimersByTimeAsync(5500)
        first.resolve([entry(0)])
        await vi.advanceTimersByTimeAsync(delay)
        second.resolve([entry(5)])
        await expect(result).resolves.toStrictEqual(expected)
        expect(execute).toHaveBeenCalledTimes(2)
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        stop()
        vi.useRealTimers()
      }
    },
  )

  it('recovers without waiting for a stuck command and ignores its eventual reply', async () => {
    vi.useFakeTimers()

    try {
      const { doc, stop } = fixture()
      const old = Promise.withResolvers<ColorInformation[]>()

      execute.mockReturnValueOnce(old.promise).mockResolvedValue([entry(5)])
      const result = coveredMatches(doc, matches, {
        limit: 1,
        runSignature: 'blocked',
      })

      await vi.advanceTimersByTimeAsync(7999)
      expect(execute).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      await expect(result).resolves.toStrictEqual(new Set([matches[1]]))
      expect(execute).toHaveBeenCalledTimes(2)
      old.resolve([entry(0)])
      await vi.runAllTimersAsync()
      expect(execute).toHaveBeenCalledTimes(2)
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds two stuck commands and resumes on a later event after either completes', async () => {
    vi.useFakeTimers()

    try {
      const { doc, stop } = fixture()
      const first = Promise.withResolvers<ColorInformation[]>()
      const second = Promise.withResolvers<ColorInformation[]>()

      execute
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
        .mockResolvedValue([entry(10)])
      const run = (runSignature: string) =>
        coveredMatches(doc, matches, { limit: 1, runSignature })
      const result = run('stuck')

      await vi.advanceTimersByTimeAsync(60_000)
      await expect(result).resolves.toBeUndefined()
      await expect(run('still stuck')).resolves.toBeUndefined()
      expect(execute).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
      first.resolve([])
      await vi.advanceTimersByTimeAsync(1)
      await expect(run('resume')).resolves.toStrictEqual(new Set([matches[2]]))
      expect(execute).toHaveBeenCalledTimes(3)
      second.resolve([])
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows fallback dots while waiting and reconciles a late response', async () => {
    vi.useFakeTimers()

    try {
      const { doc } = fixture()
      const pending = Promise.withResolvers<ColorInformation[]>()

      execute.mockReturnValue(pending.promise)
      const fallback = vi.fn<() => void>()
      const result = coveredMatches(
        doc,
        matches,
        { limit: 1, runSignature: 'a' },
        fallback,
      )

      await vi.advanceTimersByTimeAsync(2000)
      expect(fallback).toHaveBeenCalledTimes(1)
      pending.resolve([entry(10)])
      await expect(result).resolves.toStrictEqual(new Set([matches[2]]))
    } finally {
      vi.useRealTimers()
    }
  })
})
