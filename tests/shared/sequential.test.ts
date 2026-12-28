import { describe, expect, it, vi } from 'vitest'
import { visitInOrder } from '../../src/shared/sequential'

describe('visitInOrder', () => {
  it('visits synchronous items without queuing a microtask for each one', async () => {
    const visited: number[] = []
    const pending = Promise.withResolvers<undefined>()
    const pauses = new Map([[3, pending.promise]])
    const result = visitInOrder([1, 2, 3, 4], item => {
      visited.push(item)

      return pauses.get(item)
    })

    expect(visited).toStrictEqual([1, 2, 3])
    pending.resolve(undefined)
    await result
    expect(visited).toStrictEqual([1, 2, 3, 4])
  })

  it('waits for each visit and stops at a defined falsy result', async () => {
    const pending = Promise.withResolvers<number | undefined>()
    const visit = vi
      .fn<(item: number) => Promise<number | undefined>>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(0)
    const result = visitInOrder([1, 2, 3], visit)

    await Promise.resolve()
    expect(visit.mock.calls).toStrictEqual([[1]])
    pending.resolve(undefined)
    expect(await result).toBe(0)
    expect(visit.mock.calls).toStrictEqual([[1], [2]])
  })

  it('propagates a failure without starting later visits', async () => {
    const failure = new Error('visit failed')
    const visit = vi
      .fn<(item: number) => Promise<void>>()
      .mockRejectedValue(failure)

    await expect(visitInOrder([1, 2], visit)).rejects.toBe(failure)
    expect(visit).toHaveBeenCalledOnce()
  })
})
