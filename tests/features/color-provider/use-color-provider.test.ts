import { fromPartial } from '@total-typescript/shoehorn'
import type * as ReactiveVscode from 'reactive-vscode'
import { describe, expect, it, vi } from 'vitest'
import type * as Vscode from 'vscode'
import type * as ConfigModule from '../../../src/extension/config'
import type * as ProviderModule from '../../../src/features/color-provider/document-color-provider'

type DisposeFn = () => void

let deactivateHandler: DisposeFn = () => {}
const dispose = vi.fn<DisposeFn>()
const registerColorProvider = vi.fn<
  (selector: unknown, provider: unknown) => { dispose: DisposeFn }
>(() => ({
  dispose,
}))
const provideDocumentColors =
  vi.fn<typeof ProviderModule.provideDocumentColors>()
const provideColorPresentations =
  vi.fn<typeof ProviderModule.provideColorPresentations>()

vi.mock(import('../../../src/extension/config'), () =>
  fromPartial<typeof ConfigModule>({
    config: { enable: true, enableColorPicker: true, markerType: 'background' },
  }),
)

vi.mock(import('reactive-vscode'), () =>
  fromPartial<typeof ReactiveVscode>({
    ref(value: number) {
      return {
        value,
      }
    },
    watch(
      source: () => string,
      listener: (
        enabled: string,
        previous: undefined,
        cleanup: (fn: DisposeFn) => void,
      ) => void,
    ) {
      let stop: DisposeFn | undefined

      listener(source(), undefined, fn => {
        stop = fn
      })

      return () => stop?.()
    },
    onDeactivate(handler: DisposeFn) {
      deactivateHandler = handler
    },
  }),
)

vi.mock(import('vscode'), () =>
  fromPartial<typeof Vscode>({
    languages: { registerColorProvider },
  }),
)

vi.mock(
  import('../../../src/features/color-provider/document-color-provider'),
  () => ({
    provideColorPresentations,
    provideDocumentColors,
  }),
)

describe('useColorProvider', () => {
  it('batches concurrent refreshes and cancels registration on disposal', async () => {
    const { batchRefresh } =
      await import('../../../src/features/color-provider/use-color-provider')

    vi.useFakeTimers()

    try {
      const register = vi.fn<DisposeFn>()
      const batch = batchRefresh(register)
      const pending = Array.from({ length: 30 }, () => batch.refresh())

      await vi.runAllTimersAsync()
      await Promise.all(pending)
      expect(register).toHaveBeenCalledTimes(1)
      const last = batch.refresh()

      batch.dispose()
      await last
      await vi.runAllTimersAsync()
      expect(register).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('skips obsolete swatch queries without losing another editor’s refresh', async () => {
    const { batchRefresh } =
      await import('../../../src/features/color-provider/use-color-provider')

    vi.useFakeTimers()

    try {
      const register = vi.fn<DisposeFn>()
      const batch = batchRefresh(register)
      let visible = true
      const first = batch.refresh(() => visible)

      visible = false
      await vi.runAllTimersAsync()
      await first
      expect(register).not.toHaveBeenCalled()

      const stale = batch.refresh(() => false)
      const active = batch.refresh(() => true)

      await vi.runAllTimersAsync()
      await Promise.all([stale, active])
      expect(register).toHaveBeenCalledTimes(1)
      batch.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['background', true, false],
    ['dot-before', true, false],
    ['dot-after', true, false],
    ['dot-after', false, true],
  ] as const)(
    'keeps native providers untouched for %s (enabled %s, picker %s)',
    async (markerType, enable, enableColorPicker) => {
      const { config } = await import('../../../src/extension/config')
      const { useColorProvider } =
        await import('../../../src/features/color-provider/use-color-provider')
      const original = { ...config }

      try {
        registerColorProvider.mockClear()
        Object.assign(config, { enable, enableColorPicker, markerType })
        useColorProvider()
        expect(registerColorProvider).not.toHaveBeenCalled()
      } finally {
        deactivateHandler()
        Object.assign(config, original)
        dispose.mockClear()
      }
    },
  )

  it('registers and disposes the native provider', async () => {
    const { useColorProvider } =
      await import('../../../src/features/color-provider/use-color-provider')

    useColorProvider()

    expect(registerColorProvider).toHaveBeenCalledWith('*', {
      provideColorPresentations,
      provideDocumentColors: expect.any(Function) as unknown,
    })

    deactivateHandler()
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})
