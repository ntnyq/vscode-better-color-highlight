import { ref } from 'reactive-vscode'
import { type TextDocument, workspace, window, extensions } from 'vscode'
import { config } from '../../extension/config'
import { createSwatchAdjustment } from '../color-provider/default-swatches'
import { observeSwatches } from '../color-provider/swatch-coverage'

/** Observe the document's language and resource-specific swatch settings. */
export function useNativeDotLimit(
  doc: TextDocument,
  disposables: (() => void)[],
) {
  const settingsRef = ref(readSettings(doc))
  const revision = ref(0)
  const refresh = () => {
    revision.value++
  }
  const isFocused = observeActivity(doc, refresh, disposables)

  disposables.push(
    observeSwatches(
      doc,
      refresh,
      (host, picker) => settingsRef.value.adjust?.(host, picker) ?? host,
    ),
  )
  const settings = workspace.onDidChangeConfiguration(event => {
    if (
      event.affectsConfiguration('editor.colorDecorators', doc) ||
      event.affectsConfiguration('editor.colorDecoratorsLimit', doc) ||
      event.affectsConfiguration('editor.defaultColorDecorators')
    ) {
      settingsRef.value = readSettings(doc)
      revision.value++
    }
  })

  disposables.push(() => {
    settings.dispose()
  })

  function read() {
    const dots =
      config.markerType === 'dot-before' || config.markerType === 'dot-after'
    const picker = config.enableColorPicker
    const nativeLimit = dots || picker ? settingsRef.value.limit : 0

    return {
      nativeLimit,
      providerRevision: nativeLimit ? revision.value : 0,
      picker,
      dots,
    }
  }

  return Object.assign(read, { refresh, isFocused })
}

function observeActivity(
  doc: TextDocument,
  refresh: () => void,
  disposables: (() => void)[],
) {
  let focused = window.state.focused
  let activeWindow = window.state.active
  const installed = extensions.onDidChange(() => {
    if (focused && !config.enableColorPicker) {
      refresh()
    }
  })
  const focus = window.onDidChangeWindowState(event => {
    const resumed = event.active && !activeWindow

    activeWindow = event.active

    if (event.focused && (!focused || resumed) && !config.enableColorPicker) {
      refresh()
    }

    focused = event.focused
  })
  const active = window.onDidChangeActiveTextEditor(editor => {
    if (editor?.document === doc && !config.enableColorPicker) {
      refresh()
    }
  })

  disposables.push(() => {
    installed.dispose()
    focus.dispose()
    active.dispose()
  })

  return () => focused
}

function readSettings(doc: TextDocument) {
  const editor = workspace.getConfiguration('editor', doc)

  const key = 'defaultColorDecorators'
  const resource = workspace.getConfiguration('editor', doc.uri)
  const limit = editor.get<number>('colorDecoratorsLimit', 500)

  return {
    limit: editor.get<boolean>('colorDecorators', true) ? limit : 0,
    adjust: createSwatchAdjustment(
      doc,
      resource.get(key, 'auto'),
      editor.get(key, 'auto'),
      limit,
    ),
  }
}
