import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findCssVars } from '../../../../src/engine/strategies/css-vars'
import {
  collectCssVarDeclarations,
  splitCssSelectorList,
} from '../../../../src/engine/strategies/css-vars/parser'
import type { CssVarDeclaration } from '../../../../src/engine/strategies/css-vars/parser'
import {
  findCssVarUsages,
  resolveCssVarDefinition,
  resolveCssVarMatches,
} from '../../../../src/engine/strategies/css-vars/resolver'
import type { LoadCssVarSourceDeclarationsOptions } from '../../../../src/engine/strategies/css-vars/sources'
import { FIXTURE_VARS_CSS } from '../../../fixtures'

const { loadCssVarSourceDeclarationsMock } = vi.hoisted(() => ({
  loadCssVarSourceDeclarationsMock: vi
    .fn<
      (
        options: LoadCssVarSourceDeclarationsOptions,
      ) => Promise<CssVarDeclaration[]>
    >()
    .mockResolvedValue([]),
}))

vi.mock(import('../../../../src/engine/strategies/css-vars/sources'), () => ({
  loadCssVarSourceDeclarations: loadCssVarSourceDeclarationsMock,
}))

describe('findCssVars', () => {
  beforeEach(() => {
    loadCssVarSourceDeclarationsMock.mockReset()
    loadCssVarSourceDeclarationsMock.mockResolvedValue([])
  })

  it.each([
    'initial',
    'INITIAL',
    'var(--missing)',
    'calc(var(--missing) + 1px)',
    'var(--other)',
  ])('uses caller fallback for a guaranteed-invalid value: %s', async value => {
    const text = `:root { --other: initial; --x: ${value}; } .a { color: var(--x, red); }`
    const matches = await findCssVars(text)

    expect(matches.at(-1)).toStrictEqual({
      start: text.lastIndexOf('var(--x'),
      end: text.lastIndexOf('var(--x') + 'var(--x, red)'.length,
      color: 'rgb(255, 0, 0)',
    })
    await expect(
      resolveCssVarDefinition(text, text.lastIndexOf('var(--x'), {
        currentDeclarations: collectCssVarDeclarations(text, {
          filePath: '/workspace/main.css',
          trustedSelectors: [':root'],
        }),
        externalDeclarations: [],
      }),
    ).resolves.toBeNull()
  })

  it.each([
    '1rem',
    'rgb(bogus)',
    'var(--missing,)',
    'calc(1px + var(--missing, 2px))',
  ])('does not use fallback for a valid non-color value: %s', async value => {
    const text = `:root { --x: ${value}; } .a { color: var(--x, red); }`

    await expect(findCssVars(text)).resolves.toStrictEqual([])
  })

  it('uses invalid-value fallbacks inside aliases and color functions', async () => {
    const text =
      ':root { --x: initial; --alias: var(--x, red); } .a { color: var(--alias); background: rgb(var(--x, 255) 0 0); }'
    const matches = await findCssVars(text)

    expect(matches).toStrictEqual(
      expect.arrayContaining([
        {
          start: text.indexOf('var(--alias)'),
          end: text.indexOf('var(--alias)') + 'var(--alias)'.length,
          color: 'rgb(255, 0, 0)',
        },
        {
          start: text.indexOf('rgb('),
          end: text.indexOf('rgb(') + 'rgb(var(--x, 255) 0 0)'.length,
          color: 'rgb(255, 0, 0)',
        },
      ]),
    )
  })

  it('indexes declarations once instead of searching unrelated names per usage', async () => {
    const count = 1000
    const text = Array.from(
      { length: count },
      (_, index) => `.a${index} { --c${index}: red; color: var(--c${index}); }`,
    ).join('\n')
    let nameReads = 0
    const currentDeclarations = collectCssVarDeclarations(text, {
      trustedSelectors: [],
    }).map(
      declaration =>
        new Proxy(declaration, {
          get(target, key, receiver) {
            nameReads += Number(key === 'name')

            return Reflect.get(target, key, receiver) as unknown
          },
        }),
    )
    const matches = await resolveCssVarMatches(text, {
      currentDeclarations,
      externalDeclarations: [],
    })

    expect(matches).toHaveLength(count)
    expect(nameReads).toBeLessThan(count * 5)
  })

  it('yields to timers and discards partial results when cancelled', async () => {
    const text = `:root { --x: red; }${'.a { color: var(--x); }'.repeat(2000)}`
    const signal = { isCancellationRequested: false }
    const cancellation = setTimeout(() => {
      signal.isCancellationRequested = true
    }, 0)

    try {
      await expect(
        findCssVars(text, { languageId: 'css', signal }),
      ).resolves.toStrictEqual([])
      expect(signal.isCancellationRequested).toBe(true)
    } finally {
      clearTimeout(cancellation)
    }
  })

  it.each(['current', 'external'])(
    'indexes repeated variable names by context in %s declarations',
    async source => {
      const count = 1000
      const selectors = Array.from(
        { length: count },
        (_, index) => `.a${index}`,
      )
      const text = selectors
        .map(selector => `${selector} { --brand: red; color: var(--brand); }`)
        .join('\n')
      let contextReads = 0
      const declarations = collectCssVarDeclarations(text, {
        trustedSelectors: selectors,
      }).map(
        declaration =>
          new Proxy(declaration, {
            get(target, key, receiver) {
              contextReads += Number(key === 'selectorContext')

              return Reflect.get(target, key, receiver) as unknown
            },
          }),
      )
      const matches = await resolveCssVarMatches(text, {
        currentDeclarations: selectCurrentDeclarations(source, declarations),
        externalDeclarations: selectExternalDeclarations(source, declarations),
      })

      expect(matches).toHaveLength(count)
      expect(matches.every(match => match.color === 'rgb(255, 0, 0)')).toBe(
        true,
      )
      expect(contextReads).toBeLessThan(count * 5)
    },
  )

  it('marks default trusted selectors as trusted', () => {
    const declarations = collectCssVarDeclarations(
      ':root { --brand: #0ea5e9; } [data-theme=dark] { --brand: white; }',
      {
        filePath: '/workspace/src/app.css',
        trustedSelectors: [':root', 'html', 'body', ':host'],
      },
    )

    expect(declarations).toHaveLength(2)
    expect(declarations[0]).toMatchObject({
      name: '--brand',
      value: '#0ea5e9',
      selector: ':root',
      isTrusted: true,
    })
    expect(declarations[1]).toMatchObject({
      name: '--brand',
      value: 'white',
      selector: '[data-theme=dark]',
      isTrusted: false,
    })
  })

  it('uses ARGB interpretation for custom property values', async () => {
    const text = ':root { --brand: #80ff0000; } .x { color: var(--brand); }'

    const result = await findCssVars(text, {
      languageId: 'css',
      useARGB: true,
    })

    expect(result).toStrictEqual([
      {
        start: text.indexOf('var(--brand)'),
        end: text.indexOf('var(--brand)') + 'var(--brand)'.length,
        color: 'rgba(255, 0, 0, 0.502)',
      },
    ])
  })

  it('does not resolve named custom property values when disabled', async () => {
    const text = ':root { --brand: red; } .x { color: var(--brand); }'

    const result = await findCssVars(text, {
      languageId: 'css',
      namedColorMatchMode: 'never',
    })

    expect(result).toStrictEqual([])
  })

  it('stops at an unfinished selector comment without truncating quoted text', () => {
    expect(
      splitCssSelectorList('[title="/*"], a/*,*/ b, .last /* ignored, .next'),
    ).toStrictEqual(['[title="/*"]', 'a b', '.last'])
  })

  it('splits selector lists without splitting inside strings, brackets, or parentheses', () => {
    expect(
      splitCssSelectorList(
        String.raw`:root, [data-theme="light,dark"], :is(html, body), .icon[data-url="data:image/svg+xml,%3Csvg%3E"]`,
      ),
    ).toStrictEqual([
      ':root',
      '[data-theme="light,dark"]',
      ':is(html, body)',
      '.icon[data-url="data:image/svg+xml,%3Csvg%3E"]',
    ])
  })

  it('walks nested at-rule bodies without treating at-rules as selectors', () => {
    const declarations = collectCssVarDeclarations(
      `
        @media (prefers-color-scheme: dark) {
          :root { --media-brand: #111111; }
        }

        @layer theme {
          html { --layer-brand: #222222; }
        }

        @media screen {
          @supports (color: color(display-p3 1 0 0)) {
            body { --supports-brand: #333333; }
          }
        }
      `,
      {
        trustedSelectors: [':root', 'html', 'body'],
      },
    )

    expect(
      declarations.map(({ name, normalizedSelector, value }) => ({
        name,
        normalizedSelector,
        value,
      })),
    ).toStrictEqual([
      {
        name: '--media-brand',
        normalizedSelector: ':root',
        value: '#111111',
      },
      {
        name: '--layer-brand',
        normalizedSelector: 'html',
        value: '#222222',
      },
      {
        name: '--supports-brand',
        normalizedSelector: 'body',
        value: '#333333',
      },
    ])
  })

  it('emits selector list declarations per selector item', () => {
    const declarations = collectCssVarDeclarations(
      ':root, html, [data-theme="brand,primary"] { --brand: red; }',
      {
        trustedSelectors: [':root', 'html'],
      },
    )

    expect(
      declarations.map(({ normalizedSelector, isTrusted, sourceOrder }) => ({
        normalizedSelector,
        isTrusted,
        sourceOrder,
      })),
    ).toStrictEqual([
      {
        normalizedSelector: ':root',
        isTrusted: true,
        sourceOrder: 0,
      },
      {
        normalizedSelector: 'html',
        isTrusted: true,
        sourceOrder: 1,
      },
      {
        normalizedSelector: '[data-theme="brand,primary"]',
        isTrusted: false,
        sourceOrder: 2,
      },
    ])
    expect(
      declarations.map(({ selectorContext }) => selectorContext),
    ).toStrictEqual([
      [':root', 'html', '[data-theme="brand,primary"]'],
      [':root', 'html', '[data-theme="brand,primary"]'],
      [':root', 'html', '[data-theme="brand,primary"]'],
    ])
  })

  it('ignores commented declarations and preserves semicolons in values', () => {
    const declarations = collectCssVarDeclarations(
      String.raw`
        :root {
          /* --brand: red; */
          --icon: url("data:image/svg+xml;utf8,<svg></svg>");
          --label: "semi;colon";
        }
      `,
      {
        trustedSelectors: [':root'],
      },
    )

    expect(declarations).toHaveLength(2)
    expect(
      declarations.map(({ name, value }) => ({
        name,
        value,
      })),
    ).toStrictEqual([
      {
        name: '--icon',
        value: 'url("data:image/svg+xml;utf8,<svg></svg>")',
      },
      {
        name: '--label',
        value: '"semi;colon"',
      },
    ])
  })

  it('records absolute declaration name and value ranges', () => {
    const text = `
      @media screen {
        .card {
          /* shifted */ --brand  :  rgb(1, 2, 3)  ;
        }
      }
    `
    const [declaration] = collectCssVarDeclarations(text, {
      filePath: '/workspace/app.css',
      trustedSelectors: [],
    })

    expect(declaration).toMatchObject({
      nameRange: {
        start: text.indexOf('--brand'),
        end: text.indexOf('--brand') + '--brand'.length,
      },
      valueRange: {
        start: text.indexOf('rgb(1, 2, 3)'),
        end: text.indexOf('rgb(1, 2, 3)') + 'rgb(1, 2, 3)'.length,
      },
      normalizedSelector: '.card',
      atRuleContext: ['@media screen'],
    })
  })

  it('records terminal important priority outside the declaration value', () => {
    const text = ':root { --brand: red ! /* priority */ important; }'
    const [declaration] = collectCssVarDeclarations(text, {
      trustedSelectors: [':root'],
    })

    expect(declaration).toMatchObject({
      isImportant: true,
      value: 'red',
      valueRange: {
        start: text.indexOf('red'),
        end: text.indexOf('red') + 'red'.length,
      },
    })
  })

  it('records CSS variable usage ranges and enclosing source context', () => {
    const text = `
      @media screen {
        .card:hover {
          color: var(  --brand , #fff);
        }
      }
    `

    expect(findCssVarUsages(text)).toStrictEqual([
      {
        name: '--brand',
        fallback: '#fff',
        nameRange: {
          start: text.indexOf('--brand'),
          end: text.indexOf('--brand') + '--brand'.length,
        },
        originRange: {
          start: text.indexOf('var('),
          end: text.indexOf('var(') + 'var(  --brand , #fff)'.length,
        },
        selector: '.card:hover',
        normalizedSelector: '.card:hover',
        selectorContext: ['.card:hover'],
        atRuleContext: ['@media screen'],
      },
    ])
  })

  it('collects nested usages while ignoring comments and strings', () => {
    const text = `
      .card {
        /* color: var(--commented); */
        content: "var(--string)";
        color: var(--brand, var(--fallback));
      }
    `

    expect(
      findCssVarUsages(text).map(usage => ({
        name: usage.name,
        origin: text.slice(usage.originRange.start, usage.originRange.end),
      })),
    ).toStrictEqual([
      {
        name: '--brand',
        origin: 'var(--brand, var(--fallback))',
      },
      {
        name: '--fallback',
        origin: 'var(--fallback)',
      },
    ])
  })

  it('collects many contextual usages with one structural source scan', () => {
    let sliceCalls = 0

    class InstrumentedCssText extends String {
      public override slice(start?: number, end?: number): string {
        sliceCalls++

        return super.slice(start, end)
      }
    }

    const source = Array.from(
      { length: 40 },
      (_, index) => `.rule-${index} { color: var(--color-${index}); }`,
    ).join('\n')

    expect(
      findCssVarUsages(fromAny(new InstrumentedCssText(source))),
    ).toHaveLength(40)
    expect(sliceCalls).toBeLessThan(200)
  })

  it.each(['var', 'VAR', 'VaR'])(
    'matches %s() without changing custom property names',
    async functionName => {
      const text = `
        :root { --Brand: #f00; --brand: #00f; }
        .card {
          color: ${functionName}(--Brand);
          background: ${functionName}(--brand);
          border-color: ${functionName}(--BRAND);
        }
      `
      const matches = await findCssVars(text)

      expect(
        matches.map(({ start, end, color }) => [text.slice(start, end), color]),
      ).toStrictEqual([
        [`${functionName}(--Brand)`, 'rgb(255, 0, 0)'],
        [`${functionName}(--brand)`, 'rgb(0, 0, 255)'],
      ])
    },
  )

  it('resolves mixed-case var() calls in aliases and nested fallbacks', async () => {
    const text = `
      :root { --Brand: #f00; --alias: VAR(--Brand); }
      .card { color: var(--missing, VaR(--alias)); }
    `
    const usage = 'var(--missing, VaR(--alias))'
    const start = text.indexOf(usage)

    await expect(findCssVars(text)).resolves.toContainEqual({
      start,
      end: start + usage.length,
      color: 'rgb(255, 0, 0)',
    })
  })

  it('finds CSS variable usages with hex values', async () => {
    const text = `
      --my-color: #ff0000;
      .cls { color: var(--my-color); }
    `
    const result = await findCssVars(text)

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
  })

  it('finds CSS variable usages with rgb() values', async () => {
    const text = `
      --my-color: rgb(0, 0, 255);
      .cls { color: var(--my-color); }
    `
    const result = await findCssVars(text)

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(0, 0, 255)')
  })

  it('finds variable usages when the definition is inline in a rule block', async () => {
    const text =
      ':root { --named-red: #ff0000; } .cls { color: var(--named-red); }'
    const result = await findCssVars(text)

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
    expect(text.slice(result[0].start, result[0].end)).toBe('var(--named-red)')
  })

  it('resolves current-file variables using declaration document order', async () => {
    const text = `
      .a { --brand: #ff0000; }
      .a { --brand: #0000ff; }
      .a { color: var(--brand); }
    `

    const result = await findCssVars(text)

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(0, 0, 255)')
  })

  it('prefers important variable declarations over later normal declarations', async () => {
    const text = `
      .a { --brand: #ff0000 !important; }
      .a { --brand: #0000ff; }
      .a { color: var(--brand); }
    `

    const result = await findCssVars(text)

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
  })

  it('resolves variables declared and used in one selector-list rule', async () => {
    const text = '.a, .b { --brand: red; color: var(--brand); }'

    await expect(findCssVars(text)).resolves.toStrictEqual([
      {
        start: text.indexOf('var(--brand)'),
        end: text.indexOf('var(--brand)') + 'var(--brand)'.length,
        color: 'rgb(255, 0, 0)',
      },
    ])
  })

  it('skips current-file variables declared in different selector contexts', async () => {
    const text = `
      .light { --brand: #ffffff; }
      .dark { --brand: #000000; }
      .card { color: var(--brand); }
    `

    await expect(findCssVars(text)).resolves.toStrictEqual([])
  })

  it('skips variables split between unconditional and conditional contexts', async () => {
    const text = `
      :root { --brand: #ffffff; }
      @media (prefers-color-scheme: dark) {
        :root { --brand: #000000; }
      }
      .card { color: var(--brand); }
    `

    await expect(findCssVars(text)).resolves.toStrictEqual([])
  })

  it('retains usage context while resolving a nested fallback alias', async () => {
    const text = `
      .other { --fallback: blue; }
      .card {
        --fallback: red;
        color: var(--missing, var(--fallback));
      }
    `

    await expect(findCssVars(text)).resolves.toStrictEqual([
      {
        start: text.indexOf('var(--missing'),
        end:
          text.indexOf('var(--missing') +
          'var(--missing, var(--fallback))'.length,
        color: 'rgb(255, 0, 0)',
      },
    ])
  })

  it('finds CSS variable usages with named-color values', async () => {
    const text = `
      :root { --named-red: red; }
      .cls { color: var(--named-red); }
    `
    const result = await findCssVars(text)

    expect(result).toHaveLength(1)
    expect(result[0].color).toBe('rgb(255, 0, 0)')
    expect(text.slice(result[0].start, result[0].end)).toBe('var(--named-red)')
  })

  it('resolves nested CSS variable references', async () => {
    const text = `
      :root {
        --base-red: #ff0000;
        --named-red: var(--base-red);
      }
      .cls { color: var(--named-red); }
    `
    const result = await findCssVars(text)

    expect(
      result.some(
        match => text.slice(match.start, match.end) === 'var(--named-red)',
      ),
    ).toBe(true)
    expect(result.some(match => match.color === 'rgb(255, 0, 0)')).toBe(true)
  })

  it('highlights exact CSS variable aliases inside custom property declarations', async () => {
    const text = `
      .partial-name-safe {
        --red: #ff0000;
        --red2: var(--red);
        --red-long: var(--red2);
        color: var(--red2);
        border-color: var(--red-long);
      }
    `

    const result = await findCssVars(text)
    const usages = result.map(match => text.slice(match.start, match.end))

    expect(usages).toStrictEqual([
      'var(--red)',
      'var(--red2)',
      'var(--red2)',
      'var(--red-long)',
    ])
    expect(result.every(match => match.color === 'rgb(255, 0, 0)')).toBe(true)
  })

  it('resolves complete static expressions in custom property values', async () => {
    const text = `
      :root {
        --base-red: #ff0000;
        --mixed-red: color-mix(in srgb, var(--base-red), white);
      }
      .cls { color: var(--mixed-red); }
    `
    const result = await findCssVars(text)

    expect(
      result.map(match => [text.slice(match.start, match.end), match.color]),
    ).toStrictEqual([
      ['color-mix(in srgb, var(--base-red), white)', 'rgb(255, 128, 128)'],
      ['var(--mixed-red)', 'rgb(255, 128, 128)'],
    ])
  })

  it('resolves relative origins, scalar variables, fallbacks, and aliases', async () => {
    const text =
      ':root { --brand: #ff000080; --factor: .5; --alias: var(--brand); --derived: rgb(from var(--alias) calc(r * var(--factor)) g b); } .x { color: var(--derived); background: alpha(from var(--absent, blue) / .25); }'
    const result = await findCssVars(text)
    const relativeStart = text.indexOf('rgb(from')
    const aliasStart = text.indexOf('var(--derived)')
    const alphaStart = text.indexOf('alpha(from')

    expect(result).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({
          color: 'rgba(128, 0, 0, 0.502)',
          start: relativeStart,
        }),
        expect.objectContaining({
          color: 'rgba(128, 0, 0, 0.502)',
          start: aliasStart,
        }),
        expect.objectContaining({
          color: 'rgba(0, 0, 255, 0.25)',
          start: alphaStart,
        }),
      ]),
    )
  })

  it('keeps wide-gamut origin values until relative channel evaluation', async () => {
    const text =
      ':root { --brand: color(display-p3 1.2 0 0); } .x { color: color(from var(--brand) display-p3 calc(r / 2) g b); }'
    const result = await findCssVars(text)

    expect(
      result.find(match => match.start === text.indexOf('color(from'))?.color,
    ).toBe('rgb(168, 0, 0)')
  })

  it.each([
    [
      '--phase: pi / 2; --opacity: .25;',
      'rgb(calc(sin(var(--phase)) * 128) pow(2, 6) 0 / sqrt(var(--opacity)))',
      'rgba(128, 64, 0, 0.5)',
    ],
    [
      '--origin: #ff0000; --factor: .5;',
      'rgb(from var(--origin) pow(r * var(--factor), 1) g b)',
      'rgb(128, 0, 0)',
    ],
    [
      '--legs: 30%, 40%;',
      'color-mix(in srgb, red hypot(var(--legs)), blue)',
      'rgb(128, 0, 128)',
    ],
    [
      '--unused: 1;',
      'hsl(atan2(var(--missing, 1), -1) 100% 50%)',
      'rgb(0, 255, 64)',
    ],
    [
      '--channel: calc(64 + 64); --opacity: 50%;',
      'rgb(var(--channel) max(16, 32) clamp(0, 64, 255) / var(--opacity))',
      'rgba(128, 32, 64, 0.5)',
    ],
    [
      '--arguments: 25%, 50%; --bounds: none, .5, 1;',
      'rgb(max(var(--arguments)) 0 0 / clamp(var(--bounds)))',
      'rgba(128, 0, 0, 0.5)',
    ],
    [
      '--hue: .5turn; --saturation: 100%;',
      'hsl(min(var(--hue), 200grad) var(--saturation) calc(25% + 25%))',
      'rgb(0, 255, 255)',
    ],
    [
      '--factor: .5;',
      'color(srgb calc(1 * var(--factor)) 0 0)',
      'rgb(128, 0, 0)',
    ],
    [
      '--channel: 128;',
      'color-mix(in srgb, rgb(min(var(--channel), 255) 0 0), white)',
      'rgb(192, 128, 128)',
    ],
    [
      '--channel: 64;',
      'rgb(from rgb(calc(var(--channel) * 2) 0 0) calc(r / 2) g b)',
      'rgb(64, 0, 0)',
    ],
    [
      '--channel: 256;',
      'color-mix(in srgb, rgb(calc(var(--channel) * 2) 0 0), black)',
      'rgb(128, 0, 0)',
    ],
    [
      '--channel: 256;',
      'rgb(from rgb(calc(var(--channel) * 2) 0 0) calc(r / 2) g b)',
      'rgb(128, 0, 0)',
    ],
    [
      '--unused: 1;',
      'rgb(min(var(--missing, 128), 255) 0 0)',
      'rgb(128, 0, 0)',
    ],
    [
      '--weight: 50%;',
      'color-mix(in srgb, red calc(var(--weight)), blue)',
      'rgb(128, 0, 128)',
    ],
    [
      '--channel: 127.5; --step: 10%;',
      'rgb(round(var(--channel)) mod(-10, 5) rem(21, 5) / round(49%, var(--step)))',
      'rgba(128, 0, 1, 0.5)',
    ],
    [
      '--channel: -128; --direction: -2; --opacity: -.5;',
      'rgb(abs(var(--channel)) calc(sign(var(--direction)) * -64) 0 / abs(var(--opacity)))',
      'rgba(128, 64, 0, 0.5)',
    ],
    [
      '--origin: #ff0000; --offset: 127;',
      'rgb(from var(--origin) abs(r - var(--offset)) calc(sign(-1%) * -64) b)',
      'rgb(128, 64, 0)',
    ],
    [
      '--weight: -25%;',
      'color-mix(in srgb, red abs(var(--weight)), blue)',
      'rgb(64, 0, 191)',
    ],
    [
      '--origin: red; --opacity: -.25;',
      'alpha(from var(--origin) / abs(var(--opacity)))',
      'rgba(255, 0, 0, 0.25)',
    ],
  ])(
    'resolves absolute math variables with the complete original range: %s',
    async (declarations, expression, color) => {
      const prefix = `:root { ${declarations} } /* 🎨 */ .x { color: `
      const text = `${prefix}${expression}; }`
      const result = await findCssVars(text)

      expect(
        result.filter(match => match.start === prefix.length),
      ).toStrictEqual([
        {
          start: prefix.length,
          end: prefix.length + expression.length,
          color,
        },
      ])
    },
  )

  it('resolves aliases of absolute math colors without shortening ranges', async () => {
    const expression = 'rgb(calc(var(--channel) * 2) 0 0 / min(1, .5))'
    const text = `:root { --channel: 64; --derived: ${expression}; } .x { color: var(--derived); }`
    const start = text.indexOf(expression)
    const aliasStart = text.indexOf('var(--derived)')

    await expect(findCssVars(text)).resolves.toStrictEqual([
      {
        start,
        end: start + expression.length,
        color: 'rgba(128, 0, 0, 0.5)',
      },
      {
        start: aliasStart,
        end: aliasStart + 'var(--derived)'.length,
        color: 'rgba(128, 0, 0, 0.5)',
      },
    ])
  })

  it.each([
    ':root { --phase: 25%; } .x { color: rgb(sin(var(--phase)) 0 0); }',
    ':root { --base: 0; } .x { color: rgb(log(2, var(--base)) 0 0); }',
    ':root { --channel: 1e308; } .x { color: rgb(pow(var(--channel), 2) 0 0); }',
    '.a { --cap: 20; } .b { --cap: 100; } .x { color: rgb(min(var(--cap, 128), 255) 0 0); }',
    ':root { --cap: var(--cap, 128); } .x { color: rgb(min(var(--cap), 255) 0 0); }',
    ':root { --cap: currentColor; } .x { color: rgb(min(var(--cap), 255) 0 0); }',
    ':root { --cap: 50%; } .x { color: rgb(min(var(--cap), 128) 0 0); }',
    ':root { --cap: 1px; } .x { color: rgb(calc(var(--cap) * 2) 0 0); }',
    ':root { --weight: 50; } .x { color: color-mix(in srgb, red calc(var(--weight)), blue); }',
    ':root { --weight: 50%; } .x { color: color-mix(in srgb, red sign(var(--weight)), blue); }',
    ':root { --channel: 1deg; } .x { color: rgb(abs(var(--channel)) 0 0); }',
    ':root { --channel: 1e999; } .x { color: rgb(sign(var(--channel)) 0 0); }',
    '.x { color: rgb(abs(var(--missing)) 0 0); }',
  ])('rejects unresolved or unsupported absolute math: %s', async text => {
    await expect(findCssVars(text)).resolves.toStrictEqual([])
  })

  it.each([
    [
      '--origin: red; --channel: min(r, 128);',
      'rgb(from var(--origin) var(--channel) g b)',
      'rgb(128, 0, 0)',
    ],
    [
      '--arguments: r / 2, 100; --bounds: 0, alpha / 2, 1;',
      'rgb(from red max(var(--arguments)) g b / clamp(var(--bounds)))',
      'rgba(128, 0, 0, 0.5)',
    ],
    [
      '--origin: rgb(from red min(r, 128) g b); --upper: none;',
      'rgb(from var(--origin) clamp(0, r * 2, var(--upper)) g b)',
      'rgb(255, 0, 0)',
    ],
    [
      '--percentage: 50%; --angle: .5turn;',
      'hsl(from red min(var(--angle), 200grad) max(var(--percentage), 100%) l)',
      'rgb(0, 255, 255)',
    ],
    [
      '--factor: .5;',
      'rgb(from var(--absent, red) min(r, calc(r * var(--factor))) g b)',
      'rgb(128, 0, 0)',
    ],
  ])(
    'substitutes comparison functions and arguments while retaining source ranges: %s',
    async (declarations, expression, color) => {
      const text = `:root { ${declarations} } .x { color: ${expression}; }`
      const start = text.indexOf(expression)
      const result = await findCssVars(text)

      expect(result.filter(match => match.start === start)).toStrictEqual([
        { start, end: start + expression.length, color },
      ])
    },
  )

  it('resolves aliases of relative comparisons with the complete outer range', async () => {
    const expression =
      'rgb(from var(--origin) clamp(0, min(r, 128), 255) g b / max(alpha, .5))'
    const text = `:root { --origin: red; --derived: ${expression}; } .x { color: var(--derived); }`
    const start = text.indexOf(expression)
    const aliasStart = text.indexOf('var(--derived)')

    await expect(findCssVars(text)).resolves.toStrictEqual([
      {
        start,
        end: start + expression.length,
        color: 'rgb(128, 0, 0)',
      },
      {
        start: aliasStart,
        end: aliasStart + 'var(--derived)'.length,
        color: 'rgb(128, 0, 0)',
      },
    ])
  })

  it.each([
    '.a { --cap: 20; } .b { --cap: 100; } .x { color: rgb(from red min(r, var(--cap, 128)) g b); }',
    ':root { --cap: var(--other); --other: var(--cap, 128); } .x { color: rgb(from red min(r, var(--cap)) g b); }',
    ':root { --cap: var(--cap, 128); } .x { color: rgb(from red clamp(0, r, var(--cap, 255)) g b); }',
    ':root { --cap: 50%; } .x { color: rgb(from red min(r, var(--cap)) g b); }',
    ':root { --bounds: 0, r; } .x { color: rgb(from red clamp(var(--bounds)) g b); }',
  ])(
    'rejects ambiguous, cyclic, or invalid comparison variables: %s',
    async text => {
      await expect(findCssVars(text)).resolves.toStrictEqual([])
    },
  )

  it('recovers after variable expansion exceeds comparison token limits', async () => {
    const expression = 'rgb(from red min(r, var(--arguments)) g b)'
    const valid = 'rgb(from red min(r, var(--cap)) g b)'
    const text = `:root { --arguments: 0${', 0'.repeat(130)}; --cap: 128; } .x { color: ${expression}; background: ${valid}; }`
    const start = text.indexOf(valid)

    await expect(findCssVars(text)).resolves.toStrictEqual([
      {
        start,
        end: start + valid.length,
        color: 'rgb(128, 0, 0)',
      },
    ])
  })

  it.each([
    '.a { --brand: red; } .b { --brand: blue; } .x { color: rgb(from var(--brand, lime) r g b); }',
    ':root { --brand: var(--brand); } .x { color: rgb(from var(--brand) r g b); }',
    ':root { --brand: currentColor; } .x { color: rgb(from var(--brand) r g b); }',
  ])('skips non-deterministic relative expressions: %s', async text => {
    const result = await findCssVars(text)

    expect(result.some(match => match.start === text.indexOf('rgb(from'))).toBe(
      false,
    )
  })

  it('uses the expression selector when choosing variable origins', async () => {
    const text =
      '.a { --brand: red; color: rgb(from var(--brand) r g b); } .b { --brand: blue; color: rgb(from var(--brand) r g b); }'
    const result = await findCssVars(text)

    expect(
      result
        .filter(match =>
          text.slice(match.start, match.end).startsWith('rgb(from'),
        )
        .map(match => match.color),
    ).toStrictEqual(['rgb(255, 0, 0)', 'rgb(0, 0, 255)'])
  })

  it('bounds branching variable expansion and long alias chains', async () => {
    const declarations = Array.from(
      { length: 30 },
      (_, index) => `--v${index}: var(--v${index + 1}) var(--v${index + 1});`,
    ).join(' ')
    const text = `:root { ${declarations} --v30: red; } .x { color: rgb(from var(--v0) r g b); }`
    const result = await findCssVars(text)

    expect(result.some(match => match.start === text.indexOf('rgb(from'))).toBe(
      false,
    )
  })

  it('uses configured external origins only when cross-file access is enabled and trusted', async () => {
    const source = ':root { --brand: #ff0000; }'
    const declarations = collectCssVarDeclarations(source, {
      filePath: '/workspace/theme.css',
      trustedSelectors: [':root'],
    })

    loadCssVarSourceDeclarationsMock.mockResolvedValue(declarations)
    const text = '.x { color: rgb(from var(--brand) r g b / .5); }'
    const context = {
      languageId: 'css',
      filePath: '/workspace/app.css',
      resolveCssVariablesAcrossFiles: true,
      workspaceIsTrusted: true,
      cssVariablePaths: ['theme.css'],
    }

    await expect(findCssVars(text, context)).resolves.toContainEqual(
      expect.objectContaining({
        start: text.indexOf('rgb(from'),
        color: 'rgba(255, 0, 0, 0.5)',
      }),
    )
    await expect(
      findCssVars(text, { ...context, workspaceIsTrusted: false }),
    ).resolves.toStrictEqual([])
    await expect(
      findCssVars(text, {
        ...context,
        resolveCssVariablesAcrossFiles: false,
      }),
    ).resolves.toStrictEqual([])
    expect(loadCssVarSourceDeclarationsMock).toHaveBeenCalledTimes(1)
  })

  it('skips direct color tokens inside composite declaration values', async () => {
    const text = `
      :root {
        --border-token: 1px solid red;
      }
      .cls { border-color: var(--border-token); }
    `
    const result = await findCssVars(text)

    expect(result).toStrictEqual([])
  })

  it('skips shorthand values with extra tokens', async () => {
    const text = `
      :root {
        --brand-rgb: 255 0 0 1px;
      }
      .cls { color: var(--brand-rgb); }
    `
    const result = await findCssVars(text)

    expect(result).toStrictEqual([])
  })

  it('skips shorthand alpha values with extra tokens', async () => {
    const text = `
      :root {
        --brand-rgb: 255 0 0 / 50% extra;
      }
      .cls { color: var(--brand-rgb); }
    `
    const result = await findCssVars(text)

    expect(result).toStrictEqual([])
  })

  it('skips shorthand inline alpha values with extra slash segments', async () => {
    const text = `
      :root {
        --brand-rgb: 255 0 0/50%/extra;
      }
      .cls { color: var(--brand-rgb); }
    `
    const result = await findCssVars(text)

    expect(result).toStrictEqual([])
  })

  it('resolves CSS shorthand triplet custom properties inside rule blocks', async () => {
    const text = `
      .css-var-shorthand {
        --brand-rgb: 255 0 0;
        --brand-hsl: 0 100% 50%;
        color: var(--brand-rgb);
        background: var(--brand-hsl);
      }
    `
    const result = await findCssVars(text)

    expect(
      result.some(
        match => text.slice(match.start, match.end) === 'var(--brand-rgb)',
      ),
    ).toBe(true)
    expect(
      result.some(
        match => text.slice(match.start, match.end) === 'var(--brand-hsl)',
      ),
    ).toBe(true)
    expect(result.some(match => match.color === 'rgb(255, 0, 0)')).toBe(true)
  })

  it('returns empty when no variables are defined', async () => {
    const result = await findCssVars('color: #ff0000;')

    expect(result).toStrictEqual([])
  })

  it('skips external sources without calls and accepts whitespace before a var parenthesis', async () => {
    const context = {
      languageId: 'css',
      filePath: '/workspace/src/app.css',
      resolveCssVariablesAcrossFiles: true,
      cssVariablePaths: ['/workspace/tokens.css'],
    }
    const declarations = ':root { --brand: HWB(0 0% 0%); }'

    await expect(findCssVars(declarations, context)).resolves.toStrictEqual([])
    expect(loadCssVarSourceDeclarationsMock).not.toHaveBeenCalled()

    const usage = 'var \n (--brand)'
    const text = `${declarations} .a { color: ${usage}; }`

    await expect(findCssVars(text, context)).resolves.toStrictEqual([
      {
        start: text.indexOf(usage),
        end: text.indexOf(usage) + usage.length,
        color: 'rgb(255, 0, 0)',
      },
    ])
    expect(loadCssVarSourceDeclarationsMock).toHaveBeenCalledTimes(1)
  })

  it('does not read external paths when cross-file resolution is disabled by default', async () => {
    const text = '.cls { color: var(--brand); }'

    const result = await findCssVars(text, {
      languageId: 'css',
      filePath: '/workspace/src/app.css',
      cssVariablePaths: ['/workspace/tokens.css'],
    })

    expect(result).toStrictEqual([])
    expect(loadCssVarSourceDeclarationsMock).not.toHaveBeenCalled()
  })

  it('does not read external paths when cross-file resolution is false', async () => {
    const text = '.cls { color: var(--brand); }'

    const result = await findCssVars(text, {
      languageId: 'css',
      filePath: '/workspace/src/app.css',
      resolveCssVariablesAcrossFiles: false,
      cssVariablePaths: ['/workspace/tokens.css'],
    })

    expect(result).toStrictEqual([])
    expect(loadCssVarSourceDeclarationsMock).not.toHaveBeenCalled()
  })

  it('does not read external paths when the workspace is untrusted', async () => {
    const text = '.cls { color: var(--brand); }'

    const result = await findCssVars(text, {
      languageId: 'css',
      filePath: '/workspace/src/app.css',
      workspaceIsTrusted: false,
      resolveCssVariablesAcrossFiles: true,
      cssVariablePaths: ['/workspace/tokens.css'],
    })

    expect(result).toStrictEqual([])
    expect(loadCssVarSourceDeclarationsMock).not.toHaveBeenCalled()
  })

  it('resolves CSS variables from configured external declarations when enabled', async () => {
    const text = '.cls { color: var(--brand); }'

    loadCssVarSourceDeclarationsMock.mockResolvedValue(
      collectCssVarDeclarations(':root { --brand: #0ea5e9; }', {
        filePath: '/workspace/tokens.css',
        trustedSelectors: [':root'],
      }),
    )

    const result = await findCssVars(text, {
      languageId: 'css',
      filePath: '/workspace/src/app.css',
      resolveCssVariablesAcrossFiles: true,
      cssVariablePaths: ['/workspace/tokens.css'],
      cssVariableTrustedSelectors: [':root'],
    })

    expect(loadCssVarSourceDeclarationsMock).toHaveBeenCalledWith({
      filePath: '/workspace/src/app.css',
      paths: ['/workspace/tokens.css'],
      trustedSelectors: [':root'],
    })
    expect(result).toStrictEqual([
      {
        start: text.indexOf('var(--brand)'),
        end: text.indexOf('var(--brand)') + 'var(--brand)'.length,
        color: 'rgb(14, 165, 233)',
      },
    ])
  })

  it('uses default trusted selectors when loading external declarations', async () => {
    const text = '.cls { color: var(--brand); }'

    await findCssVars(text, {
      languageId: 'css',
      filePath: '/workspace/src/app.css',
      resolveCssVariablesAcrossFiles: true,
      cssVariablePaths: ['/workspace/tokens.css'],
    })

    expect(loadCssVarSourceDeclarationsMock).toHaveBeenCalledWith({
      filePath: '/workspace/src/app.css',
      paths: ['/workspace/tokens.css'],
      trustedSelectors: [':root', 'html', 'body', ':host'],
    })
  })

  it('matches the expected playground CSS variable usages without false definition hits', async () => {
    const result = await findCssVars(FIXTURE_VARS_CSS)
    const usages = result.map(match =>
      FIXTURE_VARS_CSS.slice(match.start, match.end),
    )

    const expectedUsages = [
      'var(--hex-6)',
      'var(--rgb-comma)',
      'var(--hsl-comma)',
      'var(--named-red)',
      'var(--hex-8)',
      'var(--hwb)',
      'var(--oklch)',
      'var(--hex-4)',
      'var(--srgb-accent)',
      'var(--srgb-linear-accent)',
      'var(--display-p3-accent)',
      'var(--a98-accent)',
      'var(--rec2020-accent)',
      'var(--prophoto-accent)',
      'var(--xyz-accent)',
      'var(--xyz-d50-accent)',
      'var(--xyz-d65-accent)',
      'var(--token-rgb)',
      'var(--token-hsl)',
      'var(--token-lch)',
      'var(--token-oklch)',
      'var(--token-lab)',
      'var(--token-oklab)',
    ]

    const actualUniqueUsages = [...new Set(usages)]
    const missingUsages = expectedUsages.filter(
      usage => !actualUniqueUsages.includes(usage),
    )
    const falseDefinitionHits = usages.filter(usage => usage.startsWith('--'))

    expect(expectedUsages).toHaveLength(23)
    expect(actualUniqueUsages).toStrictEqual(
      expect.arrayContaining(expectedUsages),
    )
    expect(missingUsages).toStrictEqual([])
    expect(falseDefinitionHits).toStrictEqual([])
  })

  it('resolves external trusted declarations when cross-file data is provided', async () => {
    const text = '.cls { color: var(--brand); }'
    const externalDeclarations = collectCssVarDeclarations(
      ':root { --brand: #0ea5e9; }',
      {
        filePath: '/workspace/tokens.css',
        trustedSelectors: [':root'],
      },
    )

    const result = await resolveCssVarMatches(text, {
      currentDeclarations: [],
      externalDeclarations,
    })

    expect(result).toStrictEqual([
      {
        start: text.indexOf('var(--brand)'),
        end: text.indexOf('var(--brand)') + 'var(--brand)'.length,
        color: 'rgb(14, 165, 233)',
      },
    ])
  })

  it('uses latest external declaration for the same trusted selector', async () => {
    const text = '.cls { color: var(--brand); }'
    const externalDeclarations = collectCssVarDeclarations(
      `
        :root { --brand: #0ea5e9; }
        :root { --brand: #ff0000; }
      `,
      {
        filePath: '/workspace/tokens.css',
        trustedSelectors: [':root'],
      },
    )

    const result = await resolveCssVarMatches(text, {
      currentDeclarations: [],
      externalDeclarations,
    })

    expect(result).toStrictEqual([
      {
        start: text.indexOf('var(--brand)'),
        end: text.indexOf('var(--brand)') + 'var(--brand)'.length,
        color: 'rgb(255, 0, 0)',
      },
    ])
  })

  it('treats external trusted declarations from different selectors as ambiguous', async () => {
    const text = '.cls { color: var(--brand); }'
    const externalDeclarations = collectCssVarDeclarations(
      `
        :root { --brand: #0ea5e9; }
        body { --brand: #ff0000; }
      `,
      {
        filePath: '/workspace/tokens.css',
        trustedSelectors: [':root', 'body'],
      },
    )

    const result = await resolveCssVarMatches(text, {
      currentDeclarations: [],
      externalDeclarations,
    })

    expect(result).toStrictEqual([])
  })

  it('uses fallback when external variable missing', async () => {
    const text = '.cls { color: var(--missing, #ff0000); }'

    const result = await resolveCssVarMatches(text, {
      currentDeclarations: [],
      externalDeclarations: [],
    })

    expect(result).toStrictEqual([
      {
        start: text.indexOf('var(--missing, #ff0000)'),
        end:
          text.indexOf('var(--missing, #ff0000)') +
          'var(--missing, #ff0000)'.length,
        color: 'rgb(255, 0, 0)',
      },
    ])
  })

  it('skips fallback when external variable declarations are ambiguous', async () => {
    const text = '.cls { color: var(--brand, #ffffff); }'
    const externalDeclarations = collectCssVarDeclarations(
      `
        :root { --brand: #0ea5e9; }
        [data-theme=dark] { --brand: #000; }
      `,
      {
        filePath: '/workspace/tokens.css',
        trustedSelectors: [':root'],
      },
    )

    const result = await resolveCssVarMatches(text, {
      currentDeclarations: [],
      externalDeclarations,
    })

    expect(result).toStrictEqual([])
  })

  it('skips cyclic CSS variable references', async () => {
    const text = `
      :root {
        --brand: var(--accent);
        --accent: var(--brand);
      }
      .cls { color: var(--brand); }
    `
    const currentDeclarations = collectCssVarDeclarations(text, {
      trustedSelectors: [':root'],
    })

    const result = await resolveCssVarMatches(text, {
      currentDeclarations,
      externalDeclarations: [],
    })

    expect(result).toStrictEqual([])
  })

  it('uses only caller fallback for cyclic CSS variable references', async () => {
    const text = `
      :root {
        --a: var(--b, red);
        --b: var(--a, blue);
      }
      .x { color: var(--a, green); }
    `
    const currentDeclarations = collectCssVarDeclarations(text, {
      trustedSelectors: [':root'],
    })

    const result = await resolveCssVarMatches(text, {
      currentDeclarations,
      externalDeclarations: [],
    })

    expect(result).toStrictEqual([
      {
        start: text.indexOf('var(--a, green)'),
        end: text.indexOf('var(--a, green)') + 'var(--a, green)'.length,
        color: 'rgb(0, 128, 0)',
      },
    ])
  })

  it('propagates ambiguity through aliases without using alias fallback', async () => {
    const text = `
      :root { --alias: var(--brand, #ffffff); }
      .x { color: var(--alias); }
    `
    const currentDeclarations = collectCssVarDeclarations(text, {
      trustedSelectors: [':root'],
    })
    const externalDeclarations = collectCssVarDeclarations(
      `
        :root { --brand: #0ea5e9; }
        [data-theme=dark] { --brand: #ff0000; }
      `,
      {
        filePath: '/workspace/tokens.css',
        trustedSelectors: [':root'],
      },
    )

    const result = await resolveCssVarMatches(text, {
      currentDeclarations,
      externalDeclarations,
    })

    expect(result).toStrictEqual([])
  })

  it('does not scrape fallback colors from cyclic nested variables', async () => {
    const text = `
      :root {
        --alias: color-mix(in srgb, var(--cycle, #ffffff), black);
        --cycle: var(--alias);
      }
      .x { color: var(--alias); }
    `
    const currentDeclarations = collectCssVarDeclarations(text, {
      trustedSelectors: [':root'],
    })

    const result = await resolveCssVarMatches(text, {
      currentDeclarations,
      externalDeclarations: [],
    })

    expect(result).toStrictEqual([])
  })

  it('treats external untrusted same-name declarations as ambiguous', async () => {
    const text = '.cls { color: var(--brand); }'
    const externalDeclarations = collectCssVarDeclarations(
      `
        :root { --brand: #0ea5e9; }
        [data-theme=dark] { --brand: #ff0000; }
      `,
      {
        filePath: '/workspace/tokens.css',
        trustedSelectors: [':root'],
      },
    )

    const result = await resolveCssVarMatches(text, {
      currentDeclarations: [],
      externalDeclarations,
    })

    expect(result).toStrictEqual([])
  })
})

function selectExternalDeclarations(
  source: string,
  declarations: CssVarDeclaration[],
): readonly CssVarDeclaration[] {
  return source === 'external' ? declarations : []
}

function selectCurrentDeclarations(
  source: string,
  declarations: CssVarDeclaration[],
): readonly CssVarDeclaration[] {
  return source === 'current' ? declarations : []
}
