import { setImmediate } from 'node:timers/promises'
import { isFunction, isPlainObject } from '@ntnyq/utils'
import { fromPartial } from '@total-typescript/shoehorn'
import type * as ReactiveVscode from 'reactive-vscode'
import { describe, expect, it, vi } from 'vitest'
import type * as Vscode from 'vscode'
import type { ColorDetector, ColorMatch } from '../../../src/engine/detection'
import type * as StrategyRegistry from '../../../src/engine/detection/registry'
import { shouldTrackDocument } from '../../../src/extension/editor-filter'
import type * as LoggerModule from '../../../src/shared/logger'

interface TestRef<T> {
  value: T
  watchers: Set<(value: T) => void>
}

type DisposeFn = () => void
type LoggerFn = (message?: unknown) => void

let documentTextRef: TestRef<string>
let visibleEditorsRef: TestRef<unknown[]>
let configSnapshot: Record<string, unknown>
let strategyList: ColorDetector[]
let contentChanges: Vscode.TextDocumentContentChangeEvent[]

const getterWatchers = new Set<() => void>()

const setDecorations =
  vi.fn<(decorationType: unknown, ranges: unknown[]) => void>()
const onDeactivateMock = vi.fn<(dispose: DisposeFn) => void>()
const createTextEditorDecorationType = vi.fn<() => { dispose: DisposeFn }>(
  () => ({
    dispose: vi.fn<DisposeFn>(),
  }),
)
const asyncStrategy = vi.fn<ColorDetector>()

/**
 * Create a test ref that notifies direct and getter watchers on assignment.
 */
function createRef<T>(initialValue: T): TestRef<T> {
  let value = initialValue
  const watchers = new Set<(nextValue: T) => void>()

  return {
    get value() {
      return value
    },
    set value(nextValue) {
      value = nextValue

      for (const watcher of watchers) {
        watcher(nextValue)
      }

      triggerGetterWatchers()
    },
    watchers,
  }
}

/**
 * Distinguish a test ref from a getter watch source.
 */
function isTestRef<T>(source: TestRef<T> | (() => T)): source is TestRef<T> {
  return !isFunction(source)
}

/**
 * Run all registered getter watchers in the test harness.
 */
function triggerGetterWatchers() {
  for (const watcher of getterWatchers) {
    watcher()
  }
}

/**
 * Register a test watcher with optional immediate delivery and disposal.
 */
function watchRef<T>(
  source: TestRef<T> | (() => T),
  listener: (value: T) => void,
  options?: { immediate?: boolean },
): DisposeFn {
  if (!isTestRef(source)) {
    const watcher = () => listener(source())

    getterWatchers.add(watcher)

    if (options?.immediate === true) {
      watcher()
    }

    return () => {
      getterWatchers.delete(watcher)
    }
  }

  source.watchers.add(listener)

  if (options?.immediate === true) {
    listener(source.value)
  }

  return () => {
    source.watchers.delete(listener)
  }
}

let changeExtensions: () => void
let changeActivity: (active: boolean) => void
let changeFocus: (focused: boolean) => void
const abc = { red: 170 / 255, green: 187 / 255, blue: 204 / 255, alpha: 1 }
const executeColors = vi.fn<() => unknown>()

const endOfLine = vi.hoisted(() => ({
  LF: 1,
  CRLF: 2,
}))
const overviewRulerLane = vi.hoisted(() => ({
  Center: 2,
}))

vi.mock(import('vscode'), () =>
  fromPartial<typeof Vscode>({
    commands: { executeCommand: executeColors },
    Color: class Color {
      public readonly red: number
      public readonly green: number
      public readonly blue: number
      public readonly alpha: number

      public constructor(
        red: number,
        green: number,
        blue: number,
        alpha: number,
      ) {
        this.red = red
        this.green = green
        this.blue = blue
        this.alpha = alpha
      }
    },
    ColorInformation: class ColorInformation {
      public readonly range: Vscode.Range
      public readonly color: Vscode.Color

      public constructor(range: Vscode.Range, color: Vscode.Color) {
        this.range = range
        this.color = color
      }
    },
    OverviewRulerLane: overviewRulerLane,
    EndOfLine: endOfLine,
    Range: class Range {
      public readonly start: Vscode.Position

      public readonly end: Vscode.Position

      public constructor(start: Vscode.Position, end: Vscode.Position) {
        this.start = start
        this.end = end
      }
    },
    extensions: {
      onDidChange(listener: () => void) {
        changeExtensions = listener

        return {
          dispose: vi.fn<() => void>(),
        }
      },
    },
    window: {
      state: { focused: true, active: true },
      onDidChangeWindowState(
        listener: (event: { focused: boolean; active: boolean }) => void,
      ) {
        changeFocus = focused => listener({ focused, active: true })
        changeActivity = active => listener({ focused: true, active })

        return {
          dispose: vi.fn<() => void>(),
        }
      },
      onDidChangeActiveTextEditor() {
        return {
          dispose: vi.fn<() => void>(),
        }
      },
      createTextEditorDecorationType,
    },
    workspace: {
      isTrusted: true,
      getConfiguration() {
        return {
          get: (_key: string, fallback: unknown) => fallback,
        }
      },
      onDidChangeTextDocument(
        listener: (event: {
          document: unknown
          contentChanges: unknown[]
        }) => void,
      ) {
        const dispose = watchRef(documentTextRef, () => {
          const [editor] = visibleEditorsRef.value

          if (isPlainObject(editor) && 'document' in editor) {
            listener({
              document: editor.document,
              contentChanges,
            })
          }
        })

        return {
          dispose,
        }
      },
      onDidChangeConfiguration() {
        return {
          dispose() {},
        }
      },
    },
  }),
)

vi.mock(import('reactive-vscode'), () =>
  fromPartial<typeof ReactiveVscode>({
    effectScope() {
      return {
        run: (fn: () => void) => fn(),
        stop: () => {},
      }
    },
    defineConfig: vi.fn<() => Record<string, unknown>>(() => configSnapshot),
    onDeactivate: onDeactivateMock,
    ref: createRef,
    useVisibleTextEditors: vi.fn<() => TestRef<unknown[]>>(
      () => visibleEditorsRef,
    ),
    watch: vi.fn<typeof watchRef>(watchRef),
  }),
)

vi.mock(
  import('../../../src/engine/detection/registry'),
  async importOriginal => {
    const original = await importOriginal<typeof StrategyRegistry>()

    return {
      ...original,
      getStrategies: vi.fn<() => ColorDetector[]>(() => strategyList),
    }
  },
)

vi.mock(import('../../../src/shared/logger'), () =>
  fromPartial<typeof LoggerModule>({
    logger: {
      error: vi.fn<LoggerFn>(),
      info: vi.fn<LoggerFn>(),
    },
  }),
)

/**
 * Create a minimal document fixture for URI-scheme filtering.
 */
function createDocument(scheme: string) {
  return fromPartial<Parameters<typeof shouldTrackDocument>[0]>({
    uri: {
      scheme,
    },
  })
}

/**
 * Create a CSS editor fixture with mocked decoration support.
 */
