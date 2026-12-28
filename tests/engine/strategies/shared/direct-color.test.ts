import { describe, expect, it } from 'vitest'
import { resolveDirectColor } from '../../../../src/engine/strategies/shared/direct-color'

describe('resolveDirectColor', () => {
  it.each([
    ['#f00', 'rgb(255, 0, 0)'],
    ['0xff0000', 'rgb(255, 0, 0)'],
    ['HWB(0 0% 0%)', 'rgb(255, 0, 0)'],
    ['rgba(ff0000ff)', 'rgb(255, 0, 0)'],
    ['--brand-rgb: 255 0 0;', 'rgb(255, 0, 0)'],
    ['red', 'rgb(255, 0, 0)'],
    ['#f00 #fff', null],
    ['invalid(rgb(255 0 0))', null],
    ['red blue', null],
  ])('resolves only the complete literal %s', async (value, expected) => {
    await expect(resolveDirectColor(value)).resolves.toBe(expected)
  })

  it('honors byte order and named color settings independently', async () => {
    const context = { useARGB: true, namedColorMatchMode: 'never' } as const

    await expect(resolveDirectColor('#80ff0000', context)).resolves.toBe(
      'rgba(255, 0, 0, 0.502)',
    )
    await expect(resolveDirectColor('red', context)).resolves.toBeNull()
  })
})
