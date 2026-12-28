import { describe, expect, it } from 'vitest'
import { findColorFunctions } from '../../../src/engine/strategies/color-functions'

describe('HWB color functions', () => {
  it('finds hwb() with space syntax', () => {
    const result = findColorFunctions('color: hwb(0 0% 0%);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
  })

  it('finds hwb() with alpha', () => {
    const result = findColorFunctions('color: hwb(0 0% 0% / 0.5);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toContain('rgba')
  })

  it('finds hwb() with degree units', () => {
    const result = findColorFunctions('color: hwb(0deg 0% 0%);')

    expect(result).toHaveLength(1)
  })

  it('ignores hwb() inside a larger identifier', () => {
    expect(findColorFunctions('myhwb(0 0% 0%)')).toStrictEqual([])
  })

  it('finds hwb() with decimal percentages in space syntax', () => {
    const result = findColorFunctions('color: hwb(120.5 40.25% 10.75% / 50%);')

    expect(result).toHaveLength(1)
  })

  it('clamps hwb() percentages above 100 instead of rejecting the color', () => {
    const result = findColorFunctions('color: hwb(0 100.1% 0%);')

    expect(result[0].color).toBe('rgb(255, 255, 255)')
  })
})
