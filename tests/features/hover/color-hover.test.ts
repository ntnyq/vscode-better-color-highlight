import { describe, expect, it, vi } from 'vitest'
import type { ColorDetector, ColorMatch } from '../../../src/engine/detection'
import { getStrategies } from '../../../src/engine/detection/registry'
import {
  buildColorHoverMarkdown,
  getColorAtOffset,
  getColorHover,
} from '../../../src/features/hover/color-hover'
import { formatReferenceChain } from '../../../src/features/hover/reference-chain'
import type { NestedScopedConfigs } from '../../../src/meta'
import * as files from '../../../src/shared/workspace/file-system'
import { semanticColorFixtures } from '../../fixtures/semantic-colors'

const defaultConfig: NestedScopedConfigs = {
  enable: true,
  enableColorPicker: false,
  enableContrastDiagnostics: false,
  enableColorNavigation: true,
  enableHover: false,
  languages: ['*'],
  matchWords: false,
  namedColorMatchMode: 'context',
  resolveScssVariablesAcrossFiles: false,
  scssLoadPaths: [],
  resolveCssVariablesAcrossFiles: false,
  cssVariablePaths: [],
  cssVariableTrustedSelectors: [':root', 'html', 'body', ':host'],
  maxFileSize: 1_000_000,
  workspacePaletteInclude: '**/*',
  workspacePaletteExclude:
    '{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}',
  designTokenJsonMode: 'token-values',
  resolveDesignTokensAcrossFiles: false,
  tailwindColorMode: 'auto',
  tailwindStylesheetPaths: [],
  useARGB: false,
  matchAnsiEscapeCodes: false,
  ansiPalette: {},
  matchRgbWithNoFunction: false,
  rgbWithNoFunctionLanguages: ['*'],
  matchHslWithNoFunction: false,
  hslWithNoFunctionLanguages: ['*'],
  markerType: 'background',
  markRuler: true,
  debug: false,
}

/**
 * Use the registered language detectors and target the last matching usage.
 */
function referenceOptions(text: string, source: string, languageId = 'css') {
  const config = { ...defaultConfig, enableHover: true }
  const filePath = `file:///workspace/main.${languageId}`

  return {
    config,
    detectors: getStrategies(languageId, config, filePath),
    filePath,
    languageId,
    offset: text.lastIndexOf(source) + 1,
    text,
  }
}

