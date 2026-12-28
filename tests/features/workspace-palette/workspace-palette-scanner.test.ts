import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Vscode from 'vscode'
import type {
  ColorDetector,
  StrategyContext,
} from '../../../src/engine/detection'
import type {
  ScanWorkspacePaletteOptions,
  WorkspacePaletteProgress,
} from '../../../src/features/workspace-palette/scanner'
import type { NestedScopedConfigs } from '../../../src/meta'

interface TestUri {
  readonly fsPath: string
  readonly scheme: string
  readonly value: string
  readonly toString: () => string
}

const findFiles = vi.fn<(...args: unknown[]) => Promise<TestUri[]>>()
const stat =
  vi.fn<
    (value: TestUri) => Promise<{ mtime?: number; size: number; type?: number }>
  >()
const readFile = vi.fn<(value: TestUri) => Promise<Uint8Array>>()
const openTextDocument =
  vi.fn<(value: TestUri) => Promise<Vscode.TextDocument>>()
const workspaceMock = {
  findFiles,
  fs: { readFile, stat },
  openTextDocument,
  textDocuments: [] as Vscode.TextDocument[],
}
const uriMock = {
  file: (value: string) => uri(`file://${value}`),
  parse: (value: string) => uri(value),
}

vi.mock('vscode', () => ({
  FileType: { Directory: 2, File: 1 },
  Uri: uriMock,
  workspace: workspaceMock,
}))
vi.mock('../../../src/shared/logger', () => ({
  logger: { error: vi.fn<(message: unknown) => void>() },
}))

const defaultExclude =
  '{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}'

const testConfig = {
  cssVariablePaths: [],
  cssVariableTrustedSelectors: [':root', 'html', 'body', ':host'],
  debug: false,
  designTokenJsonMode: 'token-values',
  enable: true,
  enableColorNavigation: true,
  enableColorPicker: false,
  enableContrastDiagnostics: false,
  enableHover: false,
  languages: ['*'],
  markerType: 'background',
  markRuler: true,
  matchHslWithNoFunction: false,
  matchRgbWithNoFunction: false,
  matchWords: false,
  maxFileSize: 1_000_000,
  namedColorMatchMode: 'context',
  resolveCssVariablesAcrossFiles: false,
  resolveDesignTokensAcrossFiles: false,
  resolveScssVariablesAcrossFiles: false,
  rgbWithNoFunctionLanguages: ['*'],
  hslWithNoFunctionLanguages: ['*'],
  scssLoadPaths: [],
  tailwindColorMode: 'auto',
  tailwindStylesheetPaths: [],
  useARGB: false,
  matchAnsiEscapeCodes: false,
  ansiPalette: {},
  workspacePaletteExclude: defaultExclude,
  workspacePaletteInclude: '**/*',
} satisfies NestedScopedConfigs

/**
 * Create a URI fixture with scheme and local file-path handling.
 */
function uri(value: string): TestUri {
  const scheme = value.slice(0, value.indexOf(':'))

  return {
    fsPath: scheme === 'file' ? new URL(value).pathname : value,
    scheme,
    value,
    toString: () => value,
  }
}

/**
 * Create a clean text document fixture for workspace palette scans.
 */
function document(
  value: TestUri,
  text = '#ff0000',
  languageId = 'css',
): Vscode.TextDocument {
  return fromPartial<Vscode.TextDocument>({
    getText: () => text,
    isDirty: false,
    languageId,
    uri: value,
  })
}

/**
 * Create a cancellation token fixture that remains active.
 */
function activeToken(): Vscode.CancellationToken {
  return fromPartial<Vscode.CancellationToken>({
    isCancellationRequested: false,
  })
}

/**
 * Run a trusted workspace palette scan with test defaults and optional
 * overrides.
 */
