import {
  ColorInformation,
  ColorPresentation,
  TextEdit,
  languages,
  Color,
  ConfigurationTarget,
  Range,
  commands,
  workspace,
  window,
} from 'vscode'
import type { TextDocument, WorkspaceConfiguration } from 'vscode'
import {
  assertEqual,
  wait,
  waitForConfigValue,
  waitForHighlightState,
} from './shared.ts'
import type { ReportProgress } from './shared.ts'

const CONFIG_SECTION = 'color-highlight'

/** Compare the host's own formats instead of hardcoding version-specific labels. */
async function hostPickerSnapshot(document: TextDocument) {
  const colors = await commands.executeCommand<ColorInformation[]>(
    'vscode.executeDocumentColorProvider',
    document.uri,
  )
  const presentations = await commands.executeCommand<ColorPresentation[]>(
    'vscode.executeColorPresentationProvider',
    new Color(1, 0, 0, 1),
    { uri: document.uri, range: new Range(0, 0, 0, 4) },
  )

  assertEqual(colors.length, 3, 'Expected the three host color ranges')

  return JSON.stringify({
    ranges: colors
      .map(({ range }) =>
        [document.offsetAt(range.start), document.offsetAt(range.end)].join(
          '-',
        ),
      )
      .toSorted(),
    labels: presentations.map(item => item.label).toSorted(),
  })
}

/** With the extension picker off, dots must only consume host colors. */
export async function assertHostPickerUnchanged(document: TextDocument) {
  const config = workspace.getConfiguration(CONFIG_SECTION)
  const editor = workspace.getConfiguration('editor')
  const target = ConfigurationTarget.Workspace
  const uri = document.uri.toString()

  await config.update('markerType', 'background', target)
  await waitForConfigValue('markerType', 'background')
  const baseline = await hostPickerSnapshot(document)

  await editor.update('colorDecoratorsLimit', 2, target)

  for (const marker of ['dot-before', 'dot-after']) {
    await config.update('markerType', marker, target)
    await waitForConfigValue('markerType', marker)
    assertEqual(
      await hostPickerSnapshot(document),
      baseline,
      `Preserve host colors and presentations for ${marker}`,
    )
    await waitForHighlightState(uri, 3, 1)
  }

  await editor.update('colorDecoratorsLimit', 3, target)
  await waitForHighlightState(uri, 3, 0)
}

function singleProvider(
  document: TextDocument,
  onRequest?: () => void,
  onFormats?: () => void,
) {
  return languages.registerColorProvider('plaintext', {
    provideDocumentColors(doc) {
      if (doc !== document) {
        return []
      }

      onRequest?.()

      return [
        new ColorInformation(new Range(0, 0, 0, 4), new Color(1, 0, 0, 1)),
      ]
    },
    provideColorPresentations() {
      onFormats?.()

      return ['rgb(255, 0, 0)', 'hsl(0, 100%, 50%)', '#ff0000'].map(label => {
        const item = new ColorPresentation(label)

        item.textEdit = TextEdit.replace(new Range(0, 0, 0, 4), label)

        return item
      })
    },
  })
}

// An unfocused extension host suspends timed checks. In that case exercise
// editor reactivation without changing the source, marker or color limit.
async function afterProviderChange(document: TextDocument, dots: number) {
  if (!window.state.focused) {
    const temporary = await workspace.openTextDocument({ content: '' })

    await window.showTextDocument(temporary)
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
    await window.showTextDocument(document)
  }

  await waitForHighlightState(document.uri.toString(), 3, dots)
}

