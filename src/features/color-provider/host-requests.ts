import { commands, type ColorInformation, type TextDocument } from 'vscode'

export const DISPLAY_TIMEOUT = 5000
const REQUEST_TIMEOUT = 8000

// A VS Code command cannot be cancelled. One timed-out call may remain in
// flight while its replacement runs. Never orphan a third physical call.
class HostSlot {
  public pending = 0
  private latest?: { started: number; waiter?: PromiseWithResolvers<void> }

  public async wait(cancelled: Promise<void>) {
    const last = this.latest

    if (!last) {
      return
    }

    const remaining = REQUEST_TIMEOUT - (performance.now() - last.started)

    if (remaining <= 0) {
      return
    }

    last.waiter?.resolve()
    const waiter: PromiseWithResolvers<void> = Promise.withResolvers()

    last.waiter = waiter
    const timer = setTimeout(waiter.resolve, remaining)

    try {
      await Promise.race([waiter.promise, cancelled])
    } finally {
      clearTimeout(timer)

      if (last.waiter === waiter) {
        last.waiter = undefined
      }
    }
  }

  public async request(uri: TextDocument['uri']) {
    if (this.pending >= 2) {
      throw new Error('Color providers are still busy')
    }

    const call: NonNullable<HostSlot['latest']> = { started: performance.now() }

    this.latest = call
    this.pending++

    try {
      return await commands.executeCommand<ColorInformation[]>(
        'vscode.executeDocumentColorProvider',
        uri,
      )
    } finally {
      this.pending--

      if (this.latest === call) {
        this.latest = undefined
      }

      call.waiter?.resolve()
    }
  }
}

const slots = new WeakMap<TextDocument, HostSlot>()

export function hasPendingColors(doc: TextDocument) {
  return (slots.get(doc)?.pending ?? 0) > 0
}

async function readOnce(
  slot: HostSlot,
  uri: TextDocument['uri'],
  cancelled: Promise<void>,
) {
  const started = performance.now()
  const deadline: PromiseWithResolvers<void> = Promise.withResolvers()
  const timer = setTimeout(deadline.resolve, REQUEST_TIMEOUT)

  try {
    const colors = await Promise.race([
      slot.request(uri),
      cancelled,
      deadline.promise,
    ])

    // Each attempt has its own freshness window, including the confirmation.
    return performance.now() - started < DISPLAY_TIMEOUT ? colors : undefined
  } finally {
    clearTimeout(timer)
  }
}

/** Only the latest consumer can start a command or confirm an expired answer. */
export async function readHostColors(
  doc: TextDocument,
  cancelled: Promise<void>,
  current: () => boolean,
  reset: () => void,
) {
  const slot = slots.get(doc) ?? new HostSlot()

  slots.set(doc, slot)

  if (slot.pending) {
    await slot.wait(cancelled)

    if (!current()) {
      return
    }

    reset()
  }

  const colors = await readOnce(slot, doc.uri, cancelled)

  if (!current() || colors) {
    return colors
  }

  // Providers can disappear without an edit or an extension change. Discard
  // expired answers and ask once for the current list, even for an empty result.
  reset()

  return readOnce(slot, doc.uri, cancelled)
}