function createEditor() {
  return {
    document: {
      languageId: 'css',
      getText() {
        return documentTextRef.value
      },
      uri: {
        fsPath: '/tmp/example.css',
        scheme: 'file',
        toString: () => 'file:///tmp/example.css',
      },
      offsetAt(position: { line: number; character: number }) {
        return position.character
      },
      positionAt(character: number) {
        return {
          line: 0,
          character,
        }
      },
    },
    setDecorations,
  }
}

/**
 * Reset highlight mocks, watchers, configuration, and detector state.
 */
function setupTest() {
  contentChanges = [fromPartial({ range: { isSingleLine: false }, text: '' })]
  vi.clearAllMocks()
  vi.resetModules()
  executeColors.mockImplementation(() =>
    configSnapshot.enableColorPicker === true
      ? [
          {
            color: { red: 1, green: 0, blue: 0, alpha: 1 },
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 4 },
            },
          },
        ]
      : [],
  )
  getterWatchers.clear()
  configSnapshot = {
    enable: true,
    languages: ['*'],
    matchWords: false,
    namedColorMatchMode: 'context',
    enableHover: false,
    resolveScssVariablesAcrossFiles: false,
    scssLoadPaths: [],
    maxFileSize: 1_000_000,
    useARGB: false,
    matchAnsiEscapeCodes: false,
    ansiPalette: {},
    designTokenJsonMode: 'token-values',
    resolveDesignTokensAcrossFiles: false,
    tailwindColorMode: 'auto',
    tailwindStylesheetPaths: [],
    matchRgbWithNoFunction: false,
    rgbWithNoFunctionLanguages: ['*'],
    matchHslWithNoFunction: false,
    hslWithNoFunctionLanguages: ['*'],
    markerType: 'background',
    markRuler: true,
    debug: false,
  }
  strategyList = [asyncStrategy]
}

/**
 * Advance two microtask turns for pending highlight promises.
 */
function flushPromises() {
  return setImmediate()
}

describe('editable document selection', () => {
  it('tracks regular editable documents', () => {
    expect(shouldTrackDocument(createDocument('file'))).toBe(true)
    expect(shouldTrackDocument(createDocument('untitled'))).toBe(true)
    expect(shouldTrackDocument(createDocument('vscode-remote'))).toBe(true)
  })

  it('excludes output and debug-like documents', () => {
    expect(shouldTrackDocument(createDocument('output'))).toBe(false)
    expect(shouldTrackDocument(createDocument('debug-console'))).toBe(false)
    expect(shouldTrackDocument(createDocument('vscode-terminal'))).toBe(false)
  })
})

async function setupDotEditor() {
  setupTest()
  Object.assign(configSnapshot, {
    markerType: 'dot-before',
    enableColorPicker: true,
    markRuler: false,
  })
  const editor = createEditor()
  const doc = Object.assign(editor.document, {
    version: 1,
    getText: vi.fn<() => string>(() => documentTextRef.value),
  })
  const split = { ...editor, setDecorations: vi.fn<typeof setDecorations>() }

  documentTextRef = createRef('#abc')
  visibleEditorsRef = createRef<unknown[]>([editor, split])

  const { useColorHighlight } =
    await import('../../../src/features/highlight/use-color-highlight')
  const { provideDocumentColors } =
    await import('../../../src/features/color-provider/document-color-provider')
  const { coordinateSwatches } =
    await import('../../../src/features/color-provider/swatch-coverage')
  const source = fromPartial<Parameters<typeof provideDocumentColors>[0]>(doc)
  const refresh = vi.fn<DisposeFn>()
  const request = async () => {
    const colors = await provideDocumentColors(
      source,
      fromPartial({ isCancellationRequested: false }),
    )

    return coordinateSwatches(source, colors, refresh)
  }

  executeColors.mockImplementation(request)

  return {
    doc,
    split,
    request,
    refresh,
    useColorHighlight,
  }
}

async function setupOverview(groupSize: number) {
  const fixture = await setupDotEditor()

  configSnapshot.markRuler = true
  configSnapshot.enableColorPicker = false
  documentTextRef.value =
    `${' #abc\n'.repeat(groupSize)}${' #def\n'.repeat(groupSize)}`.repeat(
      128 / groupSize,
    )
  fixture.doc.positionAt = offset => ({
    line: Math.floor(offset / 6),
    character: offset % 6,
  })
  asyncStrategy.mockResolvedValue(
    Array.from({ length: 256 }, (_, index) => ({
      start: index * 6 + 1,
      end: index * 6 + 5,
      color: ['rgb(170, 187, 204)', 'rgb(221, 238, 255)'][
        Math.floor(index / groupSize) % 2
      ],
    })),
  )

  return fixture
}

