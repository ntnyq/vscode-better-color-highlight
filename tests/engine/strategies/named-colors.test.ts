import { describe, expect, it } from 'vitest'
import { findNamedColors } from '../../../src/engine/strategies/named-colors'

describe('findNamedColors', () => {
  it.each(['css', 'scss', 'less', 'plaintext'])(
    'distinguishes tangent functions from the tan color in %s',
    languageId => {
      const text =
        '.x { color: rgb(tan(90deg) 0 0); a: TAN(0); b: tan(; color: tan; }'
      const start = text.lastIndexOf('tan')

      expect(
        findNamedColors(text, { languageId, namedColorMatchMode: 'always' }),
      ).toStrictEqual([{ start, end: start + 3, color: 'rgb(210, 180, 140)' }])
    },
  )

  it('retains independent tan operands around rejected tangent calculations', () => {
    const text = 'color-mix(in srgb, tan, rgb(tan(90deg) 0 0))'
    const start = text.indexOf('tan')

    expect(findNamedColors(text)).toStrictEqual([
      { start, end: start + 3, color: 'rgb(210, 180, 140)' },
    ])
  })

  it('ignores keywords and declaration boundaries in comments and strings', () => {
    const text =
      '.a { color: /* red; */ blue; content: "green"; background: black }'

    expect(
      findNamedColors(text, { languageId: 'css' }).map(match =>
        text.slice(match.start, match.end),
      ),
    ).toStrictEqual(['blue', 'black'])
  })

  it('handles dense declarations and resets at the next selector', () => {
    const text = `.a { color: ${'red '.repeat(20000)}; } .blue {}`

    expect(findNamedColors(text, { languageId: 'css' })).toHaveLength(20000)
  })

  it('finds named color "red"', () => {
    const result = findNamedColors('color: red;')

    expect(result).toStrictEqual([
      { start: 7, end: 10, color: 'rgb(255, 0, 0)' },
    ])
  })

  it('finds a named color at the start of the string', () => {
    const result = findNamedColors('red')

    expect(result).toStrictEqual([
      { start: 0, end: 3, color: 'rgb(255, 0, 0)' },
    ])
  })

  it('finds named color "rebeccapurple"', () => {
    const result = findNamedColors('color: rebeccapurple;')

    expect(result).toStrictEqual([
      { start: 7, end: 20, color: 'rgb(102, 51, 153)' },
    ])
  })

  it('skips colors preceded by $ (SCSS variable)', () => {
    const result = findNamedColors('$red: #ff0000;')

    expect(result).toStrictEqual([])
  })

  it('skips colors preceded by @ (Less variable)', () => {
    const result = findNamedColors('@red: #ff0000;')

    expect(result).toStrictEqual([])
  })

  it('skips colors preceded by - (hyphenated)', () => {
    const result = findNamedColors('dark-red')

    expect(result).toStrictEqual([])
  })

  it('finds multiple named colors', () => {
    const result = findNamedColors('color: red; bg: blue;')

    expect(result).toHaveLength(2)
  })

  it('skips selector names in CSS-like languages', () => {
    const result = findNamedColors('.red { color: blue; }', {
      languageId: 'css',
    })

    expect(result).toStrictEqual([
      { start: 14, end: 18, color: 'rgb(0, 0, 255)' },
    ])
  })

  it('skips selector names in Stylus files', () => {
    const text = '.red\n  color red'
    const result = findNamedColors(text, {
      languageId: 'stylus',
    })

    expect(result).toStrictEqual([
      { start: 13, end: 16, color: 'rgb(255, 0, 0)' },
    ])
  })

  it('keeps CSS syntax filtering when named color mode is always', () => {
    const result = findNamedColors('.red { color: blue; }\n@layer red;', {
      languageId: 'css',
      namedColorMatchMode: 'always',
    })

    expect(result).toStrictEqual([
      { start: 14, end: 18, color: 'rgb(0, 0, 255)' },
    ])
  })

  it('allows standalone CSS named values when named color mode is always', () => {
    const result = findNamedColors('red', {
      languageId: 'css',
      namedColorMatchMode: 'always',
    })

    expect(result).toStrictEqual([
      { start: 0, end: 3, color: 'rgb(255, 0, 0)' },
    ])
  })

  it('skips named colors in CSS at-rules', () => {
    const result = findNamedColors('@layer red;', {
      languageId: 'css',
    })

    expect(result).toStrictEqual([])
  })

  it('skips named colors in CSS at-rule conditions', () => {
    const result = findNamedColors('@supports (color: red) { .item {} }', {
      languageId: 'css',
    })

    expect(result).toStrictEqual([])
  })

  it('skips named colors in CSS custom property names', () => {
    const result = findNamedColors(':root { --red: #f00; color: red; }', {
      languageId: 'css',
    })

    expect(result).toStrictEqual([
      { start: 28, end: 31, color: 'rgb(255, 0, 0)' },
    ])
  })

  it('keeps explicit word matching permissive without a CSS-like context', () => {
    const result = findNamedColors('const color = "red"')

    expect(result).toStrictEqual([
      { start: 15, end: 18, color: 'rgb(255, 0, 0)' },
    ])
  })

  it('defers Flutter Material members to the Dart color strategy', () => {
    expect(
      findNamedColors('final color = Colors.red;', {
        languageId: 'dart',
        namedColorMatchMode: 'always',
      }),
    ).toStrictEqual([])
  })

  it('keeps plain named colors in Dart source', () => {
    expect(
      findNamedColors("const label = 'red';", {
        languageId: 'dart',
        namedColorMatchMode: 'always',
      }),
    ).toStrictEqual([{ start: 15, end: 18, color: 'rgb(255, 0, 0)' }])
  })

  it('skips normalized Dart color component names', () => {
    expect(
      findNamedColors(
        `final color = Color.from(
          alpha: 1,
          red: 0.2,
          green: 0.3,
          blue: 0.4,
          colorSpace: ColorSpace.displayP3,
        );`,
        {
          languageId: 'dart',
          namedColorMatchMode: 'always',
        },
      ),
    ).toStrictEqual([])
  })

  it(
    'skips many Dart component names without repeated constructor scans',
    { timeout: 500 },
    () => {
      const text =
        'Color.from(alpha: 1, red: 0.1, green: 0.2, blue: 0.3);\n'.repeat(1600)

      expect(
        findNamedColors(text, {
          languageId: 'dart',
          namedColorMatchMode: 'always',
        }),
      ).toStrictEqual([])
    },
  )
})
