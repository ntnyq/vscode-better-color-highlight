import { isFunction, isPlainObject } from '@ntnyq/utils'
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
    if (options?.immediate) {
      watcher()
    }

    return () => {
      getterWatchers.delete(watcher)
    }
  }

  source.watchers.add(listener)
  if (options?.immediate) {
    listener(source.value)
  }

  return () => {
    source.watchers.delete(listener)
  }
}

vi.mock(
  import('vscode'),
  () =>
    ({
      Range: class Range {
        public readonly start: unknown

        public readonly end: unknown

        public constructor(start: unknown, end: unknown) {
          this.start = start
          this.end = end
        }
      },
      window: {
        createTextEditorDecorationType,
      },
      workspace: {
        isTrusted: true,
      },
    }) as unknown as Partial<typeof Vscode>,
)

vi.mock(
  import('reactive-vscode'),
  () =>
    ({
      effectScope: () => ({ run: (fn: () => void) => fn(), stop: () => {} }),
      defineConfig: vi.fn<() => Record<string, unknown>>(() => configSnapshot),
      onDeactivate: onDeactivateMock,
      ref: createRef,
      useDocumentText: vi.fn<() => TestRef<string>>(() => documentTextRef),
      useVisibleTextEditors: vi.fn<() => TestRef<unknown[]>>(
        () => visibleEditorsRef,
      ),
      watch: vi.fn<typeof watchRef>(watchRef),
    }) as unknown as Partial<typeof ReactiveVscode>,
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

vi.mock(
  import('../../../src/shared/logger'),
  () =>
    ({
      logger: {
        error: vi.fn<LoggerFn>(),
        info: vi.fn<LoggerFn>(),
      },
    }) as unknown as Partial<typeof LoggerModule>,
)

/**
 * Create a minimal document fixture for URI-scheme filtering.
 */
function createDocument(scheme: string) {
  return {
    uri: {
      scheme,
    },
  } as Parameters<typeof shouldTrackDocument>[0]
}

/**
 * Create a CSS editor fixture with mocked decoration support.
 */
function createEditor() {
  return {
    document: {
      languageId: 'css',
      uri: {
        fsPath: '/tmp/example.css',
        scheme: 'file',
        toString: () => 'file:///tmp/example.css',
      },
      positionAt: (offset: number) => ({ offset }),
    },
    setDecorations,
    viewColumn: 1,
  }
}

/**
 * Reset highlight mocks, watchers, configuration, and detector state.
 */
function setupTest() {
  vi.clearAllMocks()
  vi.resetModules()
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
async function flushPromises() {
  await Promise.resolve()
  await Promise.resolve()
}

describe(shouldTrackDocument, () => {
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

describe('useColorHighlight', () => {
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

    expect(
      stringifySpy.mock.calls.some(
        ([value]) =>
          isPlainObject(value) &&
          'text' in value &&
          value.text === '.box { color: #ff0000; }',
      ),
    ).toBe(false)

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
    configSnapshot.get = (key: string) =>
      key === 'ansiPalette' ? ansiPalette : undefined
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

    const useColorHighlightWithDependencies = useColorHighlight as unknown as (
      revision: TestRef<number>,
    ) => void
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
