import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Vscode from 'vscode'

type CommandHandler = (...args: unknown[]) => unknown
interface MockRange {
  readonly end: { offset: number; character?: number; line?: number }
  readonly start: { offset: number; character?: number; line?: number }
}

const registeredCommands = new Map<string, CommandHandler>()
const updateConfig = vi.fn<(key: string, value: unknown) => unknown>()
const writeText = vi.fn<(value: string) => Promise<void>>()
const showInformationMessage = vi.fn<(message: string) => unknown>()
const showWarningMessage = vi.fn<(message: string) => unknown>()
const executeCommand =
  vi.fn<(command: string, ...args: unknown[]) => Promise<unknown>>()
const revealRange = vi.fn<(range: unknown) => void>()
const shownEditor = { revealRange, selection: undefined as unknown }
const showTextDocument = vi.fn<() => Promise<typeof shownEditor>>()
const updateWorkspaceConfig =
  vi.fn<(key: string, value: unknown, target: unknown) => Promise<void>>()
let sourceText = '.box { color: #ff0000; }'
const getText = vi.fn<(range?: MockRange) => string>(range => {
  if (!range) {
    return sourceText
  }

  return sourceText.slice(range.start.offset, range.end.offset)
})
const replace = vi.fn<(range: unknown, value: string) => void>()

const edit = vi.fn<
  (callback: (builder: { replace: typeof replace }) => void) => boolean
>(callback => {
  callback({ replace })

  return true
})
const activeTextEditor = {
  document: {
    getText,
    languageId: 'css',
    offsetAt: () => 16,
    positionAt(offset: number) {
      return {
        character: offset,
        line: 0,
        offset,
      }
    },
    uri: {
      toString: () => 'file:///tmp/example.css',
    },
    version: 4,
  },
  edit,
  selection: {
    active: {},
  },
}

const configSnapshot = {
  enable: true,
  enableHover: true,
  languages: ['*'],
  matchWords: false,
  namedColorMatchMode: 'context',
  resolveScssVariablesAcrossFiles: false,
  scssLoadPaths: [],
  resolveCssVariablesAcrossFiles: false,
  cssVariablePaths: [],
  cssVariableTrustedSelectors: [':root', 'html', 'body', ':host'],
  maxFileSize: 1_000_000,
  designTokenJsonMode: 'token-values',
  useARGB: false,
  matchRgbWithNoFunction: false,
  rgbWithNoFunctionLanguages: ['*'],
  matchHslWithNoFunction: false,
  hslWithNoFunctionLanguages: ['*'],
  markerType: 'background',
  markRuler: true,
  debug: false,
}

vi.mock('reactive-vscode', () => ({
  defineConfig: vi.fn<
    () => typeof configSnapshot & {
      update: typeof updateConfig
    }
  >(() => ({
    ...configSnapshot,
    update: updateConfig,
  })),
  defineLogger: vi.fn<
    () => {
      error: ReturnType<typeof vi.fn<(message: string) => void>>
      info: ReturnType<typeof vi.fn<(message: string) => void>>
    }
  >(() => ({
    error: vi.fn<(message: string) => void>(),
    info: vi.fn<(message: string) => void>(),
  })),
  useCommand: vi.fn<(command: string, handler: CommandHandler) => void>(
    (command, handler) => {
      registeredCommands.set(command, handler)
    },
  ),
}))

