import { readFileSync } from 'node:fs'
import process from 'node:process'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function mainThread(events: readonly unknown[], pid: number) {
  for (const event of events) {
    if (
      isRecord(event) &&
      event.pid === pid &&
      event.name === 'thread_name' &&
      isRecord(event.args) &&
      event.args.name === 'CrRendererMain' &&
      isNumber(event.tid)
    ) {
      return event.tid
    }
  }

  throw new Error('Renderer main thread missing from trace')
}

interface Point {
  time: number
  cpu: number
}

/**
 * Use Chromium's cumulative thread clock at both ends of each scheduler
 * task. Summing nested task durations double counts work, and rounding to
 * the nearest CDP poll can include the first edit of the next burst.
 * All input timestamps use the trace's monotonic microsecond clock.
 */
export function rendererClock(events: readonly unknown[], pid: number) {
  const tid = mainThread(events, pid)
  const points: Point[] = []

  for (const event of events) {
    if (isRecord(event) && event.pid === pid && event.tid === tid) {
      addTask(points, event)
    }
  }

  points.sort((a, b) => a.time - b.time || a.cpu - b.cpu)

  return (start: number, end: number) => {
    if (!(end > start)) {
      throw new RangeError('Expected a positive measurement interval')
    }

    return (cpuAt(points, end) - cpuAt(points, start)) / 1000
  }
}

function addTask(points: Point[], event: Record<string, unknown>) {
  const { name, ph, ts, dur, tts, tdur } = event

  if (
    ph === 'X' &&
    name === 'ThreadControllerImpl::RunTask' &&
    isNumber(ts) &&
    isNumber(tts) &&
    isNumber(dur) &&
    isNumber(tdur)
  ) {
    points.push({ time: ts, cpu: tts }, { time: ts + dur, cpu: tts + tdur })
  }
}

function cpuAt(points: readonly Point[], time: number) {
  let low = 0
  let high = points.length

  while (low < high) {
    const mid = Math.floor((low + high) / 2)

    if (points[mid].time < time) {
      low = mid + 1
    } else {
      high = mid
    }
  }

  if (low < points.length && points[low].time === time) {
    return points[low].cpu
  }

  if (!low || low === points.length) {
    throw new RangeError('Thread timestamps do not cover measurement interval')
  }

  const left = points[low - 1]
  const right = points[low]
  const fraction = (time - left.time) / (right.time - left.time)

  return left.cpu + fraction * (right.cpu - left.cpu)
}

interface Frame {
  start: number
  end: number
  cpuMs: number
}

interface Mark {
  time: number
  cpu: number
  begin: boolean
}

/**
 * Isolated host traces mark each editor's overview calculation with
 * bch-begin / bch-end. Match the first marked task after the model edit
 * on the same monotonic clock. Never substitute a later complete frame.
 */
export function overviewFrames(events: readonly unknown[], pid: number) {
  const tid = mainThread(events, pid)
  const frames: Frame[] = []
  const marks: Mark[] = []

  for (const event of events) {
    if (!isRecord(event) || event.pid !== pid || event.tid !== tid) {
      continue
    }

    if (!isNumber(event.ts)) {
      continue
    }

    const { ts, tts, name, ph } = event

    if (ph === 'X') {
      addFrame(frames, event, ts)
    } else if (ph === 'I' && isOverviewMark(name) && isNumber(tts)) {
      marks.push({ time: ts, cpu: tts, begin: name === 'bch-begin' })
    }
  }

  frames.sort((a, b) => a.start - b.start)
  marks.sort((a, b) => a.time - b.time)

  return (editUs: number, panes: 1 | 2) => {
    const index = marks.findIndex(mark => mark.time >= editUs)
    const first = index < 0 ? undefined : marks[index]

    if (first?.begin !== true || first.time - editUs >= 85_000) {
      return undefined
    }

    const frame = frames.find(
      item =>
        item.start >= editUs &&
        item.start <= first.time &&
        first.time < item.end,
    )

    if (!frame) {
      return undefined
    }

    const cpu = overviewCpu(marks, index, panes, frame)

    if (cpu === undefined) {
      return undefined
    }

    return {
      ...frame,
      delayMs: (frame.start - editUs) / 1000,
      overviewMs: cpu / 1000,
    }
  }
}

function isOverviewMark(name: unknown) {
  return name === 'bch-begin' || name === 'bch-end'
}

function addFrame(frames: Frame[], event: Record<string, unknown>, ts: number) {
  const { dur, tdur, args, name } = event

  if (
    name === 'ThreadControllerImpl::RunTask' &&
    isRecord(args) &&
    args.src_func === 'ScheduledActionSendBeginMainFrame' &&
    isNumber(dur) &&
    isNumber(tdur)
  ) {
    frames.push({ start: ts, end: ts + dur, cpuMs: tdur / 1000 })
  }
}

function overviewCpu(
  marks: Mark[],
  index: number,
  panes: number,
  frame: Frame,
) {
  let cpu = 0

  for (let i = index; i < index + panes * 2; i += 2) {
    const start = marks.at(i)
    const end = marks.at(i + 1)

    if (
      start?.begin !== true ||
      !end ||
      end.begin ||
      end.time > frame.end ||
      end.cpu < start.cpu
    ) {
      return undefined
    }

    cpu += end.cpu - start.cpu
  }

  // An extra span would make attribution to the requested panes ambiguous.
  const next = marks.at(index + panes * 2)

  return next && next.time < frame.end ? undefined : cpu
}

// pnpm exec node benchmarks/renderer-cpu.ts trace.json windows.json
// windows.json contains { "pid": 42, "windows": [[startUs, endUs], ...] }.
if (import.meta.main) {
  const [, , tracePath, windowsPath] = process.argv
  const trace: unknown = JSON.parse(readFileSync(tracePath, 'utf8'))
  const events =
    isRecord(trace) && !Array.isArray(trace) ? trace.traceEvents : trace
  const input: unknown = JSON.parse(readFileSync(windowsPath, 'utf8'))

  if (
    !Array.isArray(events) ||
    !isRecord(input) ||
    !isNumber(input.pid) ||
    !Array.isArray(input.windows)
  ) {
    throw new TypeError(
      'Expected Chromium events and renderer measurement windows',
    )
  }

  const cpu = rendererClock(events, input.pid)
  const results = input.windows.map((window: unknown) => {
    if (
      !Array.isArray(window) ||
      !isNumber(window[0]) ||
      !isNumber(window[1])
    ) {
      throw new TypeError('Expected start and end timestamps in microseconds')
    }

    return cpu(window[0], window[1])
  })

  process.stdout.write(JSON.stringify(results))
}
