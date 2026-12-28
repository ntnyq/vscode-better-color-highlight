import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Vscode from 'vscode'
import type { ColorDetector, ColorMatch } from '../../../src/engine/detection'
import type { NestedScopedConfigs } from '../../../src/meta'
import { semanticColorFixtures } from '../../fixtures/semantic-colors'

class TestColor {
  public readonly red: number

  public readonly green: number

  public readonly blue: number

  public readonly alpha: number

  public constructor(red: number, green: number, blue: number, alpha: number) {
    this.red = red
    this.green = green
    this.blue = blue
    this.alpha = alpha
  }
}

class TestColorInformation {
  public readonly range: unknown

  public readonly color: TestColor

  public constructor(range: unknown, color: TestColor) {
    this.range = range
    this.color = color
  }
}

class TestRange {
  public readonly start: unknown

  public readonly end: unknown

  public constructor(start: unknown, end: unknown) {
    this.start = start
    this.end = end
  }
}

class TestColorPresentation {
  public readonly label: string

  public textEdit: unknown

  public constructor(label: string) {
    this.label = label
  }
}

const replace = vi.fn<
  (range: unknown, newText: string) => { range: unknown; newText: string }
>((range, newText) => ({
  range,
  newText,
}))
const loggerError = vi.fn<(message: unknown) => void>()
const configSnapshot: NestedScopedConfigs = {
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

vi.mock('vscode', () => ({
  Color: TestColor,
  ColorInformation: TestColorInformation,
  ColorPresentation: TestColorPresentation,
  Range: TestRange,
  TextEdit: { replace },
  workspace: { isTrusted: true },
}))

vi.mock('reactive-vscode', () => ({
  defineConfig: () => configSnapshot,
}))

vi.mock('../../../src/shared/logger', () => ({
  logger: { error: loggerError },
}))

const document = fromPartial<Vscode.TextDocument>({
  getText: () => '#ff000080',
  languageId: 'plaintext',
  positionAt(offset: number) {
    return {
      offset,
    }
  },
  uri: { toString: () => 'file:///tmp/colors.txt' },
})

const activeToken = fromPartial<Vscode.CancellationToken>({
  isCancellationRequested: false,
})
const cancelledToken = fromPartial<Vscode.CancellationToken>({
  isCancellationRequested: true,
})

describe('document color provider', () => {
  beforeEach(() => {
    configSnapshot.enable = true
    configSnapshot.enableColorPicker = false
    configSnapshot.languages = ['*']
    configSnapshot.maxFileSize = 1_000_000
    configSnapshot.tailwindColorMode = 'auto'
    configSnapshot.tailwindStylesheetPaths = []
    configSnapshot.useARGB = false
    configSnapshot.matchAnsiEscapeCodes = false
    configSnapshot.ansiPalette = {}
    replace.mockClear()
    loggerError.mockClear()
  })

  it('ignores a previous version’s scan when the picker requests an edit immediately', async () => {
    configSnapshot.enableColorPicker = true
    const { provideDocumentColors } =
      await import('../../../src/features/color-provider/document-color-provider')
    const { trackVisibleScan } =
      await import('../../../src/features/color-provider/visible-scan')
    const edited = { ...document, version: 1 }
    const scan = trackVisibleScan(edited)

    try {
      scan.publish([])
      edited.version++
      const colors = await provideDocumentColors(edited, activeToken)

      expect(colors).toHaveLength(1)
      expect(colors[0].color.red).toBe(1)
    } finally {
      scan.dispose()
    }
  })

  it('keeps a pending picker request across invalidations of the same version', async () => {
    configSnapshot.enableColorPicker = true
    const { provideDocumentColors } =
      await import('../../../src/features/color-provider/document-color-provider')
    const { trackVisibleScan } =
      await import('../../../src/features/color-provider/visible-scan')
    const edited = { ...document, version: 2 }
    const scan = trackVisibleScan(edited)

    try {
      const colors = provideDocumentColors(edited, activeToken)

      scan.invalidate()
      scan.publish([{ start: 0, end: 9, color: 'rgba(255, 0, 0, 0.502)' }])
      await expect(colors).resolves.toHaveLength(1)
    } finally {
      scan.dispose()
    }
  })

  it.each([
    [false, '0xFF000080'],
    [true, '0x80FF0000'],
  ])(
    'only offers numeric hex replacements for numeric source (ARGB %s)',
    async (useARGB, expected) => {
      configSnapshot.useARGB = useARGB
      const { provideColorPresentations } =
        await import('../../../src/features/color-provider/document-color-provider')
      const range = fromPartial<Vscode.Range>({})
      const numericDocument = {
        ...document,
        languageId: 'typescript',
        getText: () => '0xFF0000',
      }
      const result = provideColorPresentations(
        fromPartial(new TestColor(1, 0, 0, 0.5)),
        {
          document: numericDocument,
          range,
        },
      )

      expect(result.map(item => item.label)).toStrictEqual([expected])
    },
  )

  it.each(semanticColorFixtures)(
    'excludes semantic $languageId ranges from generic color picker edits',
    async ({ text, languageId }) => {
      configSnapshot.enableColorPicker = true
      const { provideDocumentColors } =
        await import('../../../src/features/color-provider/document-color-provider')
      const sourceDocument = fromPartial<Vscode.TextDocument>({
        ...document,
        languageId,
        uri: { toString: () => `file:///tmp/semantic.${languageId}` },
        getText: () => text,
      })

      await expect(
        provideDocumentColors(sourceDocument, activeToken),
      ).resolves.toStrictEqual([])
    },
  )

  it('does not scan when the native picker is disabled or cancelled', async () => {
    const { provideDocumentColors } =
      await import('../../../src/features/color-provider/document-color-provider')

    await expect(
      provideDocumentColors(document, activeToken),
    ).resolves.toStrictEqual([])

    configSnapshot.enableColorPicker = true
    await expect(
      provideDocumentColors(document, cancelledToken),
    ).resolves.toStrictEqual([])
  })

  it('skips excluded languages, oversized text, and late cancellation', async () => {
    configSnapshot.enableColorPicker = true
    const { provideDocumentColors } =
      await import('../../../src/features/color-provider/document-color-provider')

    configSnapshot.languages = ['css']
    await expect(
      provideDocumentColors(document, activeToken),
    ).resolves.toStrictEqual([])

    configSnapshot.languages = ['*']
    configSnapshot.maxFileSize = 1
    await expect(
      provideDocumentColors(document, activeToken),
    ).resolves.toStrictEqual([])

    configSnapshot.maxFileSize = 1_000_000
    let cancellationChecks = 0
    const lateCancellationToken = fromPartial<Vscode.CancellationToken>({
      get isCancellationRequested() {
        cancellationChecks++

        return cancellationChecks > 1
      },
    })

    await expect(
      provideDocumentColors(document, lateCancellationToken),
    ).resolves.toStrictEqual([])
  })

  it('maps detected colors to native normalized channels and ranges', async () => {
    configSnapshot.enableColorPicker = true
    const { provideDocumentColors } =
      await import('../../../src/features/color-provider/document-color-provider')

    const result = await provideDocumentColors(document, activeToken)

    expect(result).toHaveLength(1)
    expect(result[0].range).toStrictEqual(
      new TestRange({ offset: 0 }, { offset: 9 }),
    )
    expect(result[0].color).toStrictEqual(new TestColor(1, 0, 0, 0.502))
  })

  it('discards ranges if the document changes while the picker scans', async () => {
    configSnapshot.enableColorPicker = true
    const { provideDocumentColors } =
      await import('../../../src/features/color-provider/document-color-provider')
    const changingDocument = { ...document, version: 1 }
    const pending = provideDocumentColors(changingDocument, activeToken)

    changingDocument.version++
    await expect(pending).resolves.toStrictEqual([])
  })

  it.each([
    {
      source:
        'rgb(calc(sin(pi / 2) * var(--cap)) pow(2, 6) 0 / sqrt(var(--opacity) / 2))',
      expected: new TestColor(128 / 255, 64 / 255, 0, 0.5),
    },
    {
      source: 'color-mix(in srgb, var(--brand) hypot(30%, 40%), blue)',
      expected: new TestColor(128 / 255, 0, 128 / 255, 1),
    },
    {
      source:
        'rgb(min(var(--cap), 255) max(16, 32) calc(128 / 2) / clamp(0, var(--opacity), 1))',
      expected: new TestColor(128 / 255, 32 / 255, 64 / 255, 0.5),
    },
    {
      source: 'color(srgb calc(var(--cap) / 256) 0 0 / min(var(--opacity), 1))',
      expected: new TestColor(128 / 255, 0, 0, 0.5),
    },
    {
      source: 'color-mix(in srgb, rgb(calc(var(--cap) * 4) 0 0), black)',
      expected: new TestColor(128 / 255, 0, 0, 1),
    },
    {
      source:
        'color-mix(in srgb, var(--brand) calc(var(--opacity) * 100%), blue)',
      expected: new TestColor(128 / 255, 0, 128 / 255, 1),
    },
    {
      source: 'rgb(round(var(--cap)) mod(-10, 5) rem(21, 5))',
      expected: new TestColor(128 / 255, 0, 1 / 255, 1),
    },
    {
      source:
        'rgb(abs(0 - var(--cap)) calc(sign(-20%) * -64) 0 / abs(0 - var(--opacity)))',
      expected: new TestColor(128 / 255, 64 / 255, 0, 0.5),
    },
    {
      source:
        'color-mix(in srgb, var(--brand) abs(0% - var(--opacity) * 100%), blue)',
      expected: new TestColor(128 / 255, 0, 128 / 255, 1),
    },
    {
      source: 'rgb(from rgb(calc(var(--cap) * 4) 0 0) calc(r / 2) g b)',
      expected: new TestColor(128 / 255, 0, 0, 1),
    },
    {
      source:
        'rgb(from var(--brand) min(r, var(--cap)) max(g, 32) clamp(0, calc(b + 64), 255) / clamp(0, var(--opacity), 1))',
      expected: new TestColor(128 / 255, 32 / 255, 64 / 255, 0.5),
    },
    {
      source: 'alpha(from var(--brand) / max(.25, min(alpha, var(--opacity))))',
      expected: new TestColor(1, 0, 0, 0.5),
    },
  ])(
    'returns the complete math expression after resolving CSS variables: $source',
    async ({ source, expected }) => {
      configSnapshot.enableColorPicker = true
      const { provideDocumentColors } =
        await import('../../../src/features/color-provider/document-color-provider')
      const prefix =
        ':root { --brand: #ff0000; --cap: 128; --opacity: .5; }\n/* 🎨 */\n.sample { color: '
      const text = `${prefix}${source}; }`
      const sourceDocument = {
        ...document,
        getText: () => text,
        languageId: 'css',
      }

      const colors = await provideDocumentColors(sourceDocument, activeToken)

      expect(colors).toHaveLength(2)
      expect(colors[1].range).toStrictEqual(
        new TestRange(
          { offset: prefix.length },
          { offset: prefix.length + source.length },
        ),
      )
      expect(colors[1].color).toStrictEqual(expected)
    },
  )

  it.each([
    'rgb(calc(sin(pi / 2) * 128) pow(2, 6) sqrt(256) / exp(log(.5)))',
    'hsl(atan2(1, -1) 100% 50%)',
    'rgb(from red sqrt(r * r) g b / pow(alpha / 2, 2))',
    'color-mix(in srgb, red hypot(30%, 40%), blue)',
    'alpha(from red / sqrt(alpha / 4))',
    'rgb(calc(64 + 64) max(16, 32) clamp(0, 64, 255) / min(.5, 1))',
    'hsl(min(.5turn, 200deg) max(50%, 100%) calc(25% + 25%))',
    'color(display-p3 calc(1 / 2) 0 0 / clamp(0, .5, 1))',
    'color-mix(in srgb, rgb(calc(128 * 2) 0 0), blue)',
    'color-mix(in srgb, red round(45%, 10%), blue)',
    'rgb(round(127.5) mod(-10, 5) rem(21, 5))',
    'rgb(abs(-128) calc(sign(-20%) * -64) 0 / abs(-.5))',
    'rgb(from red abs(r - 127) calc(sign(-20%) * -64) b)',
    'color-mix(in srgb, red abs(-25%), blue calc(sign(20deg) * 75%))',
    'alpha(from red / abs(alpha - 1.75))',
    'rgb(from rgb(calc(64 * 2) 0 0) calc(r / 2) g b)',
    'rgb(from red min(r, 128) max(g, 32) clamp(0, calc(b + 64), 255))',
    'alpha(from red / clamp(0, min(alpha, .5), 1))',
  ])(
    'replaces the complete math expression in picker edits: %s',
    async source => {
      configSnapshot.enableColorPicker = true
      const { provideDocumentColors, provideColorPresentations } =
        await import('../../../src/features/color-provider/document-color-provider')
      const prefix = '/* 🎨 */ .sample { color: '
      const text = `${prefix}${source}; }`
      const sourceDocument = {
        ...document,
        getText: () => text,
        languageId: 'css',
      }
      const colors = await provideDocumentColors(sourceDocument, activeToken)

      expect(colors).toHaveLength(1)
      const range = colors[0].range

      expect(range).toStrictEqual(
        new TestRange(
          { offset: prefix.length },
          { offset: prefix.length + source.length },
        ),
      )

      const presentations = provideColorPresentations(
        fromPartial(new TestColor(0, 1, 0, 0.5)),
        {
          document: { ...sourceDocument, getText: () => source },
          range,
        },
      )

      expect(presentations.map(item => item.label)).toStrictEqual([
        '#00ff0080',
        'rgba(0, 255, 0, 0.5)',
        'hsl(120 100% 50% / 0.5)',
        'oklch(86.6% 0.295 142.5 / 0.5)',
      ])
      expect(replace.mock.calls).toStrictEqual(
        presentations.map(item => [range, item.label]),
      )
    },
  )

  it('passes Tailwind theme settings to native color detectors', async () => {
    configSnapshot.enableColorPicker = true
    configSnapshot.ansiPalette = { red: '#ff0000' }
    configSnapshot.tailwindColorMode = 'v4'
    configSnapshot.tailwindStylesheetPaths = ['theme.css']
    const { provideDocumentColors } =
      await import('../../../src/features/color-provider/document-color-provider')
    const detector = vi.fn<ColorDetector>(() => [])
    const registry = await import('../../../src/engine/detection/registry')
    const strategies = vi
      .spyOn(registry, 'getStrategies')
      .mockReturnValue([detector])

    await provideDocumentColors(document, activeToken)

    expect(detector).toHaveBeenCalledWith(
      '#ff000080',
      expect.objectContaining({
        ansiPalette: { red: '#ff0000' },
        signal: activeToken,
        tailwindColorMode: 'v4',
        tailwindStylesheetPaths: ['theme.css'],
      }),
    )
    strategies.mockRestore()
  })

  it('returns complete Unity constructor ranges only in C# documents', async () => {
    configSnapshot.enableColorPicker = true
    const { provideDocumentColors } =
      await import('../../../src/features/color-provider/document-color-provider')
    const prefix = '// 🎨\nvar tint = '
    const source = 'new UnityEngine.Color(1f, /* #ff0000 */ 0f, 0f, 0.5f)'
    const text = `${prefix}${source};`
    const nativeDocument = {
      ...document,
      getText: () => text,
      languageId: 'csharp',
    }
    const colors = await provideDocumentColors(nativeDocument, activeToken)

    expect(colors).toHaveLength(1)
    expect(colors[0].range).toStrictEqual(
      new TestRange(
        { offset: prefix.length },
        { offset: prefix.length + source.length },
      ),
    )
    expect(colors[0].color).toStrictEqual(new TestColor(1, 0, 0, 0.5))
    const otherLanguageColors = await provideDocumentColors(
      { ...nativeDocument, languageId: 'typescript' },
      activeToken,
    )

    expect(otherLanguageColors).toHaveLength(1)
    expect(otherLanguageColors[0].range).toStrictEqual(
      new TestRange(
        { offset: text.indexOf('#ff0000') },
        { offset: text.indexOf('#ff0000') + 7 },
      ),
    )
  })

  it('keeps fractional Unity picker channels and writes valid C# floats', async () => {
    const { provideColorPresentations } =
      await import('../../../src/features/color-provider/document-color-provider')
    const range = fromPartial<Vscode.Range>({})
    const nativeDocument = {
      ...document,
      getText: () => 'new UnityEngine.Color(1, 0, 0)',
      languageId: 'csharp',
    }
    const presentations = provideColorPresentations(
      fromPartial(new TestColor(0.12345, 0.23456, 0.34567, 0.45678)),
      { document: nativeDocument, range },
    )

    expect(presentations.map(presentation => presentation.label)).toStrictEqual(
      ['new UnityEngine.Color(0.12345f, 0.23456f, 0.34567f, 0.45678f)'],
    )
  })

  it('deduplicates matches and skips unsupported resolved colors', async () => {
    const { createColorInformation } =
      await import('../../../src/features/color-provider/document-color-provider')
    const matches: ColorMatch[] = [
      { start: 0, end: 7, color: 'rgb(255, 0, 0)' },
      { start: 0, end: 7, color: 'rgb(255, 0, 0)' },
      { start: 0, end: 7, color: 'rgb(0, 0, 255)' },
      { start: 8, end: 12, color: 'unsupported' },
    ]
    const colors = createColorInformation(document, matches)

    expect(colors).toHaveLength(1)
    expect(colors[0].color.red).toBe(1)
  })

  it('shares immutable channels across repeated colors but keeps independent ranges', async () => {
    const { createColorInformation } =
      await import('../../../src/features/color-provider/document-color-provider')
    const colors = createColorInformation(document, [
      { start: 0, end: 4, color: 'rgb(255, 0, 0)' },
      { start: 5, end: 9, color: 'rgb(255, 0, 0)' },
      { start: 10, end: 14, color: 'rgba(255, 0, 0, 0.5)' },
    ])

    expect(colors[0].color).toBe(colors[1].color)
    expect(colors[0].range).not.toBe(colors[1].range)
    expect(colors[2].color).not.toBe(colors[1].color)
    expect(colors[2].color.alpha).toBe(0.5)
  })

  it('reuses a mixed palette only within one scan and preserves every range', async () => {
    const { createColorInformation } =
      await import('../../../src/features/color-provider/document-color-provider')
    const matches = Array.from({ length: 12_000 }, (_, index) => ({
      start: index * 5,
      end: index * 5 + 4,
      color: `rgb(${index % 128}, 0, 0)`,
    }))
    const colors = createColorInformation(document, matches, true)

    expect(colors).toHaveLength(10_000)
    expect(new Set(colors.map(item => item.color)).size).toBe(128)
    expect(new Set(colors.map(item => item.range)).size).toBe(10_000)
    expect(colors[128].color).toBe(colors[0].color)
    expect(
      createColorInformation(document, matches.slice(0, 1))[0].color,
    ).not.toBe(colors[0].color)
  })

  it('keeps emitting distinct colors and reusing adjacent ones after the palette fills', async () => {
    const { createColorInformation } =
      await import('../../../src/features/color-provider/document-color-provider')
    const matches = Array.from({ length: 256 }, (_, index) => ({
      start: index * 5,
      end: index * 5 + 4,
      color: `rgb(${index}, 0, 0)`,
    }))
    const colors = createColorInformation(document, [
      ...matches,
      { start: 1280, end: 1284, color: 'rgb(0, 255, 0)' },
      { start: 1285, end: 1289, color: 'rgb(0, 255, 0)' },
      { start: 1290, end: 1294, color: 'rgb(0, 0, 0)' },
    ])

    expect(colors).toHaveLength(259)
    expect(colors[256].color.green).toBe(1)
    expect(colors[257].color).toBe(colors[256].color)
    expect(colors[258].color).toBe(colors[0].color)
  })

  it('skips read-only matches in the native color picker', async () => {
    const { createColorInformation } =
      await import('../../../src/features/color-provider/document-color-provider')

    expect(
      createColorInformation(document, [
        {
          color: 'rgb(205, 0, 0)',
          editMode: 'read-only',
          end: 9,
          start: 0,
        },
      ]),
    ).toStrictEqual([])
  })

  it('bounds native color information returned for one document', async () => {
    const { createColorInformation } =
      await import('../../../src/features/color-provider/document-color-provider')
    const matches: ColorMatch[] = Array.from(
      { length: 10_001 },
      (_, index) => ({
        start: index,
        end: index + 1,
        color: 'rgb(255, 0, 0)',
      }),
    )

    expect(createColorInformation(document, matches)).toHaveLength(10_000)
  })

  it('provides four native replacement presentations', async () => {
    const { provideColorPresentations } =
      await import('../../../src/features/color-provider/document-color-provider')
    const range = fromPartial<Vscode.Range>({})

    const result = provideColorPresentations(
      fromPartial(new TestColor(1, 0, 0, 0.5)),
      {
        document,
        range,
      },
    )

    expect(result.map(presentation => presentation.label)).toStrictEqual([
      '#ff000080',
      'rgba(255, 0, 0, 0.5)',
      'hsl(0 100% 50% / 0.5)',
      'oklch(62.8% 0.258 29.2 / 0.5)',
    ])
    expect(replace.mock.calls).toStrictEqual(
      result.map(presentation => [range, presentation.label]),
    )
  })

  it('uses ARGB byte order for native hex presentations when configured', async () => {
    configSnapshot.useARGB = true
    const { provideColorPresentations } =
      await import('../../../src/features/color-provider/document-color-provider')
    const range = fromPartial<Vscode.Range>({})

    const result = provideColorPresentations(
      fromPartial(new TestColor(1, 0, 0, 0.5)),
      {
        document,
        range,
      },
    )

    expect(result[0].label).toBe('#80ff0000')
  })

  it('provides a valid Dart replacement for Dart color constructors', async () => {
    const { provideColorPresentations } =
      await import('../../../src/features/color-provider/document-color-provider')
    const range = fromPartial<Vscode.Range>({})
    const dartDocument = fromPartial<Vscode.TextDocument>({
      ...document,
      getText: () => 'Color(0xffff0000)',
      languageId: 'dart',
    })

    const result = provideColorPresentations(
      fromPartial(new TestColor(1, 0, 0, 0.5)),
      {
        document: dartDocument,
        range,
      },
    )

    expect(result.map(presentation => presentation.label)).toStrictEqual([
      'Color(0x80ff0000)',
    ])

    const fromArgbDocument = fromPartial<Vscode.TextDocument>({
      ...dartDocument,
      getText: () => 'Color.fromARGB(255, 255, 0, 0)',
    })
    const fromArgbResult = provideColorPresentations(
      fromPartial(new TestColor(1, 0, 0, 0.5)),
      { document: fromArgbDocument, range },
    )

    expect(
      fromArgbResult.map(presentation => presentation.label),
    ).toStrictEqual(['Color.fromARGB(128, 255, 0, 0)'])

    const fromRgbaDocument = fromPartial<Vscode.TextDocument>({
      ...dartDocument,
      getText: () => 'Color.fromRGBO(255, 0, 0, 1)',
    })
    const fromRgbaResult = provideColorPresentations(
      fromPartial(new TestColor(1, 0, 0, 0.5)),
      { document: fromRgbaDocument, range },
    )

    expect(
      fromRgbaResult.map(presentation => presentation.label),
    ).toStrictEqual(['Color.fromRGBO(255, 0, 0, 0.5)'])

    const fromDocument = fromPartial<Vscode.TextDocument>({
      ...dartDocument,
      getText() {
        return 'Color.from(alpha: 1, red: 1, green: 0, blue: 0, colorSpace: ColorSpace.sRGB)'
      },
    })
    const fromResult = provideColorPresentations(
      fromPartial(new TestColor(1, 0, 0, 0.5)),
      {
        document: fromDocument,
        range,
      },
    )

    expect(fromResult.map(presentation => presentation.label)).toStrictEqual([
      'Color.from(alpha: 0.5, red: 1, green: 0, blue: 0, colorSpace: ColorSpace.sRGB)',
    ])
  })

  it('preserves Android XML and Compose packed ARGB syntax', async () => {
    const { provideColorPresentations } =
      await import('../../../src/features/color-provider/document-color-provider')
    const range = fromPartial<Vscode.Range>({})
    const androidDocument = fromPartial<Vscode.TextDocument>({
      ...document,
      getText: () => '#ffff0000',
      languageId: 'xml',
      uri: {
        toString: () => 'file:///app/src/main/res/values/colors.xml',
      },
    })

    expect(
      provideColorPresentations(fromPartial(new TestColor(1, 0, 0, 0.5)), {
        document: androidDocument,
        range,
      }).map(presentation => presentation.label),
    ).toStrictEqual(['#80ff0000'])

    const composeDocument = fromPartial<Vscode.TextDocument>({
      ...document,
      getText: () => 'Color(0xFFFF0000)',
      languageId: 'kotlin',
      uri: { toString: () => 'file:///app/src/main/Brand.kt' },
    })

    expect(
      provideColorPresentations(fromPartial(new TestColor(1, 0, 0, 0.5)), {
        document: composeDocument,
        range,
      }).map(presentation => presentation.label),
    ).toStrictEqual(['Color(0x80FF0000)'])
  })

  it.each([
    ['kotlin', 'Color(255, 0, 0)', 'Color(255, 0, 0, 128)'],
    [
      'kotlin',
      'Color(0f, 0f, 0f, colorSpace = ColorSpaces.Srgb)',
      'Color(1f, 0f, 0f, colorSpace = ColorSpaces.Srgb, alpha = 0.5f)',
    ],
    [
      'kotlin',
      'Color.hsl(240f, 1f, .5f, colorSpace = ColorSpaces.LinearSrgb)',
      'Color.hsl(360f, 1f, 0.5f, colorSpace = ColorSpaces.LinearSrgb, alpha = 0.5f)',
    ],
    [
      'csharp',
      'new UnityEngine.Color(1f, 0F, 0f)',
      'new UnityEngine.Color(1f, 0F, 0f, 0.5f)',
    ],
    [
      'csharp',
      'new UnityEngine.Color32(r: 255, /* brand */ g: 0, b: 0, a: 255)',
      'new UnityEngine.Color32(r: 255, /* brand */ g: 0, b: 0, a: 128)',
    ],
    ['java', 'Color.rgb(255, 0, 0)', 'Color.argb(128, 255, 0, 0)'],
    [
      'java',
      'android.graphics.Color.rgb(255, /* outer /* inner */ 0, 0)',
      'android.graphics.Color.argb(128, 255, /* outer /* inner */ 0, 0)',
    ],
    [
      'kotlin',
      'android.graphics.Color.rgb(255, /* outer /* inner */ fake=2) */ 0, 0)',
      'android.graphics.Color.argb(128, 255, /* outer /* inner */ fake=2) */ 0, 0)',
    ],
    [
      'swift',
      'Color(red: 1, green: 0, blue: 0)',
      'Color(red: 1, green: 0, blue: 0, opacity: 0.5)',
    ],
    [
      'swift',
      'UIColor(red: 1, green: 0, blue: 0, alpha: 1)',
      'UIColor(red: 1, green: 0, blue: 0, alpha: 0.5)',
    ],
  ])(
    'preserves native %s picker syntax',
    async (languageId, source, expected) => {
      const { provideColorPresentations } =
        await import('../../../src/features/color-provider/document-color-provider')
      const range = fromPartial<Vscode.Range>({})
      const nativeDocument = fromPartial<Vscode.TextDocument>({
        ...document,
        getText: () => source,
        languageId,
      })
      const result = provideColorPresentations(
        fromPartial(new TestColor(1, 0, 0, 0.5)),
        {
          document: nativeDocument,
          range,
        },
      )

      expect(result.map(presentation => presentation.label)).toStrictEqual([
        expected,
      ])
    },
  )

  it.each([0.123, 0.5])(
    'preserves Compose preview identity when picker alpha is %s',
    async alpha => {
      const { provideColorPresentations } =
        await import('../../../src/features/color-provider/document-color-provider')
      const source =
        'Color(1.0000000F,0.010000001f,0F,alpha=.123456789F,colorSpace=ColorSpaces.DisplayP3)'
      const range = fromPartial<Vscode.Range>({})
      const nativeDocument = fromPartial<Vscode.TextDocument>({
        ...document,
        getText: () => source,
        languageId: 'kotlin',
      })
      const result = provideColorPresentations(
        fromPartial(new TestColor(1, 0, 0, alpha)),
        {
          document: nativeDocument,
          range,
        },
      )

      expect(result.map(presentation => presentation.label)).toStrictEqual([
        expectedAlphaSource(alpha, source),
      ])
    },
  )

  it('offers no Compose picker edit when the replacement would exceed the call limit', async () => {
    const { provideColorPresentations } =
      await import('../../../src/features/color-provider/document-color-provider')
    const head = 'Color(1f,0f,0f,colorSpace=ColorSpaces.DisplayP3/*'
    const source = `${head}${'a'.repeat(4096 - head.length - 3)}*/)`
    const range = fromPartial<Vscode.Range>({})
    const nativeDocument = fromPartial<Vscode.TextDocument>({
      ...document,
      getText: () => source,
      languageId: 'kotlin',
    })

    expect(
      provideColorPresentations(fromPartial(new TestColor(0, 1, 0, 0.5)), {
        document: nativeDocument,
        range,
      }),
    ).toStrictEqual([])
  })

  it('preserves floating-point channels in Dart picker presentations', async () => {
    const { provideColorPresentations } =
      await import('../../../src/features/color-provider/document-color-provider')
    const range = fromPartial<Vscode.Range>({})
    const dartDocument = fromPartial<Vscode.TextDocument>({
      ...document,
      getText: () => 'Color.from(alpha: 1, red: 1, green: 0, blue: 0)',
      languageId: 'dart',
    })

    const result = provideColorPresentations(
      fromPartial(new TestColor(0.10123, 0.20234, 0.30345, 0.45678)),
      { document: dartDocument, range },
    )

    expect(result.map(presentation => presentation.label)).toStrictEqual([
      'Color.from(alpha: 0.45678, red: 0.10123, green: 0.20234, blue: 0.30345)',
    ])
  })
})

function expectedAlphaSource(alpha: number, source: string): string {
  return alpha === 0.123 ? source : source.replace('.123456789F', '0.5F')
}
