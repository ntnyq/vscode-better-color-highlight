import { fromPartial } from '@total-typescript/shoehorn'
import { defineExtension, nextTick } from 'reactive-vscode'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as Vscode from 'vscode'
import type { ExtensionContext, TextDocument, TextEditor } from 'vscode'
import type { ColorDetector, ColorMatch } from '../../src/engine/detection'
import * as strategyRegistry from '../../src/engine/detection/registry'
import { useColorDependencyRevision } from '../../src/extension/color-dependency-revision'
import { config } from '../../src/extension/config'
import { visibleMatches } from '../../src/features/color-provider/visible-scan'
import { useColorHighlight } from '../../src/features/highlight/use-color-highlight'
import type * as LoggerModule from '../../src/shared/logger'

const harness = vi.hoisted(() => {
  const documentListeners = new Set<
    (event: { document: TextDocument; contentChanges: unknown[] }) => void
  >()
  const configurationListeners = new Set<
    (event: Vscode.ConfigurationChangeEvent) => void
  >()
  const editorListeners = new Set<(editors: TextEditor[]) => void>()
  const watchers: {
    pattern: unknown
    dispose: ReturnType<typeof vi.fn>
    change: (uri: { path: string }) => void
  }[] = []

  return {
    configurationListeners,
    documentListeners,
    editorListeners,
    watchers,
  }
})

const overviewRulerLane = vi.hoisted(() => ({
  Center: 2,
}))

vi.mock(import('vscode'), () =>
  fromPartial<typeof Vscode>({
    OverviewRulerLane: overviewRulerLane,
    ColorThemeKind: {},
    EventEmitter: vi.fn<typeof Vscode.EventEmitter>(),
    Uri: {
      file(path: string) {
        return {
          path,
        }
      },
    },
    chat: {},
    commands: {},
    debug: {},
    env: {},
    extensions: {
      onDidChange() {
        return {
          dispose: vi.fn<() => void>(),
        }
      },
    },
    l10n: {},
    lm: {},
    tasks: {},
    Range: vi.fn<typeof Vscode.Range>(),
    RelativePattern: class {
      public readonly base: string
      public readonly pattern: string
      public constructor(base: string, pattern: string) {
        this.base = base
        this.pattern = pattern
      }
    },
    window: {
      state: { focused: true },
      onDidChangeWindowState() {
        return {
          dispose: vi.fn<() => void>(),
        }
      },
      onDidChangeActiveTextEditor() {
        return {
          dispose: vi.fn<() => void>(),
        }
      },
      visibleTextEditors: [],
      onDidChangeVisibleTextEditors(listener: (editors: TextEditor[]) => void) {
        harness.editorListeners.add(listener)

        return {
          dispose: () => harness.editorListeners.delete(listener),
        }
      },
    },
    workspace: {
      isTrusted: true,
      getConfiguration() {
        return {
          get: (_key: string, fallback: unknown) => fallback,
        }
      },
      onDidChangeConfiguration(
        listener: (event: Vscode.ConfigurationChangeEvent) => void,
      ) {
        harness.configurationListeners.add(listener)

        return {
          dispose: () => harness.configurationListeners.delete(listener),
        }
      },
      onDidGrantWorkspaceTrust() {
        return {
          dispose: () => {},
        }
      },
      onDidOpenTextDocument: vi.fn<
        (listener: (document: Vscode.TextDocument) => void) => Vscode.Disposable
      >(() =>
        fromPartial({
          dispose: vi.fn<() => void>(),
        }),
      ),
      onDidCloseTextDocument: vi.fn<
        (listener: (document: Vscode.TextDocument) => void) => Vscode.Disposable
      >(() =>
        fromPartial({
          dispose: vi.fn<() => void>(),
        }),
      ),
      onDidChangeTextDocument(
        listener: (event: {
          document: TextDocument
          contentChanges: unknown[]
        }) => void,
      ) {
        harness.documentListeners.add(listener)

        return {
          dispose: () => harness.documentListeners.delete(listener),
        }
      },
      createFileSystemWatcher(pattern: unknown) {
        const watcher = {
          pattern,
          dispose: vi.fn<() => void>(),
          change: (_uri: { path: string }) => {},
        }

        harness.watchers.push(watcher)

        return {
          dispose: watcher.dispose,
          onDidChange(listener: typeof watcher.change) {
            watcher.change = listener

            return {
              dispose: vi.fn<() => void>(),
            }
          },
          onDidCreate() {
            return {
              dispose: vi.fn<() => void>(),
            }
          },
          onDidDelete() {
            return {
              dispose: vi.fn<() => void>(),
            }
          },
        }
      },
    },
  }),
)

