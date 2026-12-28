import { describe, expect, it } from 'vitest'
import { createColorSwatch } from '../../../src/shared/color/swatch'

describe('color preview SVGs', () => {
  it.each(['rgb(0, 0, 0)', 'rgb(255, 255, 255)'])(
    'outlines opaque %s without a grid',
    color => {
      const svg = atob(createColorSwatch(color, 'icon')!.split(',')[1])

      expect(svg).toContain('width="16" height="16" rx="3"')
      expect(svg).toContain('stroke="#888"')
      expect(svg).not.toContain('<pattern')
    },
  )

  it.each([
    [0, '#01020300'],
    [0.5, '#01020380'],
  ] as const)('shows a checkerboard under alpha %s', (alpha, hex) => {
    const svg = atob(
      createColorSwatch(`rgba(1, 2, 3, ${alpha})`, {
        hex,
        alpha: `${alpha * 100}%`,
      })!.split(',')[1],
    )

    expect(svg).toContain('width="320" height="88"')
    expect(svg).toContain(`>${alpha * 100}% opacity</text>`)
    expect(svg).toContain('fill="url(#grid)"')
    expect(svg).toContain(`fill="rgb(1,2,3)" fill-opacity="${alpha}"`)
  })

  it('rejects arbitrary markup', () => {
    expect(
      createColorSwatch('rgb(0, 0, 0)', { hex: '<script/>', alpha: '100%' }),
    ).toBeNull()
    expect(createColorSwatch('red"/><script/>', 'icon')).toBeNull()
  })
})
