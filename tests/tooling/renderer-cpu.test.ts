import { describe, expect, it } from 'vitest'
import { overviewFrames, rendererClock } from '../../benchmarks/renderer-cpu'

const main = {
  pid: 1,
  tid: 2,
  name: 'thread_name',
  args: { name: 'CrRendererMain' },
  ph: 'M',
  ts: 0,
}

function task(ts: number, tts: number, dur: number, tdur: number) {
  return {
    pid: 1,
    tid: 2,
    name: 'ThreadControllerImpl::RunTask',
    ph: 'X',
    ts,
    tts,
    dur,
    tdur,
  }
}

describe('renderer CPU measurements', () => {
  it('excludes the next burst, nested events, other threads and other renderers', () => {
    const next = task(10_000, 3000, 9000, 8500)
    const cpu = rendererClock(
      [
        next,
        main,
        task(0, 0, 5000, 3000),
        { ...task(1000, 500, 2000, 1600), name: 'V8.GC' },
        { ...task(7000, 6000, 2000, 1500), tid: 3 },
        { ...task(7000, 6000, 2000, 1500), pid: 4 },
      ],
      1,
    )

    expect(cpu(0, 10_000)).toBe(3)
    expect(cpu(5000, 9000)).toBe(0)
    expect(cpu(10_000, 19_000)).toBe(8.5)
  })

  it('interpolates boundaries inside a task and accounts for work between tasks', () => {
    const cpu = rendererClock(
      [main, task(0, 0, 4000, 2000), task(8000, 3000, 4000, 3000)],
      1,
    )

    expect(cpu(2000, 10_000)).toBe(3.5)
    expect(cpu(0, 6000) + cpu(6000, 12_000)).toBe(6)
  })

  it('rejects incomplete traces and invalid intervals', () => {
    expect(() => rendererClock([main], 5)).toThrow('main thread')
    expect(() => rendererClock([main], 1)(1, 2)).toThrow('timestamps')
    const cpu = rendererClock([main, task(100, 0, 300, 150)], 1)

    expect(() => cpu(0, 200)).toThrow('timestamps')
    expect(() => cpu(200, 401)).toThrow('timestamps')
    expect(() => cpu(200, 200)).toThrow('positive')
  })
})

function mark(name: string, ts: number, tts: number) {
  return {
    ...main,
    name,
    ph: 'I',
    ts,
    tts,
  }
}

describe('first overview frame after a model edit', () => {
  const frame = {
    ...task(1000, 500, 9000, 8000),
    args: { src_func: 'ScheduledActionSendBeginMainFrame' },
  }
  const left = [mark('bch-begin', 2000, 900), mark('bch-end', 4500, 2900)]
  const right = [mark('bch-begin', 5000, 3200), mark('bch-end', 8000, 6100)]

  it('counts one task for both panes and separates queue delay from CPU', () => {
    const measure = overviewFrames(
      [
        main,
        ...right,
        frame,
        ...left,
        { ...frame, pid: 2 },
        task(2000, 900, 2500, 2000),
      ],
      1,
    )

    expect(measure(300, 2)).toStrictEqual({
      start: 1000,
      end: 10000,
      delayMs: 0.7,
      cpuMs: 8,
      overviewMs: 4.9,
    })
    expect(measure(300, 1)).toBeUndefined()
    expect(measure(1200, 2)).toBeUndefined()
  })

  it('excludes a previous frame still rendering when the edit was requested', () => {
    const next = { ...frame, ts: 17_000, tts: 9000, tdur: 7000 }
    const spans = [...left, ...right].map(event =>
      mark(event.name, event.ts + 16_000, event.tts + 8500),
    )
    const measure = overviewFrames(
      [main, frame, ...left, ...right, next, ...spans],
      1,
    )

    // The request arrived between panes. The model changed after both.
    expect(measure(4501, 2)).toBeUndefined()
    expect(measure(10_500, 2)?.cpuMs).toBe(7)
  })

  it('rejects incomplete splits, truncated spans and stale frames', () => {
    const measure = overviewFrames([main, frame, ...left], 1)

    expect(measure(0, 1)?.overviewMs).toBe(2)
    expect(measure(0, 2)).toBeUndefined()
    expect(measure(-90000, 1)).toBeUndefined()
    expect(overviewFrames([main, frame, left[0]], 1)(0, 1)).toBeUndefined()
  })
})