async function scan(overrides: Partial<ScanWorkspacePaletteOptions> = {}) {
  const { scanWorkspacePalette } =
    await import('../../../src/features/workspace-palette/scanner')

  return await scanWorkspacePalette({
    cancellationToken: activeToken(),
    config: testConfig,
    workspaceIsTrusted: true,
    ...overrides,
  })
}

describe('workspace palette scanner', () => {
  beforeEach(() => {
    findFiles.mockReset()
    stat.mockReset()
    readFile.mockReset()
    openTextDocument.mockReset()
    workspaceMock.textDocuments = []
    findFiles.mockResolvedValue([])
    stat.mockResolvedValue({ size: 7, type: 1 })
    openTextDocument.mockImplementation((value: TestUri) =>
      Promise.resolve(document(value)),
    )
  })

  it('uses exact globs and the 257th result only to report truncation', async () => {
    const values = Array.from({ length: 257 }, (_, index) =>
      uri(`memfs:///colors/${String(256 - index).padStart(3, '0')}.css`),
    )

    findFiles.mockResolvedValue(values)

    const result = await scan()

    expect(findFiles).toHaveBeenCalledWith(
      '**/*',
      defaultExclude,
      257,
      expect.objectContaining({ isCancellationRequested: false }),
    )
    expect(result?.truncated).toBe(true)
    expect(result?.occurrenceTruncated).toBe(false)
    expect(result?.scannedFileCount).toBe(256)
    expect(openTextDocument).toHaveBeenCalledTimes(256)
    expect(openTextDocument.mock.calls[0]?.[0].toString()).toBe(
      'memfs:///colors/000.css',
    )
    expect(openTextDocument.mock.calls.at(-1)?.[0].toString()).toBe(
      'memfs:///colors/255.css',
    )
  })

  it('uses UTF-16 code-unit ordering before applying the 256-file cap', async () => {
    const values = Array.from({ length: 252 }, (_, index) =>
      uri(`memfs:///colors/m${String(index).padStart(3, '0')}.css`),
    )

    values.push(
      uri('memfs:///colors/z.css'),
      uri('memfs:///colors/_.css'),
      uri('memfs:///colors/A.css'),
      uri('memfs:///colors/a.css'),
      uri('memfs:///colors/É.css'),
    )
    findFiles.mockResolvedValue(values)

    await scan()

    const opened = openTextDocument.mock.calls.map(([value]) =>
      value.toString(),
    )

    expect(opened).toContain('memfs:///colors/_.css')
    expect(opened).toContain('memfs:///colors/z.css')
    expect(opened).not.toContain('memfs:///colors/É.css')
    expect(opened.indexOf('memfs:///colors/A.css')).toBeLessThan(
      opened.indexOf('memfs:///colors/a.css'),
    )
  })

  it('uses one immutable configuration snapshot across async file scanning', async () => {
    const values = [uri('memfs:///a.css'), uri('memfs:///b.css')]
    const mutableConfig: NestedScopedConfigs = {
      ...testConfig,
      ansiPalette: { red: '#ff0000' },
      cssVariablePaths: ['initial.css'],
      languages: ['css'],
      scssLoadPaths: ['initial-scss'],
      tailwindStylesheetPaths: ['initial-tailwind.css'],
    }

    findFiles.mockImplementation(() => {
      mutableConfig.cssVariablePaths.push('mutated.css')
      mutableConfig.ansiPalette.red = '#aa0000'
      mutableConfig.languages.push('!css')
      mutableConfig.scssLoadPaths.push('mutated-scss')
      mutableConfig.tailwindStylesheetPaths.push('mutated-tailwind.css')
      mutableConfig.namedColorMatchMode = 'never'

      return Promise.resolve(values)
    })
    const contexts: StrategyContext[] = []
    const detector = vi.fn<ColorDetector>((_text, context) => {
      contexts.push(context!)

      return []
    })
    const registry = await import('../../../src/engine/detection/registry')
    const strategies = vi
      .spyOn(registry, 'getStrategies')
      .mockReturnValue([detector])

    const result = await scan({ config: mutableConfig })

    expect(result?.scannedFileCount).toBe(2)
    expect(contexts).toHaveLength(2)
    expect(
      contexts.every(context => context.namedColorMatchMode === 'context'),
    ).toBe(true)
    expect(
      contexts.every(context => context.cssVariablePaths?.length === 1),
    ).toBe(true)
    expect(contexts.every(context => context.scssLoadPaths?.length === 1)).toBe(
      true,
    )
    expect(
      contexts.every(context => context.tailwindStylesheetPaths?.length === 1),
    ).toBe(true)
    expect(
      contexts.every(context => context.ansiPalette?.red === '#ff0000'),
    ).toBe(true)
    strategies.mockRestore()
  })

  it('caps retained occurrences per file and globally while streaming', async () => {
    const values = Array.from({ length: 11 }, (_, index) =>
      uri(`memfs:///dense-${index}.css`),
    )

    findFiles.mockResolvedValue(values)
    const detector = vi.fn<ColorDetector>(denseMatches)

    openTextDocument.mockImplementation(value =>
      Promise.resolve(document(value, 'x'.repeat(5000))),
    )
    stat.mockResolvedValue({ size: 5000 })
    const registry = await import('../../../src/engine/detection/registry')
    const strategies = vi
      .spyOn(registry, 'getStrategies')
      .mockReturnValue([detector])

    const result = await scan()

    expect(result?.occurrenceTruncated).toBe(true)
    expect(result?.groups[0]?.occurrences).toHaveLength(20_000)
    expect(result?.scannedFileCount).toBe(10)
    expect(openTextDocument).toHaveBeenCalledTimes(10)
    strategies.mockRestore()
  })

  it('returns an empty non-truncated palette for an empty workspace', async () => {
    await expect(scan()).resolves.toStrictEqual({
      groups: [],
      occurrenceTruncated: false,
      scannedFileCount: 0,
      skippedFileCount: 0,
      truncated: false,
    })
  })

  it('skips disk/text byte overflow, character overflow, NUL, and excluded languages', async () => {
    const values = [
      uri('memfs:///disk-large.css'),
      uri('memfs:///utf8-large.css'),
      uri('memfs:///char-large.css'),
      uri('memfs:///binary.css'),
      uri('memfs:///excluded.css'),
      uri('memfs:///included.css'),
    ]

    findFiles.mockResolvedValue(values)
    stat.mockImplementation((value: TestUri) =>
      Promise.resolve({
        size: fixtureSize(value),
      }),
    )
    openTextDocument.mockImplementation(readSizedDocument)

    const result = await scan({
      config: { ...testConfig, languages: ['css'], maxFileSize: 10 },
    })

    expect(result?.scannedFileCount).toBe(1)
    expect(result?.skippedFileCount).toBe(5)
    expect(result?.groups[0]?.occurrences[0]).toStrictEqual(
      expect.objectContaining({
        sourceText: '#ff0000',
        uri: 'memfs:///included.css',
      }),
    )
    expect(openTextDocument).toHaveBeenCalledTimes(5)
  })

  it('accepts exactly 512 KiB and rejects the next UTF-8 byte', async () => {
    const diskExact = uri('memfs:///disk-exact.css')
    const diskOver = uri('memfs:///disk-over.css')
    const textExact = uri('memfs:///text-exact.css')
    const textOver = uri('memfs:///text-over.css')

    findFiles.mockResolvedValue([diskExact, diskOver, textExact, textOver])
    stat.mockImplementation((value: TestUri) =>
      Promise.resolve({ size: boundarySize(value, diskOver) }),
    )
    openTextDocument.mockImplementation(value =>
      readBoundaryDocument(value, textExact, textOver),
    )
    const registry = await import('../../../src/engine/detection/registry')
    const strategies = vi.spyOn(registry, 'getStrategies').mockReturnValue([])

    const result = await scan({ config: { ...testConfig, maxFileSize: 0 } })

    expect(result?.scannedFileCount).toBe(2)
    expect(result?.skippedFileCount).toBe(2)
    strategies.mockRestore()
  })

  it('isolates stat/open failures and detector failures per file', async () => {
    const values = [
      uri('memfs:///open-fails.css'),
      uri('memfs:///stat-fails.css'),
      uri('memfs:///works.css'),
    ]

    findFiles.mockResolvedValue(values)
    stat.mockImplementation((value: TestUri) => statFixture(value))
    openTextDocument.mockImplementation((value: TestUri) => openFixture(value))
    const registry = await import('../../../src/engine/detection/registry')
    const failingDetector = vi.fn<ColorDetector>(() => {
      throw new Error('bad detector')
    })
    const directDetector = vi.fn<ColorDetector>(() => [
      { color: 'rgb(255, 0, 0)', end: 7, start: 0 },
    ])
    const strategies = vi
      .spyOn(registry, 'getStrategies')
      .mockReturnValue([failingDetector, directDetector])

    const result = await scan()

    expect(result?.scannedFileCount).toBe(1)
    expect(result?.skippedFileCount).toBe(2)
    expect(result?.groups).toHaveLength(1)
    strategies.mockRestore()
  })

  it('uses open unsaved and virtual documents only when returned by the query', async () => {
    const queried = uri('git:/repo/colors.css')
    const unqueried = document(uri('untitled:Untitled-1'), '#00ff00')
    const unsaved = document(queried, '#0000ff')

    workspaceMock.textDocuments = [unsaved, unqueried]
    findFiles.mockResolvedValue([queried])
    openTextDocument.mockResolvedValue(unsaved)

    const result = await scan()

    expect(result?.groups).toHaveLength(1)
    expect(result?.groups[0]?.presentations.hex).toBe('#0000ff')
    expect(result?.groups[0]?.occurrences[0]?.uri).toBe('git:/repo/colors.css')
    expect(
      result?.groups.flatMap(group => group.occurrences),
    ).not.toContainEqual(
      expect.objectContaining({ uri: 'untitled:Untitled-1' }),
    )
  })

  it('scans direct colors while untrusted and shares one exact 512-read budget', async () => {
    const values = [uri('memfs:///a.css'), uri('memfs:///b.css')]

    findFiles.mockResolvedValue(values)
    const contexts: StrategyContext[] = []
    const detector = vi.fn<ColorDetector>((_text, context) => {
      contexts.push(context!)

      return [{ color: 'rgb(255, 0, 0)', end: 7, start: 0 }]
    })
    const registry = await import('../../../src/engine/detection/registry')
    const strategies = vi
      .spyOn(registry, 'getStrategies')
      .mockReturnValue([detector])

    const result = await scan({ workspaceIsTrusted: false })

    expect(result?.groups).toHaveLength(1)
    expect(contexts).toHaveLength(2)
    expect(
      contexts.every(context => context.workspaceIsTrusted === false),
    ).toBe(true)
    expect(contexts[0]?.workspaceReadBudget).toBe(
      contexts[1]?.workspaceReadBudget,
    )
    const budget = contexts[0].workspaceReadBudget!

    expect(
      Array.from({ length: 512 }, (_, index) =>
        budget.tryClaim(`memfs:///dependency/${index}.css`),
      ).every(Boolean),
    ).toBe(true)
    expect(budget.tryClaim('memfs:///dependency/512.css')).toBe(false)
    expect(budget.tryClaim('memfs:///dependency/0.css')).toBe(true)
    strategies.mockRestore()
  })

  it('keeps direct scanning untrusted and resolves real CSS dependencies only when trusted', async () => {
    const entryUri = uri('memfs:///entry.css')
    const dependencyUri = uri('memfs:///tokens.css')
    const entryText = '.example { color: #ff0000; background: var(--brand); }'
    const dependencyText = ':root { --brand: #336699; }'

    findFiles.mockResolvedValue([entryUri])
    openTextDocument.mockResolvedValue(document(entryUri, entryText))
    stat.mockImplementation(value =>
      statDependency(value, entryUri, dependencyUri, {
        entryText,
        dependencyText,
      }),
    )
    readFile.mockImplementation(value =>
      readDependency(value, dependencyUri, dependencyText),
    )
    const config = {
      ...testConfig,
      cssVariablePaths: ['tokens.css'],
      resolveCssVariablesAcrossFiles: true,
    }

    const untrusted = await scan({ config, workspaceIsTrusted: false })

    expect(
      untrusted?.groups.map(group => group.presentations.hex),
    ).toStrictEqual(['#ff0000'])
    expect(findFiles).toHaveBeenCalledTimes(1)
    expect(
      stat.mock.calls.filter(
        ([value]) => value.toString() === dependencyUri.toString(),
      ),
    ).toHaveLength(0)
    expect(readFile).not.toHaveBeenCalled()

    findFiles.mockClear()
    stat.mockClear()
    readFile.mockClear()

    const trusted = await scan({ config, workspaceIsTrusted: true })

    expect(findFiles).toHaveBeenCalledTimes(1)
    expect(stat.mock.calls.map(([value]) => value.toString())).toStrictEqual([
      entryUri.toString(),
      dependencyUri.toString(),
      dependencyUri.toString(),
    ])
    expect(readFile).toHaveBeenCalledTimes(1)
    expect(readFile.mock.calls[0]?.[0].toString()).toBe(
      dependencyUri.toString(),
    )
    expect(
      new Set(trusted?.groups.map(group => group.presentations.hex)),
    ).toStrictEqual(new Set(['#336699', '#ff0000']))
  })

  it('reports cumulative counts after every candidate', async () => {
    findFiles.mockResolvedValue([
      uri('memfs:///bad.css'),
      uri('memfs:///ok.css'),
    ])
    stat
      .mockRejectedValueOnce(new Error('bad'))
      .mockResolvedValueOnce({ size: 7 })
    const onProgress = vi.fn<(progress: WorkspacePaletteProgress) => void>()

    await scan({ onProgress })

    expect(onProgress.mock.calls.map(call => call[0])).toStrictEqual([
      {
        occurrenceTruncated: false,
        processedFileCount: 1,
        scannedFileCount: 0,
        skippedFileCount: 1,
        totalFileCount: 2,
        truncated: false,
      },
      {
        occurrenceTruncated: false,
        processedFileCount: 2,
        scannedFileCount: 1,
        skippedFileCount: 1,
        totalFileCount: 2,
        truncated: false,
      },
    ])
  })

  it('validates empty and invalid globs before exposing partial data', async () => {
    const { WorkspacePaletteScanConfigurationError } =
      await import('../../../src/features/workspace-palette/scanner')

    await expect(
      scan({ config: { ...testConfig, workspacePaletteInclude: '  ' } }),
    ).rejects.toBeInstanceOf(WorkspacePaletteScanConfigurationError)
    expect(findFiles).not.toHaveBeenCalled()

    findFiles.mockRejectedValueOnce(new Error('invalid glob'))
    await expect(
      scan({ config: { ...testConfig, workspacePaletteExclude: '[' } }),
    ).rejects.toBeInstanceOf(WorkspacePaletteScanConfigurationError)
  })

  it.each([
    ['before findFiles', [0, 0, 0, 0]],
    ['after findFiles', [1, 0, 0, 0]],
    ['after stat', [1, 1, 0, 0]],
    ['after openTextDocument', [1, 1, 1, 0]],
    ['after detectors', [1, 1, 1, 1]],
  ] as const)(
    'returns null when cancelled %s',
    async (boundary, [findCount, statCount, openCount, detectorCount]) => {
      let cancelled = boundary === 'before findFiles'
      const value = uri('memfs:///colors.css')

      findFiles.mockImplementation(() => {
        cancelled ||= boundary === 'after findFiles'

        return Promise.resolve([value])
      })
      stat.mockImplementation(() => {
        cancelled ||= boundary === 'after stat'

        return Promise.resolve({ size: 7 })
      })
      openTextDocument.mockImplementation(() => {
        cancelled ||= boundary === 'after openTextDocument'

        return Promise.resolve(document(value))
      })
      const detector = vi.fn<ColorDetector>(() => {
        cancelled ||= boundary === 'after detectors'

        return Promise.resolve([])
      })
      const registry = await import('../../../src/engine/detection/registry')
      const strategies = vi
        .spyOn(registry, 'getStrategies')
        .mockReturnValue([detector])
      const cancellationToken = fromPartial<Vscode.CancellationToken>({
        get isCancellationRequested() {
          return cancelled
        },
      })

      await expect(scan({ cancellationToken })).resolves.toBeNull()
      expect(findFiles).toHaveBeenCalledTimes(findCount)
      expect(stat).toHaveBeenCalledTimes(statCount)
      expect(openTextDocument).toHaveBeenCalledTimes(openCount)
      expect(detector).toHaveBeenCalledTimes(detectorCount)
      strategies.mockRestore()
    },
  )
})