vi.mock('vscode', () => ({
  env: {
    clipboard: {
      writeText,
    },
  },
  commands: { executeCommand },
  ConfigurationTarget: { Workspace: 2 },
  ProgressLocation: { Notification: 15 },
  QuickInputButtons: { Back: {} },
  Selection: class {
    public readonly end: unknown
    public readonly start: unknown
    public constructor(start: unknown, end: unknown) {
      this.start = start
      this.end = end
    }
  },
  ThemeIcon: class {
    public readonly id: string
    public constructor(id: string) {
      this.id = id
    }
  },
  Uri: {
    parse(value: string) {
      return {
        toString: () => value,
      }
    },
  },
  window: {
    activeTextEditor,
    showInformationMessage,
    showTextDocument,
    showWarningMessage,
  },
  Range: class {
    public readonly end: { offset: number; character?: number; line?: number }
    public readonly start: { offset: number; character?: number; line?: number }

    public constructor(
      start: { offset: number } | number,
      end: { offset: number } | number,
      endLine?: number,
      endCharacter?: number,
    ) {
      if (
        typeof start === 'number' &&
        typeof end === 'number' &&
        endCharacter !== undefined
      ) {
        this.start = { character: end, line: start, offset: end }
        this.end = {
          character: endCharacter,
          line: endLine,
          offset: endCharacter,
        }
      } else if (typeof start === 'object' && typeof end === 'object') {
        this.start = start
        this.end = end
      } else {
        throw new Error('Invalid range')
      }
    }
  },
  workspace: {
    getConfiguration() {
      return {
        update: updateWorkspaceConfig,
      }
    },
    isTrusted: true,
    openTextDocument: vi.fn<() => Promise<typeof activeTextEditor.document>>(
      () => Promise.resolve(activeTextEditor.document),
    ),
  },
}))