export async function assertProviderChanges(
  document: TextDocument,
  report: ReportProgress,
) {
  const uri = document.uri.toString()

  await afterProviderChange(document, 0)

  const editor = workspace.getConfiguration('editor', document)
  const key = 'defaultColorDecorators'
  const base = workspace.getConfiguration('editor')
  const previous = editor.inspect<string>(key)
  const target = ConfigurationTarget.Workspace

  try {
    report('Color provider boundary cases')
    await assertBoundaryCases(document, base, editor)
    await editor.update(key, 'never', target, true)
    await assertPartialAndSlowProviders(document, report)

    report('Resource and language decorator settings')

    for (const resource of ['always', 'never', 'auto']) {
      await base.update(key, resource, target)

      for (const language of ['never', 'auto', 'always']) {
        await editor.update(key, language, target, true)
        // Neither forced resource mode reveals an empty provider in auto.
        const ambiguous = resource !== 'auto' && language === 'auto'

        await waitForHighlightState(
          uri,
          3,
          language === 'never' || ambiguous ? 3 : 0,
        )
      }
    }

    await assertFunctionDefaults(document, base, editor)
    await editor.update(key, 'never', target, true)
    await waitForHighlightState(uri, 3, 3)
    let formats = 0
    const provider = singleProvider(document, undefined, () => {
      formats++
    })

    try {
      await afterProviderChange(document, 2)
      await base.update(key, 'always', target)
      await waitForHighlightState(uri, 3, 2)
      await base.update(key, 'never', target)
      await waitForHighlightState(uri, 3, 2)
      await base.update(key, 'auto', target)
      await waitForHighlightState(uri, 3, 2)
      assertEqual(formats, 0, 'Coverage must not request replacement formats')
    } finally {
      provider.dispose()
    }

    await afterProviderChange(document, 3)
  } finally {
    await editor.update(key, previous?.workspaceLanguageValue, target, true)
    await base.update(key, previous?.workspaceValue, target)
  }

  await waitForHighlightState(uri, 3, 0)
}

async function assertFunctionDefaults(
  original: TextDocument,
  base: WorkspaceConfiguration,
  editor: WorkspaceConfiguration,
) {
  const doc = await workspace.openTextDocument({
    language: 'plaintext',
    content:
      '#abcd rgba(10, 20, 30, 0.5) hsl(120, 100%, 50%) hsla(240, 100%, 50%, 0.5)',
  })
  const key = 'defaultColorDecorators'
  const target = ConfigurationTarget.Workspace
  const uri = doc.uri.toString()

  await window.showTextDocument(doc)

  try {
    await editor.update(key, 'never', target, true)
    await waitForHighlightState(uri, 4, 4)
    await base.update(key, 'never', target)
    await editor.update(key, 'always', target, true)
    await waitForHighlightState(uri, 4, 0)
  } finally {
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
    await window.showTextDocument(original)
    await base.update(key, 'auto', target)
  }
}

// Wait for competing registrations to settle, allowing for a delayed host.
async function stableCalls(read: () => number) {
  let last = 0
  let stable = 0

  for (let attempt = 0; attempt < 80; attempt++) {
    const count = read()

    stable = count > 0 && count === last ? stable + 1 : 0

    if (stable >= 5) {
      return count
    }

    last = count
    await wait(50)
  }

  throw new Error('Color provider requests did not settle')
}

/** Exercise detection changes on an unedited document and conflicting byte orders. */
export async function assertPickerSettings(original: TextDocument) {
  const config = workspace.getConfiguration(CONFIG_SECTION)
  const editor = workspace.getConfiguration('editor')
  const target = ConfigurationTarget.Workspace
  const words = config.inspect<boolean>('matchWords')?.workspaceValue
  const argb = config.inspect<boolean>('useARGB')?.workspaceValue
  const picker = config.inspect<boolean>('enableColorPicker')?.workspaceValue
  const defaults = editor.inspect<string>(
    'defaultColorDecorators',
  )?.workspaceValue
  const doc = await workspace.openTextDocument({
    language: 'plaintext',
    content: '#abc red',
  })
  const uri = doc.uri.toString()
  let calls = 0
  const observer = languages.registerColorProvider('plaintext', {
    provideDocumentColors(source) {
      if (source === doc) {
        calls++
      }

      return []
    },
    provideColorPresentations() {
      return []
    },
  })

  try {
    await config.update('matchWords', false, target)
    await window.showTextDocument(doc)
    await waitForHighlightState(uri, 1, 0)
    const version = doc.version
    const readCalls = () => calls
    let before = await stableCalls(readCalls)

    for (const enabled of [true, false]) {
      await config.update('matchWords', enabled, target)
      await waitForHighlightState(uri, enabled ? 2 : 1, 0)
      const after = await stableCalls(readCalls)

      // The extension's aggregate query alone does not repaint the editor.
      assertEqual(
        after - before >= 2,
        true,
        'Expected an editor refresh as well as the coverage query',
      )
      before = after
    }

    assertEqual(doc.version, version, 'Settings must not require a text edit')
  } finally {
    observer.dispose()
    await config.update('matchWords', words, target)
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
    await window.showTextDocument(original)
  }

  try {
    await config.update('useARGB', true, target)
    await config.update('enableColorPicker', false, target)
    await editor.update('defaultColorDecorators', 'auto', target)
    await checkDots('#abc #80ff0000', 2, 1)
    await config.update('enableColorPicker', true, target)
    await editor.update('defaultColorDecorators', 'always', target)
    await checkDots('#abc #80ff0000', 2, 0)
  } finally {
    await editor.update('defaultColorDecorators', defaults, target)
    await config.update('enableColorPicker', picker, target)
    await config.update('useARGB', argb, target)
    await window.showTextDocument(original)
  }
}