describe('color reference chains', () => {
  it('limits numeric hex replacements to hex while keeping all copy actions', async () => {
    const hover = await getColorHover(
      referenceOptions('0XFFAABB', '0XFFAABB', 'typescript'),
    )
    const markdown = buildColorHoverMarkdown(hover!)

    expect(markdown).toContain('replaceColorAsHex')
    expect(markdown).toContain('copyColorAsRgb')
    expect(markdown).not.toMatch(/replaceColorAs(?:Rgb|Hsl|Oklch)/u)
  })

  it('follows the winning CSS declarations and reuses the scan at other offsets', async () => {
    const text = [
      ':root {',
      '  --blue-500: #3b82f6 !important;',
      '  --blue-500: red;',
      '  --primary: var(--blue-500);',
      '  --button-bg: var(--primary);',
      '}',
      '.other { --primary: green; }',
      '.button { background: var(--button-bg); }',
    ].join('\r\n')
    const input = {
      ...referenceOptions(text, 'var(--button-bg)'),
      matchCache: new Map(),
      matchCacheKey: 'main.css:1',
    }
    const first = await getColorHover(input)

    expect(first?.presentations.hex).toBe('#3b82f6')
    expect(first?.originalText).toBe('var(--button-bg)')
    const markdown = buildColorHoverMarkdown(
      first!,
      location => `${location.filePath}#L${location.line},${location.column}`,
    )

    expect(markdown).toContain('|\n\n**Reference chain**')
    expect(markdown.slice(markdown.indexOf('**Reference chain**'))).toMatch(
      /`--button-bg`.*main\.css#L5,3.*→ `--primary`.*main\.css#L4,3.*→ `--blue-500`.*main\.css#L2,3.*→ `#3b82f6`/su,
    )
    const cached = await getColorHover({
      ...input,
      detectors: [],
      offset: text.indexOf('var(--blue-500)'),
    })

    expect(cached?.references).toMatchObject([{ name: '--blue-500' }])
    expect(buildColorHoverMarkdown(cached!)).toContain('`main.css:2`')
    expect(buildColorHoverMarkdown(cached!)).not.toContain('Go to Definition')
    const command = await getColorAtOffset(
      referenceOptions(text, 'var(--button-bg)'),
    )

    expect(command?.references).toBeUndefined()
  })

  it.each(['initial', 'var(--missing)', 'var(--loop)'])(
    'marks the selected fallback without linking the discarded value %s',
    async value => {
      const input = referenceOptions(
        `:root { --safe: #abc; --loop: var(--x); --x: ${value}; }
         a { color: var(--x, var(--safe)); }`,
        'var(--x,',
      )
      const hover = await getColorHover(input)

      expect(hover?.references).toMatchObject([
        { name: '--x', fallback: true, children: [{ name: '--safe' }] },
      ])
      expect(hover?.references?.[0].location).toBeUndefined()
      const markdown = buildColorHoverMarkdown(hover!)

      expect(markdown).toContain('`--x` (fallback)')
      expect(markdown).toContain('→ `#aabbcc`')
      expect(markdown).not.toContain('`--loop`')
    },
  )

  it('keeps independent inputs of a mixed color in source order', async () => {
    const text = `:root {
      --red: red; --blue: blue;
      --mix: color-mix(in srgb, var(--red), var(--missing, var(--blue)));
    }
    .button { color: var(--mix); }`
    const hover = await getColorHover(referenceOptions(text, 'var(--mix)'))

    expect(hover?.references).toMatchObject([
      {
        name: '--mix',
        children: [
          { name: '--red' },
          { name: '--missing', fallback: true, children: [{ name: '--blue' }] },
        ],
      },
    ])
    expect(buildColorHoverMarkdown(hover!)).toContain('Result → `#800080`')
    const expression = await getColorHover(referenceOptions(text, 'color-mix'))

    expect(expression?.references).toStrictEqual(
      hover?.references?.[0].children,
    )
  })

  it('traces curly aliases and escaped pointers to a DTCG group root', async () => {
    const text = `{
      "brand/colors": {
        "$root": { "$type": "color", "$value": { "colorSpace": "srgb", "components": [0, 0, 1] } }
      },
      "semantic": { "base": { "$ref": "#/brand~1colors/$root/$value" } },
      "button": { "$value": "{semantic.base}" }
    }`
    const hover = await getColorHover(
      referenceOptions(text, '{semantic.base}', 'jsonc'),
    )

    expect(hover?.editMode).toBe('read-only')
    const markdown = buildColorHoverMarkdown(hover!)

    expect(markdown).toMatch(
      /`button`.*main\.jsonc:6.*`semantic\.base`.*main\.jsonc:5.*`brand\/colors`.*main\.jsonc:3.*→ `#0000ff`/su,
    )
    expect(markdown).not.toContain('color-highlight.replaceColor')
    const literal = await getColorHover(
      referenceOptions(text, '[0, 0, 1]', 'jsonc'),
    )

    expect(buildColorHoverMarkdown(literal!)).not.toContain('Reference chain')
  })

  it('shows the complete longest supported DTCG chain and rejects one more hop', async () => {
    const aliases = Object.fromEntries(
      Array.from({ length: 33 }, (_, index) => [
        `link${index}`,
        { $value: `{link${index + 1}}` },
      ]),
    )
    const text = JSON.stringify({
      ...aliases,
      link33: {
        $type: 'color',
        $value: { colorSpace: 'srgb', components: [1, 0, 0] },
      },
    })
    const hover = await getColorHover(referenceOptions(text, '{link2}', 'json'))
    const markdown = buildColorHoverMarkdown(hover!)

    expect(markdown.match(/`link\d+`/gu)).toHaveLength(33)
    expect(markdown).toContain('`link33`')
    await expect(
      getColorHover(referenceOptions(text, '{link1}', 'json')),
    ).resolves.toBeNull()
  })

  it('shows a raw pointer without inventing a token definition', async () => {
    const text = JSON.stringify({
      $extensions: { red: { colorSpace: 'srgb', components: [1, 0, 0] } },
      alias: { $type: 'color', $ref: '#/$extensions/red' },
    })
    const hover = await getColorHover(
      referenceOptions(text, '#/$extensions/red', 'json'),
    )

    expect(hover?.references?.[0].children).toStrictEqual([
      { name: '#/$extensions/red' },
    ])
  })

  it('bounds large input lists and preserves the result after truncation', () => {
    const inputs = Array.from({ length: 40 }, (_, index) => ({
      name: `--input-${index}`,
    }))

    expect(formatReferenceChain(inputs, '#123456')).not.toContain('…')
    const markdown = formatReferenceChain(
      [...inputs, { name: '--omitted' }],
      '#123456',
    )

    expect(markdown).toContain('`--input-39`')
    expect(markdown).not.toContain('--omitted')
    expect(markdown).toContain('…  \nResult → `#123456`')
  })

  it.each([
    [
      'css',
      '.a { --c: red } .b { --c: blue } .x { color: var(--c); }',
      'var(--c)',
    ],
    ['css', ':root { --a: var(--a); } h1 { color: var(--a); }', 'var(--a)'],
    ['yaml', "a:\n  $value: '{b}'\nb:\n  $value: '{a}'", '{a}'],
    ['json', '{"a":{"$value":"{unknown}"}}', '{unknown}'],
  ])(
    'omits unresolved references in %s: %s',
    async (languageId, text, expression) => {
      await expect(
        getColorHover(referenceOptions(text, expression, languageId)),
      ).resolves.toBeNull()
    },
  )

  it.each([
    {
      languageId: 'css',
      text: ':root { --action: var(--brand); } button { color: var(--action); }',
      expression: 'var(--action)',
      target: 'theme.css',
      content: ':root {\r\n  --brand: var(--base);\n  --base: #ff0000;\n}',
      names: ['--action', '--brand', '--base'],
    },
    {
      languageId: 'json',
      text: '{"action":{"$ref":"./theme.yaml#/brand/$value"}}',
      expression: './theme.yaml',
      target: 'theme.yaml',
      content:
        "$type: color\r\nbrand: { $value: '{base}' }\nbase: { $value: { colorSpace: srgb, components: [1, 0, 0] } }",
      names: ['action', 'brand', 'base'],
    },
  ])(
    'uses trusted cross-file snapshots in $languageId',
    async ({ languageId, text, expression, target, content, names }) => {
      const stat = vi
        .spyOn(files, 'statWorkspaceFile')
        .mockResolvedValue({ mtimeMs: 1, size: content.length })
      const read = vi
        .spyOn(files, 'readWorkspaceFile')
        .mockResolvedValue(content)
      const directory = vi
        .spyOn(files, 'workspacePathIsDirectory')
        .mockResolvedValue(false)

      try {
        const input = referenceOptions(text, expression, languageId)

        input.config.resolveCssVariablesAcrossFiles = true
        input.config.cssVariablePaths = [target]
        input.config.resolveDesignTokensAcrossFiles = true
        await expect(
          getColorHover({ ...input, workspaceIsTrusted: false }),
        ).resolves.toBeNull()
        expect(stat).not.toHaveBeenCalled()
        const hover = await getColorHover({
          ...input,
          workspaceIsTrusted: true,
        })

        expect(read).toHaveBeenCalledTimes(1)
        const filePath = `file:///workspace/${target}`
        const origin = hover?.references?.[0]

        expect(origin?.name).toBe(names[0])
        expect(origin?.children).toMatchObject([
          {
            name: names[1],
            location: { filePath, line: 2 },
            children: [{ name: names[2], location: { filePath, line: 3 } }],
          },
        ])
        expect(buildColorHoverMarkdown(hover!)).toContain(`${target}:3`)
      } finally {
        stat.mockRestore()
        read.mockRestore()
        directory.mockRestore()
      }
    },
  )

  it('keeps Markdown, line breaks, and theme icons in token names inert', async () => {
    const name = 'a`\n[click](command:color-highlight.copyColorAsHex)$(zap)'
    const text = JSON.stringify({
      brand: {
        $type: 'color',
        $value: { colorSpace: 'srgb', components: [1, 0, 0] },
      },
      [name]: { $value: '{brand}' },
    })
    const hover = await getColorHover(referenceOptions(text, '{brand}', 'json'))
    const markdown = buildColorHoverMarkdown(hover!)

    expect(markdown).toContain(String.raw`a\u0060\u000a`)
    expect(markdown).not.toContain('[click](')
    expect(markdown).not.toContain('$(zap)')
  })
})

