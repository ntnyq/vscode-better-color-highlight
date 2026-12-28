import type { Profiler } from 'node:inspector'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { profileSamples } from '../../benchmarks/cpu-profile'

const profile = fromPartial<Profiler.Profile>({
  startTime: 1000,
  endTime: 2000,
  nodes: [
    { id: 3, callFrame: { functionName: 'getPositionAt' } },
    { id: 1, callFrame: { functionName: '(root)' }, children: [2, 4] },
    {
      id: 2,
      callFrame: { functionName: 'getOverviewRulerDecorations' },
      children: [3],
    },
    { id: 4, callFrame: { functionName: '(garbage collector)' } },
  ],
  samples: [3, 4, 3],
  timeDeltas: [100, 300, 200],
})

describe('CPU profile windows', () => {
  it('keeps caller context and counts boundary samples once', () => {
    const select = profileSamples(profile)
    const first = [...select(1100, 1400)]
    const next = [...select(1400, 1700)]

    expect(first).toHaveLength(1)
    expect(first[0].frames.map(frame => frame.functionName)).toStrictEqual([
      'getPositionAt',
      'getOverviewRulerDecorations',
      '(root)',
    ])
    expect(next.map(sample => sample.timestamp)).toStrictEqual([1400, 1600])
    expect(next[0].frames[0].functionName).toBe('(garbage collector)')
  })

  it('rejects missing timestamps, broken stacks and partial windows', () => {
    expect(() => profileSamples({ ...profile, timeDeltas: [] })).toThrow(
      'timestamps',
    )
    const select = profileSamples({ ...profile, nodes: [] })

    expect(() => [...select(1000, 1200)]).toThrow('call tree')
    expect(() => [...select(1000, 2100)]).toThrow('interval')
  })
})