describe('shared document scans', () => {
  it('backs off idle dot checks across splits and stops after the last editor closes', async () => {
    const { useColorHighlight, split } = await setupDotEditor()

    configSnapshot.enableColorPicker = false
    asyncStrategy.mockResolvedValue([
      { start: 0, end: 4, color: 'rgb(170, 187, 204)' },
    ])
    executeColors.mockResolvedValue([])
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      expect(executeColors).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1499)
      expect(executeColors).toHaveBeenCalledTimes(2)
      expect(split.setDecorations).toHaveBeenCalledTimes(1)
      visibleEditorsRef.value = [split]
      await vi.advanceTimersByTimeAsync(1)
      expect(executeColors).toHaveBeenCalledTimes(3)
      expect(asyncStrategy).toHaveBeenCalledTimes(1)
      visibleEditorsRef.value = []
      await vi.advanceTimersByTimeAsync(30_000)
      expect(executeColors).toHaveBeenCalledTimes(3)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it.each([
    [1, 4],
    [1000, 2],
  ])(
    'bounds background work for %i matches and checks again on focus',
    async (count, total) => {
      const { useColorHighlight } = await setupDotEditor()

      configSnapshot.enableColorPicker = false
      documentTextRef.value = '#abc '.repeat(count)
      asyncStrategy.mockResolvedValue(
        Array.from({ length: count }, (_, i) => ({
          start: i * 5,
          end: i * 5 + 4,
          color: 'rgb(170, 187, 204)',
        })),
      )
      executeColors.mockResolvedValue([])
      vi.useFakeTimers()

      try {
        useColorHighlight()
        await flushPromises()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(executeColors).toHaveBeenCalledTimes(total)
        expect(vi.getTimerCount()).toBe(0)
        changeFocus(false)
        changeFocus(true)
        await flushPromises()
        expect(executeColors).toHaveBeenCalledTimes(total + 1)
        changeFocus(false)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(executeColors).toHaveBeenCalledTimes(total + 1)
        changeFocus(true)
        await flushPromises()
        expect(executeColors).toHaveBeenCalledTimes(total + 2)
        expect(asyncStrategy).toHaveBeenCalledTimes(1)
      } finally {
        visibleEditorsRef.value = []
        vi.useRealTimers()
      }
    },
  )

  it('counts matches before palette truncation and refreshes on activity and extension changes', async () => {
    const { useColorHighlight } = await setupDotEditor()

    configSnapshot.enableColorPicker = false
    documentTextRef.value = '#abc '.repeat(1500)
    asyncStrategy.mockResolvedValue(
      Array.from({ length: 1500 }, (_, i) => ({
        start: i * 5,
        end: i * 5 + 4,
        color: `rgb(${Math.floor(i / 256)}, ${i % 256}, 0)`,
      })),
    )
    executeColors.mockResolvedValue([])
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(executeColors).toHaveBeenCalledTimes(2)
      changeActivity(false)
      changeActivity(true)
      await flushPromises()
      expect(executeColors).toHaveBeenCalledTimes(3)
      changeExtensions()
      await flushPromises()
      expect(executeColors).toHaveBeenCalledTimes(4)
      changeFocus(false)
      changeExtensions()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(executeColors).toHaveBeenCalledTimes(4)
      expect(asyncStrategy).toHaveBeenCalledTimes(1)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it('confirms a late result without restarting idle checks', async () => {
    const { useColorHighlight } = await setupDotEditor()

    configSnapshot.enableColorPicker = false
    asyncStrategy.mockResolvedValue([
      { start: 0, end: 4, color: 'rgb(170, 187, 204)' },
    ])
    const stalled = Promise.withResolvers<unknown[]>()

    executeColors.mockReturnValueOnce(stalled.promise).mockResolvedValue([
      {
        color: abc,
        range: { start: { character: 0 }, end: { character: 4 } },
      },
    ])
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      await vi.advanceTimersByTimeAsync(5500)
      expect(executeColors).toHaveBeenCalledTimes(1)
      expect(setDecorations).toHaveBeenCalledTimes(1)
      stalled.resolve([
        {
          color: abc,
          range: { start: { character: 0 }, end: { character: 4 } },
        },
      ])
      await flushPromises()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(executeColors).toHaveBeenCalledTimes(2)
      const { getHighlightState } =
        await import('../../../src/features/highlight/state')

      expect(getHighlightState('file:///tmp/example.css')?.dotCount).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it('coalesces refreshes after timeout and ignores superseded replies', async () => {
    const { useColorHighlight } = await setupDotEditor()

    configSnapshot.enableColorPicker = false
    asyncStrategy.mockResolvedValue([
      { start: 0, end: 4, color: 'rgb(170, 187, 204)' },
    ])
    const stalled = Promise.withResolvers<unknown[]>()

    executeColors.mockReturnValueOnce(stalled.promise).mockResolvedValue([])
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      await vi.advanceTimersByTimeAsync(5500)
      expect(executeColors).toHaveBeenCalledTimes(1)
      changeExtensions()
      await flushPromises()
      expect(executeColors).toHaveBeenCalledTimes(1)
      stalled.resolve([
        {
          color: abc,
          range: { start: { character: 0 }, end: { character: 4 } },
        },
      ])
      await flushPromises()
      expect(executeColors).toHaveBeenCalledTimes(2)
      expect(setDecorations).toHaveBeenCalledTimes(1)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it('reuses a pending query for ruler changes and stops idle checks outside dot mode', async () => {
    const { useColorHighlight, split } = await setupDotEditor()

    configSnapshot.enableColorPicker = false
    asyncStrategy.mockResolvedValue([
      { start: 0, end: 4, color: 'rgb(170, 187, 204)' },
    ])
    const pending = Promise.withResolvers<unknown[]>()

    executeColors.mockReturnValue(pending.promise)
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      configSnapshot.markRuler = true
      triggerGetterWatchers()
      await vi.advanceTimersByTimeAsync(3000)
      expect(executeColors).toHaveBeenCalledTimes(1)
      pending.resolve([])
      await flushPromises()
      expect(split.setDecorations).toHaveBeenCalledTimes(1)
      configSnapshot.markerType = 'outline'
      triggerGetterWatchers()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(executeColors).toHaveBeenCalledTimes(1)
      expect(split.setDecorations).toHaveBeenCalledTimes(2)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it.each(['background', 'outline', 'foreground', 'underline'])(
    'yields duplicate native swatches without suppressing the %s decoration',
    async markerType => {
      const { request, refresh, useColorHighlight } = await setupDotEditor()

      configSnapshot.markerType = markerType
      asyncStrategy.mockResolvedValue([
        { start: 0, end: 4, color: 'rgb(170, 187, 204)' },
      ])
      const external = {
        color: abc,
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 4 },
        },
      }

      executeColors.mockImplementation(async () => [
        external,
        ...(await request()),
      ])
      useColorHighlight()
      await flushPromises()
      expect(refresh).toHaveBeenCalledTimes(1)
      await expect(request()).resolves.toStrictEqual([])
      expect(setDecorations).toHaveBeenCalledWith(expect.anything(), [
        external.range,
      ])
      visibleEditorsRef.value = []
    },
  )

  it('merges only adjacent overview lines while retaining every uncovered dot in each split', async () => {
    const { doc, split, useColorHighlight } = await setupDotEditor()

    configSnapshot.markRuler = true
    documentTextRef.value = '#abc\n'.repeat(602)
    doc.positionAt = offset => ({
      line: Math.floor(offset / 5),
      character: offset % 5,
    })
    doc.offsetAt = position => position.line * 5 + position.character
    asyncStrategy.mockResolvedValue(
      Array.from({ length: 600 }, (_, index) => {
        const start = (index + 2 * Math.floor(index / 300)) * 5

        return {
          start,
          end: start + 4,
          color: 'rgb(170, 187, 204)',
        }
      }),
    )
    useColorHighlight()
    await flushPromises()

    for (const paint of [setDecorations, split.setDecorations]) {
      expect(paint.mock.calls[0]?.[1]).toHaveLength(100)
      expect(paint.mock.calls[1]?.[1]).toStrictEqual([
        expect.objectContaining({
          start: doc.positionAt(0),
          end: doc.positionAt(1499),
        }),
        expect.objectContaining({
          start: doc.positionAt(1510),
          end: doc.positionAt(3009),
        }),
      ])
    }

    configSnapshot.markRuler = false
    triggerGetterWatchers()
    await flushPromises()
    expect(setDecorations).toHaveBeenCalledTimes(3)
    expect(setDecorations.mock.calls[2]?.[1]).toHaveLength(100)
    visibleEditorsRef.value = []
  })

  it('merges adjacent rows per color across small groups without filling gaps', async () => {
    const { split, useColorHighlight } = await setupOverview(2)

    useColorHighlight()
    await flushPromises()

    for (const paint of [setDecorations, split.setDecorations]) {
      expect(paint).toHaveBeenCalledTimes(4)

      for (const group of [0, 1]) {
        expect(paint.mock.calls[group * 2][1]).toHaveLength(128)
        expect(paint.mock.calls[group * 2 + 1][1]).toStrictEqual(
          Array.from({ length: 64 }, (_, index): unknown =>
            expect.objectContaining({
              start: { line: index * 4 + group * 2, character: 1 },
              end: { line: index * 4 + group * 2 + 1, character: 5 },
            }),
          ),
        )
      }
    }

    expect(createTextEditorDecorationType).toHaveBeenNthCalledWith(2, {
      overviewRulerColor: 'rgb(170, 187, 204)',
      overviewRulerLane: 2,
    })
    expect(createTextEditorDecorationType).toHaveBeenNthCalledWith(4, {
      overviewRulerColor: 'rgb(221, 238, 255)',
      overviewRulerLane: 2,
    })
    visibleEditorsRef.value = []
  })

  it.each([
    ['dot-before', '\n', 1],
    ['dot-after', '\r\n', 2],
  ] as const)(
    'compacts mixed runs and preserves native coverage for %s in both splits',
    async (marker, newline, eol) => {
      const { doc, split, useColorHighlight } = await setupDotEditor()
      const stride = 4 + newline.length
      const lines = Array.from(
        { length: 256 },
        (_, index) =>
          Math.floor(index / 8) * 13 + [0, 2, 4, 6, 8, 9, 10, 11][index % 8],
      )

      configSnapshot.markerType = marker
      configSnapshot.markRuler = true
      Object.assign(doc, { eol })
      const text = Array.from({ length: 416 }, () => '    ')

      for (const line of lines) {
        text[line] = '#abc'
      }

      documentTextRef.value = text.join(newline)
      doc.positionAt = offset => ({
        line: Math.floor(offset / stride),
        character: offset % stride,
      })
      doc.offsetAt = position => position.line * stride + position.character
      asyncStrategy.mockResolvedValue(
        lines.map(line => ({
          start: line * stride,
          end: line * stride + 4,
          color: 'rgb(170, 187, 204)',
        })),
      )
      executeColors.mockResolvedValue(
        [0, 9].map(line => ({
          color: abc,
          range: {
            start: doc.positionAt(line * stride),
            end: doc.positionAt(line * stride + 4),
          },
        })),
      )
      useColorHighlight()
      await flushPromises()

      for (const paint of [setDecorations, split.setDecorations]) {
        expect(paint).toHaveBeenCalledTimes(3)
        const [plain, combined, ruler] = paint.mock.calls.map(call => call[1])

        expect(plain).toHaveLength(127)
        expect(combined).toHaveLength(127)
        expect(ruler).toHaveLength(33)
        expect(ruler[1]).toMatchObject({
          start: { line: 8, character: 0 },
          end: { line: 11, character: 4 },
        })
        expect([...plain, ...combined]).toStrictEqual(
          expect.arrayContaining(
            lines
              .filter(line => ![0, 9].includes(line))
              .map((line): unknown =>
                expect.objectContaining({
                  start: { line, character: 0 },
                  end: { line, character: 4 },
                }),
              ),
          ),
        )
      }

      visibleEditorsRef.value = []
    },
  )

  it('does not span potentially wrapped gaps in a mixed color group', async () => {
    const { doc, split, useColorHighlight } = await setupDotEditor()
    const stride = 1000
    const text = `#abc${' '.repeat(stride - 5)}\n`

    configSnapshot.markRuler = true
    configSnapshot.enableColorPicker = false
    documentTextRef.value = text.repeat(416)
    doc.positionAt = offset => ({
      line: Math.floor(offset / stride),
      character: offset % stride,
    })
    asyncStrategy.mockResolvedValue(
      Array.from({ length: 256 }, (_, i) => {
        const line = Math.floor(i / 8) * 13 + [0, 2, 4, 6, 8, 9, 10, 11][i % 8]

        return {
          start: line * stride,
          end: line * stride + 4,
          color: 'rgb(170, 187, 204)',
        }
      }),
    )
    useColorHighlight()
    await flushPromises()
    expect(setDecorations).toHaveBeenCalledTimes(1)
    expect(split.setDecorations).toHaveBeenCalledTimes(1)
    expect(setDecorations.mock.calls[0][1]).toHaveLength(256)
    visibleEditorsRef.value = []
  })

  it('skips position conversion across splits after equal replacements beyond the marks', async () => {
    const { doc, split, useColorHighlight } = await setupOverview(1)
    const positionAt = vi.spyOn(doc, 'positionAt')
    const lastColor = documentTextRef.value.slice(0, -1)
    const rangeOffset = lastColor.length + 2

    documentTextRef.value = `${lastColor}   `
    contentChanges = [
      fromPartial({
        range: { isSingleLine: true, start: { line: 255 }, end: { line: 255 } },
        rangeOffset,
        rangeLength: 1,
        text: 'x',
      }),
    ]
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      expect(positionAt).toHaveBeenCalledTimes(512)
      positionAt.mockClear()
      doc.version++
      documentTextRef.value = `${documentTextRef.value.slice(0, -1)}x`
      await vi.advanceTimersByTimeAsync(120)
      expect(asyncStrategy).toHaveBeenCalledTimes(2)
      expect(positionAt).not.toHaveBeenCalled()
      expect(setDecorations).toHaveBeenCalledTimes(2)
      expect(split.setDecorations).toHaveBeenCalledTimes(2)

      // An adjacent replacement may move the end of the last decoration.
      contentChanges = [
        { ...contentChanges[0], rangeOffset: lastColor.length, text: '.' },
      ]
      doc.version++
      documentTextRef.value = `${lastColor}. x`
      await vi.advanceTimersByTimeAsync(120)
      expect(positionAt).toHaveBeenCalledTimes(512)
      expect(setDecorations).toHaveBeenCalledTimes(3)
      expect(split.setDecorations).toHaveBeenCalledTimes(3)
      const added = { ...split, setDecorations: vi.fn<typeof setDecorations>() }

      visibleEditorsRef.value = [split, added]
      await flushPromises()
      expect(added.setDecorations).toHaveBeenCalledTimes(2)
      expect(split.setDecorations).toHaveBeenCalledTimes(3)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it('reuses alternating ruler ranges across splits after a burst outside the first color', async () => {
    const { doc, split, useColorHighlight } = await setupDotEditor()
    const palette = Array.from({ length: 128 }, (_, i) => `rgb(${i}, 0, 0)`)

    configSnapshot.markRuler = true
    const text = Array.from(
      { length: 10_000 },
      (_, i) => `#${(i % 128).toString(16).padStart(2, '0')}0000    \n`,
    ).join('')

    documentTextRef.value = text
    doc.positionAt = offset => ({
      line: Math.floor(offset / 12),
      character: offset % 12,
    })
    const positionAt = vi.spyOn(doc, 'positionAt')

    asyncStrategy.mockResolvedValue(
      Array.from({ length: 10_000 }, (_, i) => ({
        start: i * 12,
        end: i * 12 + 7,
        color: palette[i % 128],
      })),
    )
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      const initial = setDecorations.mock.calls.length

      expect(initial).toBeGreaterThanOrEqual(128)
      expect(split.setDecorations).toHaveBeenCalledTimes(initial)
      positionAt.mockClear()
      asyncStrategy.mockClear()

      for (let i = 0; i < 40; i++) {
        const digit = String(i % 10)

        contentChanges = [
          fromPartial({
            range: { isSingleLine: true, start: { line: 0 }, end: { line: 0 } },
            rangeOffset: 10,
            rangeLength: 1,
            text: digit,
          }),
        ]
        doc.version++
        documentTextRef.value = text.slice(0, 10) + digit + text.slice(11)
        await vi.advanceTimersByTimeAsync(10)
      }

      await vi.advanceTimersByTimeAsync(150)
      expect(asyncStrategy).toHaveBeenCalledTimes(1)
      // Only the native provider converts the two endpoints of each match.
      expect(positionAt).toHaveBeenCalledTimes(20_000)
      expect(setDecorations).toHaveBeenCalledTimes(initial)
      expect(split.setDecorations).toHaveBeenCalledTimes(initial)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it('repaints only touched alternating colors and initializes splits added during debounce', async () => {
    const { doc, split, useColorHighlight } = await setupOverview(1)

    contentChanges = [
      fromPartial({
        range: { isSingleLine: true, start: { line: 0 }, end: { line: 0 } },
        text: 'x',
      }),
    ]
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      expect(setDecorations).toHaveBeenCalledTimes(2)

      for (let index = 0; index < 40; index++) {
        doc.version++
        documentTextRef.value = `${doc.version % 10}${documentTextRef.value.slice(1)}`
      }

      expect(setDecorations).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(120)
      expect(setDecorations).toHaveBeenCalledTimes(3)
      expect(split.setDecorations).toHaveBeenCalledTimes(3)
      expect(setDecorations.mock.calls[2][0]).toBe(
        setDecorations.mock.calls[0][0],
      )
      const added = { ...split, setDecorations: vi.fn<typeof setDecorations>() }

      doc.version++
      documentTextRef.value = `${doc.version % 10}${documentTextRef.value.slice(1)}`
      visibleEditorsRef.value = [split, added]
      await vi.advanceTimersByTimeAsync(120)
      expect(added.setDecorations).toHaveBeenCalledTimes(2)
      expect(added.setDecorations.mock.calls[0][1]).toHaveLength(128)
      expect(added.setDecorations.mock.calls[1][1]).toHaveLength(128)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it('keeps sparse overview marks on the inline type without clearing it on edits', async () => {
    const { doc, useColorHighlight } = await setupDotEditor()

    configSnapshot.markRuler = true
    configSnapshot.enableColorPicker = false
    documentTextRef.value = '#abc\n\n'.repeat(300)
    doc.positionAt = offset => ({
      line: 2 * Math.floor(offset / 6),
      character: offset % 6,
    })
    asyncStrategy.mockResolvedValue(
      Array.from({ length: 300 }, (_, index) => ({
        start: index * 6,
        end: index * 6 + 4,
        color: 'rgb(170, 187, 204)',
      })),
    )
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      doc.version++
      documentTextRef.value += 'x'
      await vi.advanceTimersByTimeAsync(150)
      expect(setDecorations).toHaveBeenCalledTimes(2)
      expect(setDecorations.mock.calls[0]?.[1]).toHaveLength(300)
      expect(setDecorations.mock.calls[1]?.[1]).toHaveLength(300)
      expect(setDecorations.mock.calls[1]?.[0]).toBe(
        setDecorations.mock.calls[0]?.[0],
      )
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it('shares types and range conversion across splits until the last editor closes', async () => {
    const { doc, split, useColorHighlight } = await setupDotEditor()
    const positionAt = vi.spyOn(doc, 'positionAt')
    const first = { dispose: vi.fn<DisposeFn>() }
    const second = { dispose: vi.fn<DisposeFn>() }

    configSnapshot.enableColorPicker = false
    createTextEditorDecorationType
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second)
    documentTextRef.value = '#abc #def #abc'
    asyncStrategy.mockResolvedValue([
      { start: 0, end: 4, color: 'rgb(170, 187, 204)' },
      { start: 5, end: 9, color: 'rgb(221, 238, 255)' },
      { start: 10, end: 14, color: 'rgb(170, 187, 204)' },
    ])
    useColorHighlight()
    await flushPromises()

    expect(positionAt).toHaveBeenCalledTimes(6)
    expect(createTextEditorDecorationType).toHaveBeenCalledTimes(2)
    expect(setDecorations.mock.calls).toStrictEqual(
      split.setDecorations.mock.calls,
    )
    expect(setDecorations.mock.calls[0]?.[1]).toBe(
      split.setDecorations.mock.calls[0]?.[1],
    )
    visibleEditorsRef.value = [split]
    expect(first.dispose).not.toHaveBeenCalled()
    expect(second.dispose).not.toHaveBeenCalled()

    const replacement = {
      ...split,
      setDecorations: vi.fn<typeof setDecorations>(),
    }

    visibleEditorsRef.value = [split, replacement]
    expect(replacement.setDecorations.mock.calls).toStrictEqual(
      split.setDecorations.mock.calls,
    )
    expect(split.setDecorations).toHaveBeenCalledTimes(2)
    expect(createTextEditorDecorationType).toHaveBeenCalledTimes(2)
    visibleEditorsRef.value = []
    expect(first.dispose).toHaveBeenCalledOnce()
    expect(second.dispose).toHaveBeenCalledOnce()
  })

  it('clears every split before releasing the shared type when highlighting is disabled', async () => {
    const { split, useColorHighlight } = await setupDotEditor()
    const type = { dispose: vi.fn<DisposeFn>() }

    configSnapshot.enableColorPicker = false
    createTextEditorDecorationType.mockReturnValueOnce(type)
    asyncStrategy.mockResolvedValue([
      { start: 0, end: 4, color: 'rgb(170, 187, 204)' },
    ])
    useColorHighlight()
    await flushPromises()
    configSnapshot.enable = false
    triggerGetterWatchers()
    await flushPromises()
    expect(setDecorations).toHaveBeenLastCalledWith(type, [])
    expect(split.setDecorations).toHaveBeenLastCalledWith(type, [])
    expect(type.dispose).toHaveBeenCalledOnce()
    visibleEditorsRef.value = []
    expect(type.dispose).toHaveBeenCalledOnce()
  })

  it('refreshes native swatches when settings change the results without an edit', async () => {
    const { useColorHighlight, request, doc } = await setupDotEditor()
    const refresh = vi.fn<DisposeFn>()
    const hex = { start: 0, end: 4, color: 'rgb(170, 187, 204)' }
    const red = { start: 5, end: 8, color: 'rgb(255, 0, 0)' }

    documentTextRef.value = '#abc red'
    asyncStrategy
      .mockReturnValueOnce([hex])
      .mockReturnValueOnce([hex, red])
      .mockReturnValueOnce([hex, red])
      .mockReturnValueOnce([hex])
    useColorHighlight(undefined, refresh)
    await flushPromises()
    expect(refresh).not.toHaveBeenCalled()

    configSnapshot.matchWords = true
    triggerGetterWatchers()
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(1)
    await expect(request()).resolves.toHaveLength(2)

    configSnapshot.useARGB = true
    triggerGetterWatchers()
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(1)

    configSnapshot.matchWords = false
    triggerGetterWatchers()
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(2)
    await expect(request()).resolves.toHaveLength(1)
    expect(doc.version).toBe(1)
    visibleEditorsRef.value = []
  })

  it('shares one dense scan across splits, aggregate callbacks and subsequent picker requests', async () => {
    const { doc, split, request, refresh, useColorHighlight } =
      await setupDotEditor()
    const count = 12_000

    documentTextRef.value = '#abc '.repeat(count)
    asyncStrategy.mockResolvedValue(
      Array.from({ length: count }, (_, index) => ({
        start: index * 5,
        end: index * 5 + 4,
        color: 'rgb(170, 187, 204)',
      })),
    )
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      expect(asyncStrategy).toHaveBeenCalledTimes(1)
      expect(executeColors).toHaveBeenCalledTimes(1)
      expect(setDecorations.mock.calls[0]?.[1]).toHaveLength(9500)
      expect(split.setDecorations).toHaveBeenCalledTimes(1)
      const later = { ...split, setDecorations: vi.fn<typeof setDecorations>() }

      visibleEditorsRef.value = [split, later]
      expect(later.setDecorations).toHaveBeenCalledTimes(1)
      const results = await Promise.all(Array.from({ length: 20 }, request))

      expect(results[0]).toHaveLength(10_000)
      expect(results[19]).toBe(results[0])
      await vi.advanceTimersByTimeAsync(1000)
      expect(executeColors).toHaveBeenCalledTimes(2)
      expect(asyncStrategy).toHaveBeenCalledTimes(1)
      expect(doc.getText).toHaveBeenCalledTimes(1)
      expect(refresh).not.toHaveBeenCalled()
      expect(split.setDecorations).toHaveBeenCalledTimes(1)
      expect(later.setDecorations).toHaveBeenCalledTimes(1)
    } finally {
      visibleEditorsRef.value = []
      vi.useRealTimers()
    }
  })

  it('cancels superseded picker results and only scans the final edit across splits', async () => {
    const { doc, request, useColorHighlight } = await setupDotEditor()

    asyncStrategy.mockResolvedValue([
      { start: 0, end: 4, color: 'rgb(170, 187, 204)' },
    ])
    vi.useFakeTimers()

    try {
      useColorHighlight()
      await flushPromises()
      const requests = []

      for (let index = 0; index < 40; index++) {
        doc.version++
        documentTextRef.value = `#abc ${index}`
        requests.push(request())
        await vi.advanceTimersByTimeAsync(5)
      }

      expect(asyncStrategy).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(100)
      const results = await Promise.all(requests)

      expect(results.slice(0, -1).flat()).toHaveLength(0)
      expect(results.at(-1)).toHaveLength(1)
      expect(asyncStrategy).toHaveBeenCalledTimes(2)
      expect(executeColors).toHaveBeenCalledTimes(2)
      expect(doc.getText).toHaveBeenCalledTimes(2)
      visibleEditorsRef.value = []
      await vi.runAllTimersAsync()
      expect(executeColors).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('skips detector and host work for oversized documents, including picker requests', async () => {
    const { doc, request, useColorHighlight } = await setupDotEditor()

    documentTextRef.value = 'x'.repeat(1_000_001)
    useColorHighlight()
    await expect(request()).resolves.toStrictEqual([])
    expect(doc.getText).toHaveBeenCalledTimes(1)
    expect(asyncStrategy).not.toHaveBeenCalled()
    expect(executeColors).not.toHaveBeenCalled()
    visibleEditorsRef.value = []
  })
})

describe('useColorHighlight', () => {
  it.each(['background', 'foreground', 'outline', 'underline'])(
    'preserves %s with the picker enabled',
    async markerType => {
      setupTest()
      Object.assign(configSnapshot, {
        markerType,
        enableColorPicker: true,
        markRuler: false,
      })
      asyncStrategy.mockResolvedValue([
        { start: 0, end: 4, color: 'rgb(255, 0, 0)' },
      ])
      documentTextRef = createRef('#f00')
      visibleEditorsRef = createRef<unknown[]>([createEditor()])
      const { useColorHighlight } =
        await import('../../../src/features/highlight/use-color-highlight')

      useColorHighlight()
      await flushPromises()
      expect(setDecorations).toHaveBeenCalledWith(expect.anything(), [
        { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } },
      ])
    },
  )

  it.each(['before', 'after'])(
    'keeps read-only %s dots and ruler marks for the same color',
    async side => {
      setupTest()
      const markerType = `dot-${side}`

      Object.assign(configSnapshot, { markerType, enableColorPicker: true })
      const color = 'rgb(255, 0, 0)'

      asyncStrategy.mockResolvedValue([
        { start: 0, end: 4, color },
        { start: 5, end: 13, color, editMode: 'read-only' },
      ])
      documentTextRef = createRef('#f00 var(--x)')
      visibleEditorsRef = createRef<unknown[]>([createEditor()])
      const { useColorHighlight } =
        await import('../../../src/features/highlight/use-color-highlight')

      useColorHighlight()
      await flushPromises()
      expect(createTextEditorDecorationType).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          [side]: expect.anything() as unknown,
          overviewRulerColor: color,
        }),
      )
      expect(createTextEditorDecorationType).toHaveBeenNthCalledWith(2, {
        overviewRulerColor: color,
        overviewRulerLane: 2,
      })
      expect(setDecorations).toHaveBeenNthCalledWith(1, expect.anything(), [
        { start: { line: 0, character: 5 }, end: { line: 0, character: 13 } },
      ])
      expect(setDecorations).toHaveBeenNthCalledWith(2, expect.anything(), [
        { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } },
      ])

      configSnapshot.markRuler = false
      triggerGetterWatchers()
      await flushPromises()
      expect(setDecorations).toHaveBeenLastCalledWith(expect.anything(), [
        { start: { line: 0, character: 5 }, end: { line: 0, character: 13 } },
      ])

      configSnapshot.enableColorPicker = false
      triggerGetterWatchers()
      await flushPromises()
      expect(setDecorations).toHaveBeenLastCalledWith(expect.anything(), [
        expect.anything(),
        expect.anything(),
      ])
    },
  )

  it('does not apply async results after the editor is no longer visible', async () => {
    setupTest()
    const { promise, resolve } = Promise.withResolvers<ColorMatch[]>()

    asyncStrategy.mockReturnValue(promise)

    const editor = createEditor()

    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([editor])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    expect(asyncStrategy).toHaveBeenCalledTimes(1)

    visibleEditorsRef.value = []
    resolve([{ start: 14, end: 21, color: 'rgb(255, 0, 0)' }])
    await flushPromises()
    await flushPromises()
    await flushPromises()

    expect(createTextEditorDecorationType).not.toHaveBeenCalled()
    expect(setDecorations).not.toHaveBeenCalled()
  })

  it('discards async results from stale runs after text is cleared', async () => {
    setupTest()
    vi.useFakeTimers()

    const { promise, resolve } = Promise.withResolvers<ColorMatch[]>()

    asyncStrategy.mockReturnValue(promise)

    const editor = createEditor()

    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([editor])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    const strategyCalls = asyncStrategy.mock.calls

    expect(strategyCalls).toHaveLength(1)

    documentTextRef.value = ''
    await vi.advanceTimersByTimeAsync(100)

    resolve([{ start: 14, end: 21, color: 'rgb(255, 0, 0)' }])
    await vi.runAllTimersAsync()

    expect(createTextEditorDecorationType).not.toHaveBeenCalled()
    expect(setDecorations).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('cancels a pending strategy run when the document changes', async () => {
    setupTest()
    vi.useFakeTimers()
    const { promise, resolve } = Promise.withResolvers<ColorMatch[]>()
    const strategy = vi.fn<ColorDetector>(() => promise)

    strategyList = [strategy]

    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    const initialSignal = strategy.mock.calls[0]?.[1]?.signal

    expect(initialSignal?.isCancellationRequested).toBe(false)

    documentTextRef.value = '.box { color: #0000ff; }'
    await vi.advanceTimersByTimeAsync(100)

    expect(initialSignal?.isCancellationRequested).toBe(true)
    expect(strategy.mock.calls[1]?.[1]?.signal?.isCancellationRequested).toBe(
      false,
    )

    resolve([])
    await vi.runAllTimersAsync()
    vi.useRealTimers()
  })

  it('discards old results before debounce and rescans text restored during the delay', async () => {
    setupTest()
    vi.useFakeTimers()
    const pending = Promise.withResolvers<ColorMatch[]>()

    asyncStrategy.mockReturnValueOnce(pending.promise).mockResolvedValue([])
    documentTextRef = createRef('#ff0000')
    visibleEditorsRef = createRef<unknown[]>([createEditor()])
    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()

    documentTextRef.value = 'prefix #00ff00'
    pending.resolve([{ start: 0, end: 7, color: 'rgb(255, 0, 0)' }])
    await flushPromises()
    await flushPromises()
    expect(setDecorations).not.toHaveBeenCalled()

    documentTextRef.value = '#ff0000'
    await vi.advanceTimersByTimeAsync(100)
    expect(asyncStrategy).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('does not scan old text when configuration changes during debounce', async () => {
    setupTest()
    vi.useFakeTimers()
    asyncStrategy.mockResolvedValue([])
    documentTextRef = createRef('#ff0000')
    visibleEditorsRef = createRef<unknown[]>([createEditor()])
    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()

    documentTextRef.value = 'prefix #00ff00'
    configSnapshot.markerType = 'outline'
    triggerGetterWatchers()
    expect(asyncStrategy).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(100)
    expect(asyncStrategy).toHaveBeenCalledTimes(2)
    expect(asyncStrategy.mock.calls[1]?.[0]).toBe('prefix #00ff00')
    vi.useRealTimers()
  })

  it('bounds the number of decoration types created for one editor', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue(
      Array.from({ length: 257 }, (_, index) => ({
        start: index,
        end: index + 1,
        color: `rgb(${index % 256}, ${Math.floor(index / 256)}, 0)`,
      })),
    )
    documentTextRef = createRef('x'.repeat(257))
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()
    await flushPromises()

    expect(createTextEditorDecorationType).toHaveBeenCalledTimes(256)
  })

  it('applies successful strategy results when another strategy fails', async () => {
    setupTest()
    const failingStrategy = vi.fn<ColorDetector>(() => {
      throw new Error('detector failed')
    })
    const successfulStrategy = vi.fn<ColorDetector>(() => [
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
    ])

    strategyList = [failingStrategy, successfulStrategy]

    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { logger } = await import('../../../src/shared/logger')
    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()
    await flushPromises()
    await flushPromises()

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Color detector "'),
    )
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('failed: Error: detector failed'),
    )
    expect(setDecorations).toHaveBeenLastCalledWith(expect.anything(), [
      expect.anything(),
    ])
  })

  it('records the latest highlight statistics for the document', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
      { start: 31, end: 38, color: 'rgb(0, 0, 255)' },
      { start: 45, end: 52, color: 'rgb(255, 0, 0)' },
    ])

    documentTextRef = createRef(
      '.red { color: #ff0000; }\n.blue { color: #0000ff; }',
    )
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { getHighlightState } =
      await import('../../../src/features/highlight/state')
    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()
    await flushPromises()

    expect(getHighlightState('file:///tmp/example.css')).toStrictEqual({
      colorCount: 2,
      colors: ['rgb(255, 0, 0)', 'rgb(0, 0, 255)'],
      languageId: 'css',
      matchCount: 3,
      dotCount: 0,
      uri: 'file:///tmp/example.css',
    })
  })

  it('clears decorations when highlighting is disabled without editing text', async () => {
    setupTest()
    vi.useFakeTimers()
    asyncStrategy.mockResolvedValue([
      { start: 14, end: 21, color: 'rgb(255, 0, 0)' },
    ])

    const editor = createEditor()

    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([editor])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await vi.runAllTimersAsync()

    expect(setDecorations).toHaveBeenLastCalledWith(expect.anything(), [
      expect.anything(),
    ])

    configSnapshot.enable = false
    triggerGetterWatchers()
    await vi.runAllTimersAsync()

    expect(setDecorations).toHaveBeenLastCalledWith(expect.anything(), [])
    vi.useRealTimers()
  })

  it.each([
    ['background', '1px dashed #000000'],
    ['outline', '2px dashed rgb(45, 212, 191)'],
  ])(
    'refreshes %s when only the alpha byte changes',
    async (markerType, border) => {
      setupTest()
      configSnapshot.markerType = markerType
      configSnapshot.markRuler = false
      documentTextRef = createRef('#2dd4bfff')
      visibleEditorsRef = createRef<unknown[]>([createEditor()])
      const opaque = { dispose: vi.fn<DisposeFn>() }

      createTextEditorDecorationType.mockReturnValueOnce(opaque)
      asyncStrategy
        .mockResolvedValueOnce([
          { start: 0, end: 9, color: 'rgb(45, 212, 191)' },
        ])
        .mockResolvedValueOnce([
          { start: 0, end: 9, color: 'rgba(45, 212, 191, 0.502)' },
        ])
      const { useColorHighlight } =
        await import('../../../src/features/highlight/use-color-highlight')

      vi.useFakeTimers()

      try {
        useColorHighlight()
        await flushPromises()
        documentTextRef.value = '#2dd4bf80'
        await vi.advanceTimersByTimeAsync(100)
        await flushPromises()

        expect(opaque.dispose).toHaveBeenCalledTimes(1)
        expect(createTextEditorDecorationType).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({ border, borderRadius: '3px' }),
        )
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('replaces cached alpha markers when the same editor switches to outline', async () => {
    setupTest()
    const originalMarkers = Array.from({ length: 3 }, () => ({
      dispose: vi.fn<DisposeFn>(),
    }))

    for (const marker of originalMarkers) {
      createTextEditorDecorationType.mockReturnValueOnce(marker)
    }

    documentTextRef = createRef('#ff0000 #ff000080 #ff000000')
    visibleEditorsRef = createRef<unknown[]>([createEditor()])
    asyncStrategy.mockResolvedValue([
      { start: 0, end: 7, color: 'rgb(255, 0, 0)' },
      { start: 8, end: 17, color: 'rgba(255, 0, 0, 0.502)' },
      { start: 18, end: 27, color: 'rgba(255, 0, 0, 0)' },
    ])
    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()
    expect(createTextEditorDecorationType).toHaveBeenCalledTimes(3)

    configSnapshot.markerType = 'outline'
    triggerGetterWatchers()
    await flushPromises()

    expect(createTextEditorDecorationType).toHaveBeenCalledTimes(6)

    for (const stroke of ['solid', 'dashed', 'dotted']) {
      expect(createTextEditorDecorationType).toHaveBeenCalledWith(
        expect.objectContaining({
          border: `2px ${stroke} rgb(255, 0, 0)`,
          borderRadius: '3px',
        }),
      )
    }

    for (const marker of originalMarkers) {
      expect(marker.dispose).toHaveBeenCalledTimes(1)
    }
  })

  it('disposes decoration types for colors absent from the latest run', async () => {
    setupTest()
    vi.useFakeTimers()
    const redDecoration = { dispose: vi.fn<DisposeFn>() }
    const blueDecoration = { dispose: vi.fn<DisposeFn>() }

    createTextEditorDecorationType
      .mockReturnValueOnce(redDecoration)
      .mockReturnValueOnce(blueDecoration)
    asyncStrategy
      .mockResolvedValueOnce([{ start: 14, end: 21, color: 'rgb(255, 0, 0)' }])
      .mockResolvedValueOnce([{ start: 14, end: 21, color: 'rgb(0, 0, 255)' }])

    const editor = createEditor()

    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([editor])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()

    documentTextRef.value = '.box { color: #0000ff; }'
    await vi.advanceTimersByTimeAsync(100)
    await flushPromises()

    expect(redDecoration.dispose).toHaveBeenCalledTimes(1)
    expect(blueDecoration.dispose).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('does not serialize full document text into run signatures', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([])
    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([createEditor()])
    const stringifySpy = vi.spyOn(JSON, 'stringify')

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()

    expect(stringifySpy.mock.calls.some(([value]) => hasText(value))).toBe(
      false,
    )

    stringifySpy.mockRestore()
  })

  it('disposes document text watcher when editor is no longer visible', async () => {
    setupTest()
    const editor = createEditor()

    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([editor])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    expect(documentTextRef.watchers.size).toBe(1)

    visibleEditorsRef.value = []

    expect(documentTextRef.watchers.size).toBe(0)
  })

  it('rebinds decorations when a new editor replaces the same URI and column', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([
      { start: 0, end: 4, color: 'rgb(255, 0, 0)' },
    ])
    const first = createEditor()
    const replacement = {
      ...createEditor(),
      setDecorations: vi.fn<typeof setDecorations>(),
    }

    documentTextRef = createRef('#f00')
    visibleEditorsRef = createRef<unknown[]>([first])
    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()

    visibleEditorsRef.value = [replacement]
    await flushPromises()
    await flushPromises()

    expect(documentTextRef.watchers.size).toBe(1)
    expect(replacement.setDecorations).toHaveBeenCalledWith(expect.anything(), [
      expect.anything(),
    ])
  })

  it('registers only one extension deactivate handler', async () => {
    setupTest()
    const editor = createEditor()

    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([editor])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()

    expect(onDeactivateMock.mock.calls).toStrictEqual([[expect.any(Function)]])
  })

  it('passes CSS variable resolver settings to strategies', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([])
    documentTextRef = createRef('.box { color: var(--brand); }')
    configSnapshot.resolveCssVariablesAcrossFiles = true
    configSnapshot.cssVariablePaths = ['src/styles/tokens.css']
    configSnapshot.cssVariableTrustedSelectors = [':root', '[data-theme=light]']
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()

    await flushPromises()

    expect(asyncStrategy).toHaveBeenCalledWith(
      '.box { color: var(--brand); }',
      expect.objectContaining({
        resolveCssVariablesAcrossFiles: true,
        cssVariablePaths: ['src/styles/tokens.css'],
        cssVariableTrustedSelectors: [':root', '[data-theme=light]'],
      }),
    )
  })

  it('passes Tailwind theme settings to strategies and includes them in reruns', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([])
    documentTextRef = createRef('<div class="bg-brand"></div>')
    configSnapshot.tailwindColorMode = 'v4'
    configSnapshot.tailwindStylesheetPaths = ['src/theme.css']
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()

    expect(asyncStrategy).toHaveBeenLastCalledWith(
      '<div class="bg-brand"></div>',
      expect.objectContaining({
        tailwindColorMode: 'v4',
        tailwindStylesheetPaths: ['src/theme.css'],
      }),
    )

    configSnapshot.tailwindColorMode = 'v3'
    triggerGetterWatchers()
    await flushPromises()
    configSnapshot.tailwindStylesheetPaths = ['src/other.css']
    triggerGetterWatchers()
    await flushPromises()

    expect(asyncStrategy).toHaveBeenCalledTimes(3)
  })

  it('passes ANSI palette settings to strategies and includes them in reruns', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([])
    documentTextRef = createRef(String.raw`const red = '\x1b[31m'`)
    configSnapshot.matchAnsiEscapeCodes = true
    configSnapshot.ansiPalette = { red: '#ff0000' }
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()

    expect(asyncStrategy).toHaveBeenLastCalledWith(
      String.raw`const red = '\x1b[31m'`,
      expect.objectContaining({
        ansiPalette: { red: '#ff0000' },
      }),
    )

    configSnapshot.ansiPalette = { red: '#aa0000' }
    triggerGetterWatchers()
    await flushPromises()

    configSnapshot.matchAnsiEscapeCodes = false
    triggerGetterWatchers()
    await flushPromises()

    expect(asyncStrategy).toHaveBeenCalledTimes(3)
  })

  it('reads object settings through the reactive configuration accessor', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([])
    const ansiPalette = { red: '#ff0000' }

    configSnapshot.get = (key: string) => readPalette(key, ansiPalette)
    Object.defineProperty(configSnapshot, 'ansiPalette', {
      configurable: true,
      get() {
        throw new Error('nested configuration proxy must not be serialized')
      },
    })
    documentTextRef = createRef(String.raw`const red = '\x1b[31m'`)
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()

    expect(asyncStrategy).toHaveBeenCalledWith(
      String.raw`const red = '\x1b[31m'`,
      expect.objectContaining({ ansiPalette }),
    )
  })

  it('reruns unchanged documents when stylesheet dependencies change', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([])
    configSnapshot.resolveCssVariablesAcrossFiles = true
    documentTextRef = createRef('.box { color: var(--brand); }')
    visibleEditorsRef = createRef<unknown[]>([createEditor()])
    const dependencyRevision = createRef(0)

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    const useColorHighlightWithDependencies =
      fromPartial<(revision: TestRef<number>) => void>(useColorHighlight)

    useColorHighlightWithDependencies(dependencyRevision)
    await flushPromises()

    dependencyRevision.value++
    await flushPromises()

    expect(asyncStrategy).toHaveBeenCalledTimes(2)
  })

  it('passes design token settings to strategies', async () => {
    setupTest()
    asyncStrategy.mockResolvedValue([])
    documentTextRef = createRef('{ "brand": { "value": "#0ea5e9" } }')
    configSnapshot.designTokenJsonMode = 'all'
    configSnapshot.resolveDesignTokensAcrossFiles = true
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()

    await flushPromises()

    expect(asyncStrategy).toHaveBeenCalledWith(
      '{ "brand": { "value": "#0ea5e9" } }',
      expect.objectContaining({
        designTokenJsonMode: 'all',
        resolveDesignTokensAcrossFiles: true,
      }),
    )
  })

  it('skips strategy runs when document text exceeds the configured max file size', async () => {
    setupTest()
    configSnapshot.maxFileSize = 10
    configSnapshot.debug = true
    asyncStrategy.mockResolvedValue([])
    documentTextRef = createRef('.box { color: #ff0000; }')
    visibleEditorsRef = createRef<unknown[]>([createEditor()])

    const { logger } = await import('../../../src/shared/logger')
    const { useColorHighlight } =
      await import('../../../src/features/highlight/use-color-highlight')

    useColorHighlight()
    await flushPromises()

    expect(asyncStrategy).not.toHaveBeenCalled()
    expect(setDecorations).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('exceeds configured maxFileSize'),
    )
  })
})

function readPalette(key: string, ansiPalette: { red: string }) {
  return key === 'ansiPalette' ? ansiPalette : undefined
}

function hasText(value: unknown) {
  return (
    isPlainObject(value) &&
    'text' in value &&
    value.text === '.box { color: #ff0000; }'
  )
}
