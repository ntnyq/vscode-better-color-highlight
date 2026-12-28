import type { Profiler } from 'node:inspector'

/** Resolve a sampled leaf to its callers once, including native V8 frames. */
function resolveStacks(nodes: Profiler.ProfileNode[]) {
  const frames = new Map(nodes.map(node => [node.id, node.callFrame]))
  const parents = new Map<number, number>()
  const cache = new Map<number, Profiler.ProfileNode['callFrame'][]>()

  for (const node of nodes) {
    for (const child of node.children ?? []) {
      parents.set(child, node.id)
    }
  }

  return (leaf: number) => {
    const cached = cache.get(leaf)

    if (cached) {
      return cached
    }

    const stack: Profiler.ProfileNode['callFrame'][] = []
    let id: number | undefined = leaf

    while (id !== undefined) {
      const frame = frames.get(id)

      if (!frame || stack.length >= frames.size) {
        throw new Error('Invalid CPU profile call tree')
      }

      stack.push(frame)
      id = parents.get(id)
    }

    cache.set(leaf, stack)

    return stack
  }
}

/**
 * Select V8 samples by their timestamp on the Chromium trace clock.
 * Windows use microseconds and exclude their end, so adjacent phases cannot
 * count a sample twice. Sample counts are not thread CPU durations.
 */
export function profileSamples(profile: Profiler.Profile) {
  const { samples, timeDeltas, startTime, endTime } = profile

  if (!samples || !timeDeltas || samples.length !== timeDeltas.length) {
    throw new Error('Missing or mismatched CPU profile samples and timestamps')
  }

  const stack = resolveStacks(profile.nodes)
  let time = startTime
  const times = timeDeltas.map(delta => {
    time += delta

    return time
  })

  return function* select(start: number, end: number) {
    if (!(start >= startTime && end <= endTime && start < end)) {
      throw new RangeError('CPU profile does not cover measurement interval')
    }

    for (const [index, timestamp] of times.entries()) {
      if (timestamp >= start && timestamp < end) {
        yield {
          timestamp,
          frames: stack(samples[index]),
        }
      }
    }
  }
}