describe('getColorHover', () => {
  it('selects the innermost cached range and excludes its end offset', async () => {
    const text = 'var(--brand, #abc)'
    const inner = { start: 13, end: 17, color: 'rgb(170, 187, 204)' }
    const outer = { start: 0, end: text.length, color: 'rgb(255, 0, 0)' }
    const options = {
      ...referenceOptions(text, '#abc'),
      matchCacheKey: 'nested',
      matchCache: new Map([['nested', [outer, inner]]]),
    }

    const atInner = await getColorHover(options)

    expect(atInner?.originalText).toBe('#abc')
    const atEnd = await getColorHover({ ...options, offset: inner.end })

    expect(atEnd?.originalText).toBe(text)
  })

  it.each(semanticColorFixtures)(
    'only offers copy actions for semantic colors in $languageId',
    async ({ text, languageId, source }) => {
      const config = { ...defaultConfig, enableHover: true }
      const filePath = `/tmp/semantic.${languageId}`
      const hover = await getColorHover({
        config,
        text,
        languageId,
        filePath,
        detectors: getStrategies(languageId, config, filePath),
        offset: text.indexOf(source) + 1,
      })

      expect(hover).toMatchObject({
        editMode: 'read-only',
        originalText: source,
      })
      const markdown = buildColorHoverMarkdown(hover!)

      expect(markdown).toContain('color-highlight.copyColorAsHex')
      expect(markdown).not.toContain('color-highlight.replaceColor')
      expect(markdown).not.toContain('color-highlight.adjustColorAlpha')
    },
  )

  it('passes Tailwind theme settings to detectors', async () => {
    const detector = vi.fn<ColorDetector>(() => [])
    const cancellationToken = { isCancellationRequested: false }

    await getColorHover({
      config: {
        ...defaultConfig,
        enableHover: true,
        tailwindColorMode: 'v4',
        tailwindStylesheetPaths: ['theme.css'],
      },
      cancellationToken,
      detectors: [detector],
      filePath: 'file:///tmp/example.html',
      languageId: 'html',
      offset: 1,
      text: '<div class="bg-brand">',
    })

    expect(detector).toHaveBeenCalledWith(
      '<div class="bg-brand">',
      expect.objectContaining({
        signal: cancellationToken,
        tailwindColorMode: 'v4',
        tailwindStylesheetPaths: ['theme.css'],
      }),
    )
  })

  it('passes ANSI palette overrides to detectors', async () => {
    const detector = vi.fn<ColorDetector>(() => [])

    await getColorHover({
      config: {
        ...defaultConfig,
        ansiPalette: { red: '#ff0000' },
        enableHover: true,
      },
      detectors: [detector],
      filePath: 'file:///tmp/example.ts',
      languageId: 'typescript',
      offset: 1,
      text: String.raw`const red = '\x1b[31m'`,
    })

    expect(detector).toHaveBeenCalledWith(
      String.raw`const red = '\x1b[31m'`,
      expect.objectContaining({
        ansiPalette: { red: '#ff0000' },
      }),
    )
  })

  it('does not share a cancelled in-flight scan with another request', async () => {
    const firstScan = Promise.withResolvers<ColorMatch[]>()
    let invocation = 0
    const detector = vi.fn<ColorDetector>(() => {
      invocation++

      return detectorResult(invocation, firstScan)
    })
    let firstCancelled = false
    const matchCache = new Map()
    const options = {
      config: { ...defaultConfig, enableHover: true },
      detectors: [detector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      matchCache,
      matchCacheKey: 'file:///tmp/example.css:1:0',
      offset: 16,
      text: '.box { color: #ff0000; }',
    }
    const firstRequest = getColorHover({
      ...options,
      cancellationToken: {
        get isCancellationRequested() {
          return firstCancelled
        },
      },
    })

    await vi.waitFor(() => expect(detector).toHaveBeenCalledTimes(1))
    firstCancelled = true

    const secondRequest = getColorHover({
      ...options,
      cancellationToken: { isCancellationRequested: false },
    })

    firstScan.resolve([{ start: 14, end: 21, color: 'rgb(255, 0, 0)' }])

    await expect(firstRequest).resolves.toBeNull()
    await expect(secondRequest).resolves.toMatchObject({
      originalColor: 'rgb(255, 0, 0)',
    })
    expect(detector).toHaveBeenCalledTimes(2)
    expect(matchCache.get(options.matchCacheKey)).toStrictEqual([
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
    ])
  })

  it('lets a cancelled detector stop before a deferred external read', async () => {
    const deferredStat = Promise.withResolvers<null>()
    let cancelled = false
    const laterRead = vi.fn<() => void>()
    const detector = vi.fn<ColorDetector>(async (_text, context) => {
      await deferredStat.promise

      readIfActive(context?.signal, laterRead)

      return []
    })
    const request = getColorHover({
      cancellationToken: {
        get isCancellationRequested() {
          return cancelled
        },
      },
      config: { ...defaultConfig, enableHover: true },
      detectors: [detector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      offset: 16,
      text: '.box { color: #ff0000; }',
    })

    await vi.waitFor(() => expect(detector).toHaveBeenCalledTimes(1))
    cancelled = true
    deferredStat.resolve(null)

    await expect(request).resolves.toBeNull()
    expect(laterRead).not.toHaveBeenCalled()
  })

  it('reuses detector matches for the same document revision', async () => {
    const detector = vi.fn<ColorDetector>(() => [
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
    ])
    const matchCache = new Map()
    const options = {
      config: { ...defaultConfig, enableHover: true },
      detectors: [detector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      matchCache,
      matchCacheKey: 'file:///tmp/example.css:1:0',
      offset: 16,
      text: '.box { color: #ff0000; }',
    }

    await getColorHover(options)
    await getColorHover(options)
    await getColorHover({
      ...options,
      matchCacheKey: 'file:///tmp/example.css:2:0',
    })

    expect(detector).toHaveBeenCalledTimes(2)
  })

  it('retries matching after a detector failure for the same revision', async () => {
    const detector = vi
      .fn<ColorDetector>()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValue([{ start: 0, end: 4, color: 'rgb(255, 0, 0)' }])
    const matchCache = new Map()
    const options = {
      config: { ...defaultConfig, enableHover: true },
      detectors: [detector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      matchCache,
      matchCacheKey: 'revision',
      offset: 2,
      text: '#f00',
    }

    await expect(getColorHover(options)).resolves.toBeNull()
    await expect(getColorHover(options)).resolves.toMatchObject({
      originalColor: 'rgb(255, 0, 0)',
    })
    expect(detector).toHaveBeenCalledTimes(2)
  })

  it('bounds concurrently completed cache entries to 32 revisions', async () => {
    const deferredScan = Promise.withResolvers<null>()
    const detector = vi.fn<ColorDetector>(async () => {
      await deferredScan.promise

      return [{ start: 14, end: 21, color: 'rgb(255, 0, 0)' }]
    })
    const matchCache = new Map()
    const requests = Array.from({ length: 33 }, (_, index) =>
      getColorHover({
        config: { ...defaultConfig, enableHover: true },
        detectors: [detector],
        filePath: 'file:///tmp/example.css',
        languageId: 'css',
        matchCache,
        matchCacheKey: `file:///tmp/example.css:${index}:0`,
        offset: 16,
        text: '.box { color: #ff0000; }',
      }),
    )

    await vi.waitFor(() => expect(detector).toHaveBeenCalledTimes(33))

    deferredScan.resolve(null)
    await Promise.all(requests)

    expect(matchCache.size).toBeLessThanOrEqual(32)
  })

  it('does not run detectors when hover is disabled', async () => {
    const detector = vi.fn<ColorDetector>(() => [
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
    ])

    const result = await getColorHover({
      config: defaultConfig,
      detectors: [detector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      offset: 15,
      text: '.box { color: #ff0000; }',
    })

    expect(result).toBeNull()
    expect(detector).not.toHaveBeenCalled()
  })

  it('does not run detectors when the hover request is cancelled', async () => {
    const detector = vi.fn<ColorDetector>(() => [
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
    ])

    const result = await getColorHover({
      cancellationToken: { isCancellationRequested: true },
      config: { ...defaultConfig, enableHover: true },
      detectors: [detector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      offset: 15,
      text: '.box { color: #ff0000; }',
    })

    expect(result).toBeNull()
    expect(detector).not.toHaveBeenCalled()
  })

  it('returns color presentations for the match under the offset', async () => {
    const detector = vi.fn<ColorDetector>(() => [
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
    ])

    const result = await getColorHover({
      config: { ...defaultConfig, enableHover: true },
      detectors: [detector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      offset: 16,
      text: '.box { color: #ff0000; }',
    })

    expect(result).toStrictEqual({
      originalColor: 'rgb(255, 0, 0)',
      originalText: '#ff0000',
      range: { end: 21, start: 14 },
      presentations: {
        alpha: '100%',
        hex: '#ff0000',
        hsl: 'hsl(0 100% 50%)',
        oklch: 'oklch(62.8% 0.258 29.2)',
        rgb: 'rgb(255, 0, 0)',
      },
      uri: 'file:///tmp/example.css',
    })
  })

  it('uses ARGB byte order in hover presentations when configured', async () => {
    const detector = vi.fn<ColorDetector>(() => [
      { start: 14, end: 23, color: 'rgba(255, 0, 0, 0.5)' },
    ])

    const result = await getColorHover({
      config: { ...defaultConfig, enableHover: true, useARGB: true },
      detectors: [detector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      offset: 16,
      text: '.box { color: #80ff0000; }',
    })

    expect(result?.presentations.hex).toBe('#80ff0000')
    const markdown = buildColorHoverMarkdown(result!)
    const preview = markdown.split('base64,')[1].split(')')[0]

    expect(atob(preview)).toContain('fill="rgb(255,0,0)" fill-opacity="0.5"')
  })

  it('uses source-specific ARGB presentations without changing global config', async () => {
    const detector = vi.fn<ColorDetector>(() => [
      {
        start: 14,
        end: 23,
        color: 'rgba(255, 0, 0, 0.502)',
        editMode: 'source',
        sourceKind: 'android-xml-hex',
      },
    ])

    const result = await getColorHover({
      config: { ...defaultConfig, enableHover: true },
      detectors: [detector],
      filePath: 'file:///app/src/main/res/values/colors.xml',
      languageId: 'xml',
      offset: 16,
      text: '<color name="brand">#80ff0000</color>',
    })

    expect(result).toMatchObject({
      editMode: 'source',
      sourceKind: 'android-xml-hex',
      presentations: { hex: '#80ff0000' },
    })
  })

  it('preserves read-only match semantics in hover results', async () => {
    const text = String.raw`\x1b[31m`
    const detector = vi.fn<ColorDetector>(() => [
      {
        color: 'rgb(205, 0, 0)',
        editMode: 'read-only',
        end: text.length,
        start: 0,
      },
    ])

    const result = await getColorHover({
      config: { ...defaultConfig, enableHover: true },
      detectors: [detector],
      filePath: 'file:///tmp/example.ts',
      languageId: 'typescript',
      offset: 1,
      text,
    })

    expect(result).toMatchObject({
      editMode: 'read-only',
      originalText: text,
    })
  })

  it('returns hover data from successful detectors when another detector fails', async () => {
    const failingDetector = vi.fn<ColorDetector>(() => {
      throw new Error('detector failed')
    })
    const successfulDetector = vi.fn<ColorDetector>(() => [
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
    ])

    const result = await getColorHover({
      config: { ...defaultConfig, enableHover: true },
      detectors: [failingDetector, successfulDetector],
      filePath: 'file:///tmp/example.css',
      languageId: 'css',
      offset: 16,
      text: '.box { color: #ff0000; }',
    })

    expect(result).toMatchObject({
      originalColor: 'rgb(255, 0, 0)',
      originalText: '#ff0000',
      range: { end: 21, start: 14 },
      presentations: {
        hex: '#ff0000',
        rgb: 'rgb(255, 0, 0)',
      },
    })
  })
})

describe('buildColorHoverMarkdown', () => {
  it('renders color formats with copy and replace icon command links', () => {
    const result = buildColorHoverMarkdown({
      originalColor: 'rgba(255, 0, 0, 0.5)',
      originalText: '#ff000080',
      range: { end: 21, start: 12 },
      presentations: {
        alpha: '50%',
        hex: '#ff000080',
        hsl: 'hsl(0 100% 50% / 0.5)',
        oklch: 'oklch(62.8% 0.258 29.2 / 0.5)',
        rgb: 'rgba(255, 0, 0, 0.5)',
      },
      uri: 'file:///tmp/example.css',
    })

    expect(result).toMatch(
      /^!\[Color preview #ff000080 at 50% opacity\]\(data:image\/svg\+xml;base64,[\w+/=]+\)\n\n/u,
    )
    expect(result).toContain('HEX')
    expect(result).toContain('#ff000080')
    expect(result).toContain('Alpha')
    expect(result).toContain('50%')
    const preview = atob(result.split('base64,')[1].split(')')[0])

    expect(preview).toContain('>#FF000080</text>')
    const [, table] = result.split('\n\n')
    const [header, separator, ...rows] = table.split('\n')

    expect(header).toBe('| Format&ensp; | Value | &nbsp;Actions&nbsp; |')
    expect(separator).toBe('| :--- | :--- | :---: |')
    expect(
      rows.map(row =>
        row.replaceAll(
          /\[!\[(?<title>[^\]]+)\]\(data:image\/svg\+xml;base64,[\w+/=]+\)\]\(command:[^ ]+ "\k<title>"\)/gu,
          '[$<title>]',
        ),
      ),
    ).toStrictEqual([
      '| HEX | `#ff000080` | [Copy HEX] [Replace with HEX] |',
      '| RGB | `rgba(255, 0, 0, 0.5)` | [Copy RGB] [Replace with RGB] |',
      '| HSL | `hsl(0 100% 50% / 0.5)` | [Copy HSL] [Replace with HSL] |',
      '| OKLCH | `oklch(62.8% 0.258 29.2 / 0.5)` | [Copy OKLCH] [Replace with OKLCH] |',
      '| Alpha | `50%` | [Decrease opacity by 10 percentage points] [Increase opacity by 10 percentage points] |',
    ])

    const icons = Array.from(
      table.matchAll(/base64,(?<svg>[\w+/=]+)/gu),
      match => atob(match.groups!.svg),
    )

    expect(icons).toHaveLength(10)
    expect(new Set(icons).size).toBe(4)

    for (const icon of icons) {
      expect(icon).toContain('width="32" height="26"')
    }

    for (const [index, format] of ['Hex', 'Rgb', 'Hsl', 'Oklch'].entries()) {
      expect(rows[index]).toContain(
        `command:color-highlight.copyColorAs${format}?`,
      )
      expect(rows[index]).toContain(
        `command:color-highlight.replaceColorAs${format}?`,
      )
    }

    expect(
      rows[4].match(/command:color-highlight\.adjustColorAlpha/gu),
    ).toHaveLength(2)
    expect(result).toContain('%22originalText%22%3A%22%23ff000080%22')
    expect(result).toContain(
      '%22originalColor%22%3A%22rgba%28255%2C%200%2C%200%2C%200.5%29%22',
    )
    expect(result).toContain('%22delta%22%3A-0.1')
    expect(result).toContain('%22delta%22%3A0.1')
    expect(result).toContain(
      '%22uri%22%3A%22file%3A%2F%2F%2Ftmp%2Fexample.css%22',
    )
  })

  it('keeps source delimiters out of cells and copies the complete displayed value', () => {
    const value = 'oklch(68% 0.158 276.9 / 0.502)'
    const markdown = buildColorHoverMarkdown({
      originalColor: 'rgba(129, 140, 248, 0.502)',
      originalText: 'var(--brand, /* | */ #818cf880)',
      range: { start: 0, end: 31 },
      uri: 'file:///tmp/a|b.css',
      presentations: {
        alpha: '50.2%',
        hex: '#818cf880',
        rgb: 'rgba(129, 140, 248, 0.502)',
        hsl: 'hsl(234.5 89.5% 73.9% / 0.502)',
        oklch: value,
      },
    })
    const row = markdown.split('\n').find(line => line.startsWith('| OKLCH |'))!

    expect(row.split('|')).toHaveLength(5)
    expect(row).toContain('%7C')
    const payload = row.match(/copyColorAsOklch\?(?<args>[^ ]+)/u)!.groups!.args

    expect(decodeURIComponent(payload)).toBe(JSON.stringify([value]))
  })

  it('omits generic replacement actions for Dart constructors', () => {
    const result = buildColorHoverMarkdown({
      editMode: 'source',
      originalColor: 'rgb(255, 0, 0)',
      originalText: 'Color(0xffff0000 /* ) */)',
      range: { end: 17, start: 0 },
      presentations: {
        alpha: '100%',
        hex: '#ff0000',
        hsl: 'hsl(0 100% 50%)',
        oklch: 'oklch(62.8% 0.258 29.2)',
        rgb: 'rgb(255, 0, 0)',
      },
      sourceKind: 'dart',
      uri: 'file:///tmp/example.dart',
    })

    expect(result).toContain('command:color-highlight.copyColorAsHex')
    expect(result).not.toContain('color-highlight.replaceColorAs')
    expect(result).toContain('command:color-highlight.adjustColorAlpha')
    expect(result).toContain('| Alpha | `100%` | [![Decrease opacity')
    expect(result).toContain('%22sourceKind%22%3A%22dart%22')
    expect(result).toContain(
      '%22originalText%22%3A%22Color%280xffff0000%20%2F*%20%29%20*%2F%29%22',
    )
  })

  it('keeps copy actions but omits editing actions for read-only matches', () => {
    const result = buildColorHoverMarkdown({
      editMode: 'read-only',
      originalColor: 'rgb(205, 0, 0)',
      originalText: String.raw`\x1b[31m`,
      range: { end: 9, start: 0 },
      presentations: {
        alpha: '100%',
        hex: '#cd0000',
        hsl: 'hsl(0 100% 40.2%)',
        oklch: 'oklch(53.1% 0.218 29.2)',
        rgb: 'rgb(205, 0, 0)',
      },
      uri: 'file:///tmp/example.ts',
    })

    expect(result).toContain('command:color-highlight.copyColorAsHex')
    expect(result).not.toContain('color-highlight.replaceColorAs')
    expect(result).not.toContain('color-highlight.adjustColorAlpha')
    expect(result).not.toContain('| Alpha |')
    expect(result.match(/\[!\[Copy /gu)).toHaveLength(4)
  })
})

function detectorResult(
  invocation: number,
  firstScan: PromiseWithResolvers<ColorMatch[]>,
): ColorMatch[] | Promise<ColorMatch[]> {
  return invocation === 1
    ? firstScan.promise
    : [{ start: 14, end: 21, color: 'rgb(255, 0, 0)' }]
}

function readIfActive(
  signal: { isCancellationRequested: boolean } | undefined,
  read: () => void,
) {
  if (signal?.isCancellationRequested !== true) {
    read()
  }
}