vi.mock(import('../../src/extension/config'), async () => {
  const { reactive } = await import('reactive-vscode')

  return {
    config: fromPartial(
      reactive({
        enable: false,
        debug: false,
        languages: ['*'],
        resolveCssVariablesAcrossFiles: true,
        resolveScssVariablesAcrossFiles: false,
        resolveDesignTokensAcrossFiles: false,
        cssVariablePaths: ['/shared/a.css'],
        scssLoadPaths: [],
        tailwindStylesheetPaths: [],
      }),
    ),
  }
})

vi.mock(import('../../src/shared/logger'), () =>
  fromPartial<typeof LoggerModule>({
    logger: { error: vi.fn<() => void>(), info: vi.fn<() => void>() },
  }),
)

const deactivators: (() => Promise<void>)[] = []

describe('color tracking lifecycle with real reactive scopes', () => {
  afterEach(async () => {
    for (const deactivate of deactivators.splice(0)) {
      await deactivate()
    }

    config.enable = false
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('cancels stale scans and releases listeners with real reactive watchers', async () => {
    vi.useFakeTimers()
    config.enable = true
    const pending = Promise.withResolvers<ColorMatch[]>()
    const detector = vi
      .fn<ColorDetector>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue([])

    vi.spyOn(strategyRegistry, 'getStrategies').mockReturnValue([detector])
    const extension = defineExtension(() => useColorHighlight())

    deactivators.push(extension.deactivate)
    extension.activate(fromPartial<ExtensionContext>({}))
    let text = '#ff0000'
    const readText = vi.fn<() => string>(() => text)
    const setDecorations = vi.fn<() => void>()
    const editor = fromPartial<TextEditor>({
      document: {
        getText: readText,
        languageId: 'css',
        uri: {
          scheme: 'file',
          fsPath: '/tmp/pending.css',
          toString: () => 'file:///tmp/pending.css',
        },
      },
      setDecorations,
    })

    for (const listener of harness.editorListeners) {
      listener([editor])
    }

    await nextTick()
    expect(detector).toHaveBeenCalledTimes(1)
    const signal = detector.mock.calls[0]?.[1]?.signal

    for (const listener of harness.documentListeners) {
      listener({ document: editor.document, contentChanges: [] })
    }

    await vi.advanceTimersByTimeAsync(101)
    expect(readText).toHaveBeenCalledTimes(1)
    expect(signal?.isCancellationRequested).toBe(false)

    text = 'prefix #00ff00'

    for (const listener of harness.documentListeners) {
      listener({ document: editor.document, contentChanges: [{}] })
    }

    expect(signal?.isCancellationRequested).toBe(true)
    pending.resolve([{ start: 0, end: 7, color: 'rgb(255, 0, 0)' }])
    await vi.advanceTimersByTimeAsync(0)
    expect(setDecorations).not.toHaveBeenCalled()

    text = '#ff0000'

    for (const listener of harness.documentListeners) {
      listener({ document: editor.document, contentChanges: [{}] })
    }

    await vi.advanceTimersByTimeAsync(99)
    expect(readText).toHaveBeenCalledTimes(1)
    expect(detector).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(detector).toHaveBeenCalledTimes(2)
    expect(readText).toHaveBeenCalledTimes(2)
    expect(detector.mock.calls[1]?.[0]).toBe('#ff0000')

    for (const listener of harness.editorListeners) {
      listener([])
    }

    await nextTick()
    const baseline = harness.documentListeners.size

    await verifySplitCleanup()

    for (const listener of harness.editorListeners) {
      listener([editor])
    }

    await nextTick()
    await extension.deactivate()
    expect(harness.documentListeners.size).toBe(baseline)
  })

  it('rebuilds external watchers after paths or feature flags change', async () => {
    vi.useFakeTimers()
    const revision = useColorDependencyRevision()

    deactivators.push(defineExtension(() => {}).deactivate)
    const oldWatchers = [...harness.watchers]

    expect(oldWatchers.at(-1)?.pattern).toMatchObject({
      base: { path: '/shared' },
      pattern: 'a.css',
    })

    config.cssVariablePaths = ['/shared/b.css']
    await nextTick()
    expect(
      oldWatchers.every(watcher => watcher.dispose.mock.calls.length === 1),
    ).toBe(true)
    const cssWatcher = harness.watchers.at(-1)

    expect(cssWatcher?.pattern).toMatchObject({
      base: { path: '/shared' },
      pattern: 'b.css',
    })
    cssWatcher?.change({ path: '/shared/b.css' })
    await vi.advanceTimersByTimeAsync(100)
    expect(revision.value).toBe(1)

    config.scssLoadPaths = ['/shared/sass']
    config.resolveScssVariablesAcrossFiles = true
    await nextTick()
    expect(harness.watchers.at(-2)?.pattern).toMatchObject({
      base: { path: '/shared/sass' },
    })
    config.tailwindStylesheetPaths = ['/themes/a.css']
    config.tailwindStylesheetPaths = ['/themes/b.css']
    await nextTick()
    expect(harness.watchers.at(-1)?.pattern).toMatchObject({
      base: { path: '/themes' },
      pattern: 'b.css',
    })

    config.resolveCssVariablesAcrossFiles = false
    config.resolveScssVariablesAcrossFiles = false
    config.tailwindStylesheetPaths = []
    await nextTick()
    expect(
      harness.watchers.every(
        watcher => watcher.dispose.mock.calls.length === 1,
      ),
    ).toBe(true)
  })
})

/** Exercise repeated split lifecycles in the same activated extension. */
async function verifySplitCleanup() {
  const baseline = [
    harness.documentListeners.size,
    harness.configurationListeners.size,
    vi.getTimerCount(),
  ]

  const show = async (editors: TextEditor[]) => {
    for (const listener of harness.editorListeners) {
      listener(editors)
    }

    await nextTick()
  }

  for (let i = 0; i < 10; i++) {
    const document = fromPartial<TextDocument>({
      languageId: 'plaintext',
      version: 1,
      getText: () => '#abc',
      uri: {
        scheme: 'file',
        fsPath: '/tmp/split.txt',
        toString: () => 'file:///tmp/split.txt',
      },
    })
    const first = fromPartial<TextEditor>({ document })
    const second = fromPartial<TextEditor>({ document })

    await show([first, second])
    await vi.advanceTimersByTimeAsync(110)
    expect(harness.documentListeners.size).toBe(baseline[0] + 1)
    expect(harness.configurationListeners.size).toBe(baseline[1] + 1)
    await show([second])
    expect(visibleMatches(document)).toBeDefined()

    for (const listener of harness.documentListeners) {
      listener({ document, contentChanges: [{}] })
    }

    const pending = visibleMatches(document)

    expect(pending).toBeDefined()
    await show([])
    expect(visibleMatches(document)).toBeUndefined()
    await expect(pending).resolves.toStrictEqual([])
    expect([
      harness.documentListeners.size,
      harness.configurationListeners.size,
      vi.getTimerCount(),
    ]).toStrictEqual(baseline)
  }
}