function openFixture(value: TestUri): Promise<Vscode.TextDocument> {
  return value.value.includes('open-fails')
    ? Promise.reject(new Error('cannot open'))
    : Promise.resolve(document(value))
}

function statFixture(
  value: TestUri,
): Promise<{ mtime?: number; size: number; type?: number }> {
  return value.value.includes('stat-fails')
    ? Promise.reject(new Error('unreadable'))
    : Promise.resolve({ size: 7 })
}

function boundarySize(value: TestUri, diskOver: TestUri): number {
  return value === diskOver ? 524289 : 524288
}

function fixtureSize(value: TestUri): number {
  return value.value.includes('disk-large') ? 524289 : 7
}

function readSizedDocument(value: TestUri) {
  if (value.value.includes('utf8-large')) {
    return Promise.resolve(document(value, 'é'.repeat(262_145)))
  }

  if (value.value.includes('char-large')) {
    return Promise.resolve(document(value, 'x'.repeat(11)))
  }

  if (value.value.includes('binary')) {
    return Promise.resolve(document(value, `abc\0${'#f00'.repeat(3000)}`))
  }

  if (value.value.includes('excluded')) {
    return Promise.resolve(document(value, '#f00', 'plaintext'))
  }

  return Promise.resolve(document(value))
}

function readBoundaryDocument(
  value: TestUri,
  textExact: TestUri,
  textOver: TestUri,
) {
  if (value === textExact) {
    return Promise.resolve(document(value, 'é'.repeat(262_144)))
  }

  if (value === textOver) {
    return Promise.resolve(document(value, `${'é'.repeat(262_144)}x`))
  }

  return Promise.resolve(document(value))
}

function statDependency(
  value: TestUri,
  entryUri: TestUri,
  dependencyUri: TestUri,
  { entryText, dependencyText }: { entryText: string; dependencyText: string },
) {
  if (value.toString() === entryUri.toString()) {
    return Promise.resolve({ mtime: 1, size: entryText.length, type: 1 })
  }

  if (value.toString() === dependencyUri.toString()) {
    return Promise.resolve({
      mtime: 1,
      size: dependencyText.length,
      type: 1,
    })
  }

  return Promise.reject(new Error(`Unexpected stat: ${value.toString()}`))
}

function readDependency(
  value: TestUri,
  dependencyUri: TestUri,
  dependencyText: string,
) {
  if (value.toString() === dependencyUri.toString()) {
    return Promise.resolve(new TextEncoder().encode(dependencyText))
  }

  return Promise.reject(new Error(`Unexpected read: ${value.toString()}`))
}

function denseMatches() {
  return Array.from({ length: 2500 }, (_, index) => ({
    color: 'rgb(255, 0, 0)',
    end: index * 2 + 1,
    start: index * 2,
  }))
}
