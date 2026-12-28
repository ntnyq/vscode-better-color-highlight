import { describe, expect, it } from 'vitest'
import { getColorPresentations } from '../../../src/shared/color/presentation'

describe('getColorPresentations', () => {
  it.each(['.', '0..5'])('rejects the invalid alpha value %s', alpha => {
    expect(getColorPresentations(`rgba(255, 0, 0, ${alpha})`)).toBeNull()
  })

  it('formats rgba colors as hex, rgb, hsl, oklch, and alpha text', () => {
    expect(getColorPresentations('rgba(255, 0, 0, 0.5)')).toStrictEqual({
      alpha: '50%',
      hex: '#ff000080',
      hsl: 'hsl(0 100% 50% / 0.5)',
      oklch: 'oklch(62.8% 0.258 29.2 / 0.5)',
      rgb: 'rgba(255, 0, 0, 0.5)',
    })
  })

  it('formats transparent hex in ARGB byte order when configured', () => {
    expect(
      getColorPresentations('rgba(255, 0, 0, 0.5)', { useARGB: true })?.hex,
    ).toBe('#80ff0000')
  })
})
