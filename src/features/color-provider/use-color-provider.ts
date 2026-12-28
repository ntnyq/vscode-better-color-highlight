import { onDeactivate, ref, watch } from 'reactive-vscode'
import { languages } from 'vscode'
import { config } from '../../extension/config'
import {
  provideColorPresentations,
  provideDocumentColors,
} from './document-color-provider'
import { coordinateSwatches } from './swatch-coverage'

/**
 * Register VS Code's optional native document color provider.
 */
export function useColorProvider() {
  // VS Code recomputes swatches on provider changes, even without a text edit.
  const revision = ref(0)
  const batch = batchRefresh(() => {
    revision.value++
  })
  const refresh = batch.refresh
  const stop = watch(
    // Even an empty wildcard provider suppresses VS Code's fallback colors.
    // Dot markers read the merged host ranges independently of registration.
    () =>
      config.enable && config.enableColorPicker
        ? `picker:${revision.value}`
        : '',
    (mode, _previous, onCleanup) => {
      if (!mode) {
        return
      }

      const disposable = languages.registerColorProvider('*', {
        provideColorPresentations,
        async provideDocumentColors(document, token) {
          const version = document.version
          const colors = await provideDocumentColors(document, token)

          if (
            version !== document.version ||
            document.isClosed ||
            token.isCancellationRequested
          ) {
            return []
          }

          return coordinateSwatches(document, colors, refresh)
        },
      })

      onCleanup(() => {
        disposable.dispose()
      })
    },
    // A coverage recheck must see the replacement provider immediately.
    { immediate: true, flush: 'sync' },
  )

  onDeactivate(() => {
    batch.dispose()
    stop()
  })

  return batch.schedule
}

/** Combine cross-document changes into one registration and await it before rechecking. */
export function batchRefresh(refresh: () => void) {
  let pending: PromiseWithResolvers<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const requests = new Set<() => boolean>()

  function flush() {
    const batch = pending

    pending = undefined

    // A tab can close or change before this batch reaches the host.
    const active = [...requests].some(current => current())

    requests.clear()

    if (!disposed && active) {
      refresh()
    }

    batch?.resolve()
  }

  function schedule(current: () => boolean = alwaysCurrent) {
    if (disposed) {
      return
    }

    requests.add(current)

    if (!pending) {
      pending = Promise.withResolvers()
      timer = setTimeout(flush, 40)
    }
  }

  function refreshAndWait(current?: () => boolean) {
    schedule(current)

    return pending?.promise ?? Promise.resolve()
  }

  return {
    schedule,
    refresh: refreshAndWait,
    dispose() {
      disposed = true
      clearTimeout(timer)
      flush()
    },
  }
}

function alwaysCurrent() {
  return true
}