describe('useCommands', () => {
  beforeEach(() => {
    sourceText = '.box { color: #ff0000; }'
    activeTextEditor.document.languageId = 'css'
    configSnapshot.enableHover = true
    configSnapshot.useARGB = false
  })

  it.each([
    ['0xFF0000', false, '0xFF0000E6'],
    ['0Xff0000', false, '0Xff0000e6'],
    ['0xFF0000', true, '0xE6FF0000'],
  ])(
    'preserves numeric source %s when adjusting alpha (ARGB %s)',
    async (originalText, useARGB, expected) => {
      vi.resetModules()
      registeredCommands.clear()
      edit.mockClear()
      replace.mockClear()
      configSnapshot.useARGB = useARGB
      sourceText = originalText
      const { useCommands } = await import('../../src/extension/commands')

      useCommands()
      await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
        delta: -0.1,
        originalColor: 'rgb(255, 0, 0)',
        originalText,
        range: { start: 0, end: originalText.length },
        uri: 'file:///tmp/example.css',
      })
      expect(replace).toHaveBeenCalledWith(expect.any(Object), expected)
    },
  )

  it('registers the workspace palette and contrast commands', async () => {
    vi.resetModules()
    registeredCommands.clear()

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()

    expect(registeredCommands.has('color-highlight.showWorkspacePalette')).toBe(
      true,
    )
    expect(registeredCommands.has('color-highlight.checkColorContrast')).toBe(
      true,
    )
    expect(
      registeredCommands.has('color-highlight.internal.checkContrastPair'),
    ).toBe(true)
    expect(
      registeredCommands.has(
        'color-highlight.internal.disableContrastDiagnostics',
      ),
    ).toBe(true)
  })

  it('validates URI, version, range, and source text before diagnostic actions', async () => {
    vi.resetModules()
    registeredCommands.clear()
    executeCommand.mockClear()
    revealRange.mockClear()
    showTextDocument.mockClear()
    showTextDocument.mockResolvedValue(shownEditor)
    showWarningMessage.mockClear()
    sourceText = '.box { color: #777; background: #fff; }'
    const { contrastDiagnosticStore } =
      await import('../../src/features/contrast/diagnostics')
    const { Range } = await import('vscode')

    contrastDiagnosticStore.set(activeTextEditor.document.uri, 4, [
      {
        diagnostic: fromPartial<Vscode.Diagnostic>({
          range: new Range(
            fromPartial<Vscode.Position>(
              activeTextEditor.document.positionAt(14),
            ),
            fromPartial<Vscode.Position>(
              activeTextEditor.document.positionAt(18),
            ),
          ),
        }),
        pair: {
          background: {
            color: 'rgb(255, 255, 255)',
            originalText: '#fff',
            range: { start: 32, end: 36 },
          },
          contextKey: 'rule:0',
          foreground: {
            color: 'rgb(119, 119, 119)',
            originalText: '#777',
            range: { start: 14, end: 18 },
          },
          variantKey: '',
        },
      },
    ])
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()

    await registeredCommands.get(
      'color-highlight.internal.checkContrastPair',
    )?.({
      range: {
        end: { character: 18, line: 0 },
        start: { character: 14, line: 0 },
      },
      uri: 'file:///tmp/example.css',
      version: 4,
    })

    expect(executeCommand).toHaveBeenCalledWith(
      'color-highlight.checkColorContrast',
      expect.objectContaining({
        background: expect.objectContaining({
          color: 'rgb(255, 255, 255)',
        }) as unknown,
        foreground: expect.objectContaining({
          color: 'rgb(119, 119, 119)',
        }) as unknown,
      }),
    )
    const validPayload = {
      range: {
        end: { character: 18, line: 0 },
        start: { character: 14, line: 0 },
      },
      uri: 'file:///tmp/example.css',
      version: 4,
    }

    await registeredCommands.get(
      'color-highlight.internal.revealContrastForeground',
    )?.(validPayload)
    await registeredCommands.get(
      'color-highlight.internal.revealContrastBackground',
    )?.(validPayload)
    expect(showTextDocument).toHaveBeenCalledTimes(2)
    expect(revealRange).toHaveBeenCalledTimes(2)

    await registeredCommands.get(
      'color-highlight.internal.checkContrastPair',
    )?.({ ...validPayload, uri: 'file:///tmp/other.css' })
    await registeredCommands.get(
      'color-highlight.internal.checkContrastPair',
    )?.({ ...validPayload, version: 5 })
    await registeredCommands.get(
      'color-highlight.internal.checkContrastPair',
    )?.({
      ...validPayload,
      range: {
        end: { character: 19, line: 0 },
        start: { character: 15, line: 0 },
      },
    })
    expect(showWarningMessage).toHaveBeenCalledTimes(3)

    sourceText = '.box { color: #000; background: #fff; }'
    await registeredCommands.get(
      'color-highlight.internal.checkContrastPair',
    )?.({
      range: {
        end: { character: 18, line: 0 },
        start: { character: 14, line: 0 },
      },
      uri: 'file:///tmp/example.css',
      version: 4,
    })
    expect(showWarningMessage).toHaveBeenCalledWith(
      'These color diagnostics are no longer current.',
    )
    expect(showWarningMessage).toHaveBeenCalledTimes(4)
  })

  it('disables validated diagnostics only at workspace scope', async () => {
    vi.resetModules()
    registeredCommands.clear()
    updateWorkspaceConfig.mockClear()
    sourceText = '.box { color: #777; background: #fff; }'
    const { contrastDiagnosticStore } =
      await import('../../src/features/contrast/diagnostics')
    const { Range } = await import('vscode')

    contrastDiagnosticStore.set(activeTextEditor.document.uri, 4, [
      {
        diagnostic: fromPartial<Vscode.Diagnostic>({
          range: new Range(
            fromPartial<Vscode.Position>(
              activeTextEditor.document.positionAt(14),
            ),
            fromPartial<Vscode.Position>(
              activeTextEditor.document.positionAt(18),
            ),
          ),
        }),
        pair: {
          background: {
            color: 'rgb(255, 255, 255)',
            originalText: '#fff',
            range: { start: 32, end: 36 },
          },
          contextKey: 'rule:0',
          foreground: {
            color: 'rgb(119, 119, 119)',
            originalText: '#777',
            range: { start: 14, end: 18 },
          },
          variantKey: '',
        },
      },
    ])
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()

    await registeredCommands.get(
      'color-highlight.internal.disableContrastDiagnostics',
    )?.({
      range: {
        end: { character: 18, line: 0 },
        start: { character: 14, line: 0 },
      },
      uri: 'file:///tmp/example.css',
      version: 4,
    })

    expect(updateWorkspaceConfig).toHaveBeenCalledWith(
      'enableContrastDiagnostics',
      false,
      2,
    )
  })

  it('returns configuration update promises from enable commands', async () => {
    vi.resetModules()
    registeredCommands.clear()
    const updatePromise = Promise.resolve()

    updateConfig.mockReturnValue(updatePromise)

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    const result = registeredCommands.get('color-highlight.enable')?.()

    expect(result).toBe(updatePromise)
  })

  it('copies hover-provided color values to the clipboard', async () => {
    vi.resetModules()
    registeredCommands.clear()
    writeText.mockClear()
    writeText.mockResolvedValue()

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.copyColorAsHex')?.('#ff0000')

    expect(writeText).toHaveBeenCalledWith('#ff0000')
    expect(showInformationMessage).toHaveBeenCalledWith('Copied #ff0000')
  })

  it.each([true, false])(
    'copies the active editor color with enableHover=%s and no hover argument',
    async enableHover => {
      configSnapshot.enableHover = enableHover
      vi.resetModules()
      registeredCommands.clear()
      writeText.mockClear()
      writeText.mockResolvedValue()

      const { useCommands } = await import('../../src/extension/commands')

      useCommands()
      await registeredCommands.get('color-highlight.copyColorAsRgb')?.()

      expect(writeText).toHaveBeenCalledWith('rgb(255, 0, 0)')
    },
  )

  it('replaces the active editor color range when original text matches', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = '.box { color: #ff0000; }'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.replaceColorAsRgb')?.({
      originalText: '#ff0000',
      range: { start: 14, end: 21 },
      uri: 'file:///tmp/example.css',
      value: 'rgb(255, 0, 0)',
    })

    expect(replace).toHaveBeenCalledWith(expect.any(Object), 'rgb(255, 0, 0)')
  })

  it('rejects CSS function replacements for numeric literals', async () => {
    vi.resetModules()
    replace.mockClear()
    sourceText = '0xFF0000'
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.replaceColorAsRgb')?.({
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
      value: 'rgb(255, 0, 0)',
    })
    expect(replace).not.toHaveBeenCalled()
  })

  it('rejects edits with malformed offsets, source lengths, or alpha deltas', async () => {
    vi.resetModules()
    replace.mockClear()
    sourceText = '#f00'
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    const payload = {
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
      value: '#00f',
    }
    const replaceColor = registeredCommands.get(
      'color-highlight.replaceColorAsHex',
    )

    await replaceColor?.({ ...payload, range: { start: 0.1, end: 4.1 } })
    await replaceColor?.({
      ...payload,
      originalText: '',
      range: { start: 0, end: 0 },
    })
    await replaceColor?.({ ...payload, range: { start: 0, end: 5 } })
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      ...payload,
      originalColor: 'rgb(255, 0, 0)',
      delta: Number.NaN,
    })
    expect(replace).not.toHaveBeenCalled()
  })

  it.each([
    'rgb(calc(64 + 64) max(16, 32) clamp(0, 64, 255))',
    'rgb(from red min(r, 128) max(g, 32) clamp(0, calc(b + 64), 255))',
  ])(
    'replaces a full CSS math expression from a hover action: %s',
    async originalText => {
      vi.resetModules()
      registeredCommands.clear()
      replace.mockClear()
      const prefix = '/* 🎨 */ .box { color: '

      sourceText = `${prefix}${originalText}; }`
      const { useCommands } = await import('../../src/extension/commands')

      useCommands()

      const payload = {
        originalText,
        range: {
          start: prefix.length,
          end: prefix.length + originalText.length,
        },
        uri: 'file:///tmp/example.css',
        value: '#802040',
      }

      await registeredCommands.get('color-highlight.replaceColorAsHex')?.(
        payload,
      )

      expect(replace).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          start: expect.objectContaining({ offset: prefix.length }) as unknown,
          end: expect.objectContaining({
            offset: prefix.length + originalText.length,
          }) as unknown,
        }),
        '#802040',
      )

      sourceText = `${prefix}#802040; }`
      replace.mockClear()
      await registeredCommands.get('color-highlight.replaceColorAsHex')?.(
        payload,
      )
      expect(replace).not.toHaveBeenCalled()
    },
  )

  it.each([
    {
      originalText:
        'rgb(calc(64 + 64) max(16, 32) clamp(0, 64, 255) / min(.5, 1))',
      originalColor: 'rgba(128, 32, 64, 0.5)',
      expected: 'rgba(128, 32, 64, 0.4)',
    },
    {
      originalText:
        'hsl(calc(120 + 60) max(50%, 100%) min(50%, 75%) / calc(1 / 2))',
      originalColor: 'rgba(0, 255, 255, 0.5)',
      expected: 'hsl(180 100% 50% / 0.4)',
    },
    {
      originalText: 'color(srgb calc(1 / 2) 0 0 / clamp(0, .5, 1))',
      originalColor: 'rgba(128, 0, 0, 0.5)',
      expected: 'rgba(128, 0, 0, 0.4)',
    },
    {
      originalText:
        'rgb(from red min(r, 128) max(g, 32) clamp(0, calc(b + 64), 255) / .5)',
      originalColor: 'rgba(128, 32, 64, 0.5)',
      expected: 'rgba(128, 32, 64, 0.4)',
    },
    {
      originalText: 'alpha(from red / clamp(0, min(alpha, .5), 1))',
      originalColor: 'rgba(255, 0, 0, 0.5)',
      expected: 'rgba(255, 0, 0, 0.4)',
    },
    {
      originalText:
        'hsl(from red clamp(0, h, 360) max(s, 100) min(l, 50) / .5)',
      originalColor: 'rgba(255, 0, 0, 0.5)',
      expected: 'hsl(0 100% 50% / 0.4)',
    },
  ])(
    'replaces the complete CSS math expression when adjusting alpha: $originalText',
    async ({ originalText, originalColor, expected }) => {
      vi.resetModules()
      registeredCommands.clear()
      replace.mockClear()
      const prefix = '/* 🎨 */ .box { color: '

      sourceText = `${prefix}${originalText}; }`
      const { useCommands } = await import('../../src/extension/commands')

      useCommands()
      const payload = {
        delta: -0.1,
        originalColor,
        originalText,
        range: {
          start: prefix.length,
          end: prefix.length + originalText.length,
        },
        uri: 'file:///tmp/example.css',
      }

      await registeredCommands.get('color-highlight.adjustColorAlpha')?.(
        payload,
      )

      expect(replace).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          start: expect.objectContaining({ offset: prefix.length }) as unknown,
          end: expect.objectContaining({
            offset: prefix.length + originalText.length,
          }) as unknown,
        }),
        expected,
      )

      sourceText = `${prefix}${expected}; }`
      replace.mockClear()
      await registeredCommands.get('color-highlight.adjustColorAlpha')?.(
        payload,
      )
      expect(replace).not.toHaveBeenCalled()
    },
  )

  it('does not replace a range from a different document', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = '.box { color: #ff0000; }'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.replaceColorAsRgb')?.({
      originalText: '#ff0000',
      range: { start: 14, end: 21 },
      uri: 'file:///tmp/other.css',
      value: 'rgb(255, 0, 0)',
    })

    expect(replace).not.toHaveBeenCalled()
  })

  it('does not replace a stale active editor range', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = '.box { color: #00ff00; }'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.replaceColorAsRgb')?.({
      originalText: '#ff0000',
      range: { start: 14, end: 21 },
      uri: 'file:///tmp/example.css',
      value: 'rgb(255, 0, 0)',
    })

    expect(replace).not.toHaveBeenCalled()
  })

  it('preserves uppercase hex style when replacing as hex', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = '.box { color: #FF0000; }'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.replaceColorAsHex')?.({
      originalText: '#FF0000',
      range: { start: 14, end: 21 },
      uri: 'file:///tmp/example.css',
      value: '#ff0000',
    })

    expect(replace).toHaveBeenCalledWith(expect.any(Object), '#FF0000')
  })

  it('does not replace a Dart constructor with generic CSS syntax', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = 'Color(0xffff0000)'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.replaceColorAsHex')?.({
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
      value: '#ff0000',
    })

    expect(replace).not.toHaveBeenCalled()
  })

  it('adjusts alpha down and replaces hex with a transparent hex value', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = '.box { color: #ff0000; }'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: -0.1,
      originalColor: 'rgb(255, 0, 0)',
      originalText: '#ff0000',
      range: { start: 14, end: 21 },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenCalledWith(expect.any(Object), '#ff0000e6')
  })

  it('does not replace a Unity constructor with generic CSS syntax', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = 'new UnityEngine.Color(1f, 0f, 0f)'
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.replaceColorAsHex')?.({
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      sourceKind: 'unity-color',
      uri: 'file:///tmp/example.css',
      value: '#ff0000',
    })
    expect(replace).not.toHaveBeenCalled()
  })

  it('preserves ARGB byte order when adjusting hex alpha', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    configSnapshot.useARGB = true
    sourceText = '.box { color: #80ff0000; }'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: 0.1,
      originalColor: 'rgba(255, 0, 0, 0.502)',
      originalText: '#80ff0000',
      range: { start: 14, end: 23 },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenCalledWith(expect.any(Object), '#9aff0000')
  })

  it('uses source presentation metadata when adjusting Android alpha', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = '#80ff0000'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: -0.25,
      originalColor: 'rgba(255, 0, 0, 0.502)',
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      sourceKind: 'android-xml-hex',
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenCalledWith(expect.any(Object), '#40ff0000')
  })

  it.each([
    ['java', '/* outer /* inner */'],
    ['kotlin', '/* outer /* inner */ fake=2) */'],
  ])(
    'retains %s comment semantics in Android alpha commands',
    async (languageId, comment) => {
      vi.resetModules()
      registeredCommands.clear()
      edit.mockClear()
      replace.mockClear()
      sourceText = `android.graphics.Color.rgb(255, ${comment} 0, 0)`
      activeTextEditor.document.languageId = languageId
      const { useCommands } = await import('../../src/extension/commands')

      useCommands()
      await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
        delta: -0.1,
        originalColor: 'rgb(255, 0, 0)',
        originalText: sourceText,
        range: { start: 0, end: sourceText.length },
        sourceKind: 'android-color',
        uri: 'file:///tmp/example.css',
      })
      expect(replace).toHaveBeenCalledWith(
        expect.any(Object),
        `android.graphics.Color.argb(230, 255, ${comment} 0, 0)`,
      )
    },
  )

  it('preserves Dart syntax when adjusting constructor alpha', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = 'Color(0xffff0000)'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: -0.1,
      originalColor: 'rgb(255, 0, 0)',
      originalText: 'Color(0xffff0000)',
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenCalledWith(
      expect.any(Object),
      'Color(0xe6ff0000)',
    )
  })

  it.each([
    ['android-color', 'kotlin', 'Color(1f, 0f, 0f)', 'Color(1f, 0f, 0f, 0.5f)'],
    [
      'unity-color',
      'csharp',
      'new UnityEngine.Color(1f, 0F, 0f)',
      'new UnityEngine.Color(1f, 0F, 0f, 0.5f)',
    ],
    [
      'unity-color',
      'csharp',
      'new UnityEngine.Color32(255, 0, 0, 255)',
      'new UnityEngine.Color32(255, 0, 0, 128)',
    ],
    [
      'swift-color',
      'swift',
      'Color(red: 1, green: 0, blue: 0)',
      'Color(red: 1, green: 0, blue: 0, opacity: 0.5)',
    ],
  ])(
    'adjusts alpha using %s source metadata',
    async (sourceKind, languageId, original, expected) => {
      vi.resetModules()
      registeredCommands.clear()
      edit.mockClear()
      replace.mockClear()
      sourceText = original
      activeTextEditor.document.languageId = languageId
      const { useCommands } = await import('../../src/extension/commands')

      useCommands()
      await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
        delta: -0.5,
        originalColor: 'rgb(255, 0, 0)',
        originalText: sourceText,
        range: { start: 0, end: sourceText.length },
        sourceKind,
        uri: 'file:///tmp/example.css',
      })
      expect(replace).toHaveBeenCalledWith(expect.any(Object), expected)
    },
  )

  it('preserves modern Dart constructor syntax when adjusting alpha', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()

    sourceText = 'Color.fromRGBO(57, 197, 187, 0.5)'
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: -0.1,
      originalColor: 'rgba(57, 197, 187, 0.5)',
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenLastCalledWith(
      expect.any(Object),
      'Color.fromRGBO(57, 197, 187, 0.4)',
    )

    sourceText = 'Color.from(alpha: 0.5, red: 1, green: 0, blue: 0)'
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: -0.1,
      originalColor: 'rgba(255, 0, 0, 0.5)',
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenLastCalledWith(
      expect.any(Object),
      'Color.from(alpha: 0.4, red: 1, green: 0, blue: 0)',
    )
  })

  it('preserves RGBO opacity precision when adjusting alpha', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()

    sourceText = 'Color.fromRGBO(57, 197, 187, 0.52345)'
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: -0.1,
      originalColor: 'rgba(57, 197, 187, 0.523)',
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenLastCalledWith(
      expect.any(Object),
      'Color.fromRGBO(57, 197, 187, 0.42345)',
    )
  })

  it('preserves floating-point Dart channels when adjusting alpha', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()

    sourceText =
      'Color.from(alpha: 0.52345, red: 0.12345, green: 0.23456, blue: 0.34567)'
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: -0.1,
      originalColor: 'rgba(31, 60, 88, 0.523)',
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenLastCalledWith(
      expect.any(Object),
      'Color.from(alpha: 0.42345, red: 0.12345, green: 0.23456, blue: 0.34567)',
    )
  })

  it('does not edit Flutter Material color constants', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = 'Colors.deepPurple'
    const payload = {
      originalText: sourceText,
      range: { start: 0, end: sourceText.length },
      uri: 'file:///tmp/example.css',
    }
    const { useCommands } = await import('../../src/extension/commands')

    useCommands()

    await registeredCommands.get('color-highlight.replaceColorAsHex')?.({
      ...payload,
      value: '#673ab7',
    })
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      ...payload,
      delta: -0.1,
      originalColor: 'rgb(103, 58, 183)',
    })

    expect(replace).not.toHaveBeenCalled()
  })

  it('clamps alpha up to opaque rgb syntax', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = '.box { color: rgba(255, 0, 0, 0.95); }'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: 0.1,
      originalColor: 'rgba(255, 0, 0, 0.95)',
      originalText: 'rgba(255, 0, 0, 0.95)',
      range: { start: 14, end: 35 },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenCalledWith(expect.any(Object), 'rgb(255, 0, 0)')
  })

  it('adjusts alpha using the original hsl source format', async () => {
    vi.resetModules()
    registeredCommands.clear()
    edit.mockClear()
    replace.mockClear()
    sourceText = '.box { color: hsl(0 100% 50%); }'

    const { useCommands } = await import('../../src/extension/commands')

    useCommands()
    await registeredCommands.get('color-highlight.adjustColorAlpha')?.({
      delta: -0.1,
      originalColor: 'rgb(255, 0, 0)',
      originalText: 'hsl(0 100% 50%)',
      range: { start: 14, end: 29 },
      uri: 'file:///tmp/example.css',
    })

    expect(replace).toHaveBeenCalledWith(
      expect.any(Object),
      'hsl(0 100% 50% / 0.9)',
    )
  })
})