/** Changing the overview ruler must not re-run a third-party language service. */
export async function assertRulerReuse(document: TextDocument) {
  const config = workspace.getConfiguration(CONFIG_SECTION)
  const original = config.inspect<boolean>('markRuler')?.workspaceValue
  const next = !config.get<boolean>('markRuler', true)
  let calls = 0
  const provider = singleProvider(document, () => {
    calls++
  })

  try {
    const before = await stableCalls(() => calls)

    await config.update('markRuler', next, ConfigurationTarget.Workspace)
    await waitForConfigValue('markRuler', next)
    assertEqual(
      await stableCalls(() => calls),
      before,
      'Changing only markRuler must reuse coverage',
    )
  } finally {
    provider.dispose()
    await config.update('markRuler', original, ConfigurationTarget.Workspace)
  }
}

export async function assertMergedSwatches(document: TextDocument) {
  const colors = await commands.executeCommand<ColorInformation[]>(
    'vscode.executeDocumentColorProvider',
    document.uri,
  )

  assertEqual(colors.length, 4, 'One native swatch per range across providers')
  assertEqual(
    colors.filter(entry => entry.range.start.character === 0).length,
    1,
    'External provider owns the shared range',
  )
  assertEqual(
    colors.find(entry => entry.range.start.character === 0)?.color.green,
    0,
    'Preserve the external swatch',
  )
}

async function checkDots(content: string, count: number, dots: number) {
  const doc = await workspace.openTextDocument({
    language: 'plaintext',
    content,
  })

  await window.showTextDocument(doc)

  try {
    await waitForHighlightState(doc.uri.toString(), count, dots)
  } finally {
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
  }
}

async function assertBoundaryCases(
  original: TextDocument,
  base: WorkspaceConfiguration,
  editor: WorkspaceConfiguration,
) {
  const key = 'defaultColorDecorators'
  const target = ConfigurationTarget.Workspace

  await editor.update(key, 'never', target, true)
  // Verify the language override on the active editor before switching documents.
  await waitForHighlightState(original.uri.toString(), 3, 3)

  for (const hue of ['360', '360.5', '360.99']) {
    const hsl = `hsl(${hue},50%,50%)`

    await checkDots(`${hsl} #abc #def`, 3, 3)
    await checkDots(`#abc ${hsl} #def`, 3, 3)
  }

  await checkDots(`${'#abc '.repeat(10_000)}hsl(360.5,50%,50%)`, 10_000, 10_000)
  await checkDots('#abc hsl(210.7, 59.3%, 43.2%)', 2, 2)
  await checkDots('#abc rgba(10,20,30,1.0)', 2, 2)
  await checkDots('#abc rgb(1/2/3)', 1, 1)

  for (const count of [10_000, 10_001]) {
    await checkDots('#abc '.repeat(count), 10_000, 10_000)
  }

  await base.update(key, 'never', target)
  await editor.update(key, 'always', target, true)
  await checkDots('#abc '.repeat(10_001), 10_000, 9996)
  await checkDots('#abc rgba(10,20,30,1.0)', 2, 1)
  await checkDots('#abc hsl(360.5,50%,50%)', 2, 0)
  await checkDots('hsl(00, 50%, 50%) #abc', 2, 1)
  await checkDots('rgb(1,\n2,3) #abc', 2, 1)
  await checkDots('rgba(1,\r\n2,3,0.5) #abc', 2, 1)
  await checkDots('hsl(120,\n50%,50%) #abc', 2, 1)
  let queried = false
  const empty = languages.registerColorProvider('plaintext', {
    provideDocumentColors(doc) {
      if (doc !== original && doc.getText() === '#abc #def #abc') {
        queried = true
      }

      return []
    },
    provideColorPresentations() {
      return []
    },
  })

  try {
    await editor.update(key, 'auto', target, true)

    for (const mode of ['never', 'always', 'auto']) {
      await base.update(key, mode, target)
      queried = false
      await checkDots('#abc #def #abc', 3, 3)
      assertEqual(queried, true, 'Expected an empty provider to participate')
    }
  } finally {
    empty.dispose()
    await window.showTextDocument(original)
  }
}

