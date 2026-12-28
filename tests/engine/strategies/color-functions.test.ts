import { describe, expect, it } from 'vitest'
import { findColorFunctions } from '../../../src/engine/strategies/color-functions'

describe('findColorFunctions', () => {
  it.each(['1', '.', ' ', '--'])(
    'bounds malformed shorthand scanning for repeated %j',
    repeated => {
      const text = `--brand-rgb: ${repeated.repeat(64_000)}x`

      expect(findColorFunctions(text)).toStrictEqual([])
    },
  )

  it('finds rgb() function', () => {
    const result = findColorFunctions('color: rgb(255, 0, 0);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
  })

  it('preserves low numeric rgb() channels as 0-255 values', () => {
    const result = findColorFunctions('color: rgb(1, 1, 1);')

    expect(result).toStrictEqual([
      {
        start: 7,
        end: 19,
        color: 'rgb(1, 1, 1)',
      },
    ])
  })

  it('scales percentage rgb() channels to 0-255 values', () => {
    const result = findColorFunctions('color: rgb(1%, 1%, 1%);')

    expect(result).toStrictEqual([
      {
        start: 7,
        end: 22,
        color: 'rgb(3, 3, 3)',
      },
    ])
  })

  it('finds rgba() function', () => {
    const result = findColorFunctions('color: rgba(255, 0, 0, 0.5);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toContain('rgba')
  })

  it('finds Hyprland rgba() hex colors', () => {
    const result = findColorFunctions('col.active_border = rgba(33ccffee)')

    expect(result).toStrictEqual([
      {
        start: 20,
        end: 34,
        color: 'rgba(51, 204, 255, 0.933)',
      },
    ])
  })

  it('ignores short Hyprland rgba() hex colors', () => {
    const result = findColorFunctions('col.active_border = rgba(f0ae)')

    expect(result).toHaveLength(0)
  })

  it('finds hsl() function', () => {
    const result = findColorFunctions('color: hsl(0, 100%, 50%);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
  })

  it('finds hsla() function', () => {
    const result = findColorFunctions('color: hsla(0, 100%, 50%, 0.5);')

    expect(result).toHaveLength(1)
  })

  it('finds space-delimited hsl()', () => {
    const result = findColorFunctions('color: hsl(0 100% 50%);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
  })

  it('finds lch() function', () => {
    const result = findColorFunctions('color: lch(50 30 0);')

    expect(result).toHaveLength(1)
  })

  it('uses CSS percentage reference ranges for lch() channels', () => {
    const percentages = findColorFunctions('lch(50% 20% 30)')
    const numbers = findColorFunctions('lch(50 30 30)')

    expect(percentages[0].color).toBe(numbers[0].color)
  })

  it('finds oklch() function', () => {
    const result = findColorFunctions('color: oklch(0.5 0.1 0);')

    expect(result).toHaveLength(1)
  })

  it('finds lab() function', () => {
    const result = findColorFunctions('color: lab(50 0 0);')

    expect(result).toHaveLength(1)
  })

  it('uses CSS percentage reference ranges for lab() channels', () => {
    const percentages = findColorFunctions('lab(50% 20% -20%)')
    const numbers = findColorFunctions('lab(50 25 -25)')

    expect(percentages[0].color).toBe(numbers[0].color)
  })

  it('finds oklab() function', () => {
    const result = findColorFunctions('color: oklab(0.5 0 0);')

    expect(result).toHaveLength(1)
  })

  it('finds CSS variable shorthand', () => {
    const result = findColorFunctions('--color-rgb: 255 0 0;')

    expect(result).toHaveLength(1)
  })

  it('excludes leading whitespace from the shorthand length limit and recovers after overflow', () => {
    const value = '255 0 0'.padEnd(256)
    const valid = `--valid-rgb:\n${' '.repeat(1000)}${value};`
    const text = `--empty-rgb: ; --long-rgb: ${value} ; ${valid}`

    expect(findColorFunctions(text)).toStrictEqual([
      {
        start: text.indexOf(valid),
        end: text.length,
        color: 'rgb(255, 0, 0)',
        editMode: 'read-only',
      },
    ])
  })

  it('retains valid children of an invalid color and later siblings', () => {
    const text =
      'color-mix(in invalid, rgb(255 0 0), hwb(120 0% 0%)); rgb(0 0 255)'

    expect(
      findColorFunctions(text).map(({ start, end, color }) => [
        text.slice(start, end),
        color,
      ]),
    ).toStrictEqual([
      ['rgb(255 0 0)', 'rgb(255, 0, 0)'],
      ['hwb(120 0% 0%)', 'rgb(0, 255, 0)'],
      ['rgb(0 0 255)', 'rgb(0, 0, 255)'],
    ])
  })

  it('counts only supported functions toward the nesting limit', () => {
    const atLimit = `${'rgb(calc('.repeat(31)}rgb(1 2 3)${'))'.repeat(31)}`
    const text = `${atLimit}; rgb(calc(${atLimit})); rgb(4 5 6)`

    expect(findColorFunctions(text).map(({ start }) => start)).toStrictEqual([
      text.indexOf('rgb(1'),
      text.indexOf('rgb(4'),
    ])
  })

  it('preserves low numeric RGB shorthand channels as 0-255 values', () => {
    const result = findColorFunctions('--color-rgb: 1 1 1;')

    expect(result).toStrictEqual([
      {
        start: 0,
        end: 19,
        color: 'rgb(1, 1, 1)',
        editMode: 'read-only',
      },
    ])
  })

  it('finds CSS variable shorthand with signed lab channels', () => {
    const result = findColorFunctions('--token-lab: 70 +20 -30;')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(187, 160, 226)')
  })

  it('finds CSS variable shorthand with signed oklab channels', () => {
    const result = findColorFunctions('--token-oklab: 0.7 +0.1 -0.05;')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(200, 131, 188)')
  })

  it('finds color() in display-p3 space', () => {
    const result = findColorFunctions('color: color(display-p3 1 0 0);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
  })

  it('finds color() with alpha channel', () => {
    const result = findColorFunctions('color: color(srgb 1 0 0 / 0.5);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgba(255, 0, 0, 0.5)')
  })

  it('ignores color() inside a larger identifier', () => {
    expect(findColorFunctions('mycolor(srgb 1 0 0)')).toStrictEqual([])
  })

  it('preserves slash alpha in space-delimited rgb()', () => {
    const result = findColorFunctions('color: rgb(42 42 42 / 0.42);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgba(42, 42, 42, 0.42)')
  })

  it('preserves slash alpha in space-delimited hsl()', () => {
    const result = findColorFunctions('color: hsl(0 100% 50% / 42%);')

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgba(255, 0, 0, 0.42)')
  })

  it('skips malformed numeric channels', () => {
    const result = findColorFunctions('color: rgb(1*2, 0, 0);')

    expect(result).toStrictEqual([])
  })
})
