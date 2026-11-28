import { describe, expect, it, vi } from 'vitest'
import type { ColorDetector, ColorMatch } from '../../../src/engine/detection'
import { getStrategies } from '../../../src/engine/detection/registry'
import {
  buildColorHoverMarkdown,
  getColorHover,
} from '../../../src/features/hover/color-hover'
import type { NestedScopedConfigs } from '../../../src/meta'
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

describe(getColorHover, () => {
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
      return invocation === 1
        ? firstScan.promise
        : [{ start: 14, end: 21, color: 'rgb(255, 0, 0)' }]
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
      if (context?.signal?.isCancellationRequested) {
        return []
      }
      laterRead()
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

describe(buildColorHoverMarkdown, () => {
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

    expect(result).toContain('HEX')
    expect(result).toContain('#ff000080')
    expect(result).toContain('Alpha')
    expect(result).toContain('50%')
    expect(result).not.toContain('| Format | Value | Actions |')
    expect(result).not.toContain('| --- | --- | --- |')
    expect(result).not.toContain('`HEX  `')
    expect(result).not.toContain('`RGB  `')
    expect(result).not.toContain('`HSL  `')
    expect(result).toContain('`HEX\u00A0\u00A0` `#ff000080')
    expect(result).toContain('`RGB\u00A0\u00A0` `rgba(255, 0, 0, 0.5)')
    expect(result).toContain('`HSL\u00A0\u00A0` `hsl(0 100% 50% / 0.5)')
    expect(result).toContain('`Alpha` `50%')

    const getLine = (label: string) =>
      result.split('\n\n').find(line => line.startsWith(`\`${label}`)) ?? ''

    const actionIndexes = [
      getLine('HEX\u00A0\u00A0').indexOf('[$(copy)]'),
      getLine('RGB\u00A0\u00A0').indexOf('[$(copy)]'),
      getLine('HSL\u00A0\u00A0').indexOf('[$(copy)]'),
      getLine('OKLCH').indexOf('[$(copy)]'),
      getLine('Alpha').indexOf('[$(remove)]'),
    ]

    expect(new Set(actionIndexes).size).toBe(1)
    expect(result).toContain('[$(copy)]')
    expect(result).toContain('[$(replace)]')
    expect(result).toContain('command:color-highlight.copyColorAsHex')
    expect(result).toContain('command:color-highlight.replaceColorAsHex')
    expect(result).toContain('command:color-highlight.adjustColorAlpha')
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
    expect(result).not.toContain('`Alpha`')
  })
})