// Under resource auto, an exact subset of the fallback colors belongs to
// another provider. It must survive a language-level never override.
async function assertPartialAndSlowProviders(
  original: TextDocument,
  report: ReportProgress,
) {
  const doc = await workspace.openTextDocument({
    language: 'plaintext',
    content: '#f00 #abc',
  })
  const uri = doc.uri.toString()
  const provider = singleProvider(doc)

  try {
    await window.showTextDocument(doc)
    await waitForHighlightState(uri, 2, 1)
  } finally {
    provider.dispose()
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
  }

  try {
    // Isolate timeout handling from fallback inference. A single exact
    // provider range is otherwise indistinguishable from the full fallback.
    await workspace
      .getConfiguration('editor')
      .update('defaultColorDecorators', 'never', ConfigurationTarget.Workspace)
    report('Slow provider timeout without edits')
    await assertSlowProvider(0)
    report('Slow provider timeout with five edits')
    await assertSlowProvider(5)
    report('Provider recovery after timeout')
    await assertProviderRecovery(false)
    report('Provider replacement while blocked')
    await assertProviderRecovery(true)
  } finally {
    await window.showTextDocument(original)
  }
}

async function assertSlowProvider(edits: number) {
  const doc = await workspace.openTextDocument({
    language: 'plaintext',
    content: '#f00',
  })
  const uri = doc.uri.toString()
  const gate: PromiseWithResolvers<void> = Promise.withResolvers()
  let calls = 0
  const slow = languages.registerColorProvider('plaintext', {
    async provideDocumentColors(source) {
      if (source !== doc) {
        return []
      }

      calls++
      const version = source.version

      await gate.promise

      return version === source.version
        ? [new ColorInformation(new Range(0, 0, 0, 4), new Color(1, 0, 0, 1))]
        : []
    },
    provideColorPresentations() {
      return []
    },
  })

  try {
    const editor = await window.showTextDocument(doc)

    await stableCalls(() => calls)

    for (let i = 0; i < edits; i++) {
      const end = doc.positionAt(doc.getText().length)

      assertEqual(
        await editor.edit(edit => edit.insert(end, ' ')),
        true,
        'Expected edit',
      )
      await wait(180)
    }

    await wait(5300)
    await waitForHighlightState(uri, 1, 1)
    // Allow VS Code's independent requests at open and after typing.
    // The extension may have only one outstanding aggregate request.
    assertEqual(
      calls <= 4,
      true,
      `Too many blocked provider calls: ${String(calls)}`,
    )
    gate.resolve()
    await waitForHighlightState(uri, 1, 0)
  } finally {
    gate.resolve()
    slow.dispose()
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
  }
}

// The old provider either answers after disposal or remains blocked until
// the replacement has supplied coverage. The host itself also calls providers.
async function assertProviderRecovery(blocked: boolean) {
  const doc = await workspace.openTextDocument({
    language: 'plaintext',
    content: '#f00 #abc',
  })
  const uri = doc.uri.toString()
  const gate: PromiseWithResolvers<void> = Promise.withResolvers()
  let calls = 0
  const old = languages.registerColorProvider('plaintext', {
    async provideDocumentColors(source) {
      if (source !== doc) {
        return []
      }

      calls++
      await gate.promise

      return [
        new ColorInformation(new Range(0, 0, 0, 4), new Color(1, 0, 0, 1)),
      ]
    },
    provideColorPresentations() {
      return []
    },
  })
  let replacement: ReturnType<typeof singleProvider> | undefined

  try {
    const editor = await window.showTextDocument(doc)

    await stableCalls(() => calls)
    await wait(5100)
    await waitForHighlightState(uri, 2, 2)
    old.dispose()

    if (!blocked) {
      gate.resolve()
      await wait(800)
      await waitForHighlightState(uri, 2, 2)

      return
    }

    replacement = singleProvider(doc)
    assertEqual(
      await editor.edit(edit => edit.insert(doc.positionAt(9), ' #def')),
      true,
      'Edit while blocked',
    )
    const start = Date.now()

    await waitForHighlightState(uri, 3, 3)
    assertEqual(
      Date.now() - start < 1800,
      true,
      'Queued edits should paint before the slow timer',
    )
    await waitForHighlightState(uri, 3, 2)
  } finally {
    gate.resolve()
    old.dispose()
    replacement?.dispose()
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
  }
}
