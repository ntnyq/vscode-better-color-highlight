import type { Color, ColorInformation, TextDocument } from 'vscode'
import type { ColorMatch } from '../../engine/detection'
import type { createSwatchAdjustment } from './default-swatches'
import {
  DISPLAY_TIMEOUT,
  readHostColors,
  hasPendingColors,
} from './host-requests'
import { createDotMatcher, sameSwatch, swatchKey } from './swatch-color'

interface Coverage {
  adjust?: ReturnType<typeof createSwatchAdjustment>
  version: number
  excluded: Set<string>
  listeners: Set<() => void>
  notify?: ReturnType<typeof setTimeout>
  served: boolean
  scannedVersion?: number
  query?: Query
}

type Refresh = (isCurrent: () => boolean) => void | Promise<void>

interface Query {
  cancelled: PromiseWithResolvers<void>
  version: number
  signature: string
  result?: Promise<ColorInformation[]>
  own: ColorInformation[]
  sent: ColorInformation[]
  concurrent?: boolean
  refresh?: Refresh
}

const documents = new WeakMap<TextDocument, Coverage>()

/** Track provider changes only while an editor for this document is visible. */
export function observeSwatches(
  doc: TextDocument,
  listener: () => void,
  adjust?: Coverage['adjust'],
) {
  const state: Coverage = documents.get(doc) ?? {
    version: doc.version,
    served: true,
    excluded: new Set(),
    listeners: new Set(),
  }

  if (adjust) {
    state.adjust = adjust
  }

  documents.set(doc, state)
  state.listeners.add(listener)

  return () => {
    state.listeners.delete(listener)

    if (state.listeners.size === 0) {
      cancelSwatchQuery(doc)
      documents.delete(doc)
    }
  }
}

/**
 * Stop waiting for the aggregate command when its consumer goes away.
 * VS Code does not expose a cancellation token for executeCommand.
 */
export function cancelSwatchQuery(doc: TextDocument) {
  const state = documents.get(doc)

  if (!state) {
    return
  }

  clearTimeout(state.notify)
  state.query?.cancelled.resolve()
  state.query = undefined
}

/** Never invoke the aggregate command from a provider. Record our contribution
 * so the editor scan can distinguish it from ranges returned by other providers.
 */
export function coordinateSwatches(
  doc: TextDocument,
  colors: ColorInformation[],
  refresh: Refresh,
) {
  const state = documents.get(doc)

  if (!state) {
    return colors
  }

  if (state.version !== doc.version) {
    state.version = doc.version
    state.excluded = new Set()
    state.served = false
  }

  const result = filteredColors(colors, state.excluded)
  const query = state.query

  if (!query || query.version !== doc.version) {
    state.served = true
    // External requests can arrive in bursts from several visible splits.
    clearTimeout(state.notify)
    state.notify = setTimeout(() => {
      for (const listener of state.listeners) {
        listener()
      }
    }, 100)
  } else {
    // A concurrent host request may have already received unfiltered colors.
    if (query.refresh) {
      query.concurrent = state.scannedVersion === doc.version
      state.served = true
    }

    query.own = colors
    query.sent = result
    query.refresh = refresh
  }

  return result
}

// A split or host recheck often requests the same scan with the same exclusions.
// Weak keys keep the filtered array scoped to its native scan.
const filtered = new WeakMap<
  ColorInformation[],
  {
    excluded: ReadonlySet<string>
    result: ColorInformation[]
  }
>()

function filteredColors(
  colors: ColorInformation[],
  excluded: ReadonlySet<string>,
) {
  if (excluded.size === 0) {
    return colors
  }

  const cached = filtered.get(colors)

  if (cached?.excluded === excluded) {
    return cached.result
  }

  const result = colors.filter(color => !excluded.has(swatchKey(color)))

  filtered.set(colors, { excluded, result })

  return result
}

async function listRanges(doc: TextDocument, query: Query) {
  const colors = await readHostColors(
    doc,
    query.cancelled.promise,
    () => current(doc, query),
    () => {
      Object.assign(query, {
        own: [],
        sent: [],
        refresh: undefined,
        concurrent: false,
      })
      const state = documents.get(doc)

      if (state) {
        state.served = true
      }
    },
  )

  if (!current(doc, query)) {
    return []
  }

  if (!colors) {
    throw new Error('Missing host color result')
  }

  return (
    documents.get(doc)?.adjust?.(colors, query.refresh !== undefined) ?? colors
  )
}

/** If our distinct ranges form a majority, every possible contiguous placement
 * covers index extra. Verify the whole block before relying on its position.
 */
function contributionStart(
  ranges: ColorInformation[],
  sent: ColorInformation[],
) {
  const extra = ranges.length - sent.length

  if (extra < 0 || extra >= sent.length) {
    return -1
  }

  const anchor = sent.findIndex(color => sameSwatch(color, ranges[extra]))
  const start = extra - anchor

  return anchor !== -1 &&
    start >= 0 &&
    sent.every((color, i) => sameSwatch(color, ranges[start + i]))
    ? start
    : -1
}

function overlaps(ranges: ColorInformation[], query: Query, start: number) {
  const external = new Set<string>()

  for (let i = 0; i < ranges.length; i++) {
    if (i < start || i >= start + query.sent.length) {
      external.add(swatchKey(ranges[i]))
    }
  }

  const next = new Set<string>()

  if (external.size > 0) {
    for (const color of query.own) {
      const key = swatchKey(color)

      if (external.has(key)) {
        next.add(key)
      }
    }
  }

  return next
}

function competingRanges(
  ranges: ColorInformation[],
  own: ColorInformation[],
  excluded: Set<string>,
) {
  const next = new Set<string>()

  if (own.length === 0) {
    return next
  }

  // Our provider emits each range once. Count only our ranges, including
  // those previously withheld, without converting the entire document to offsets.
  const remaining = new Map<string, number>()

  for (const color of own) {
    const key = swatchKey(color)

    remaining.set(key, excluded.has(key) ? 0 : 1)
  }

  for (const color of ranges) {
    const key = swatchKey(color)
    const count = remaining.get(key)

    if (count === 0) {
      next.add(key)
    } else if (count === 1) {
      remaining.set(key, 0)
    }
  }

  return next
}

function current(doc: TextDocument, query: Query) {
  return (
    documents.get(doc)?.query === query &&
    doc.version === query.version &&
    !doc.isClosed
  )
}

/** Return the final order when it is known, otherwise request a host recheck. */
function resolveCoverage(
  doc: TextDocument,
  query: Query,
  ranges: ColorInformation[],
): ColorInformation[] | undefined {
  const state = documents.get(doc)

  if (!state || !current(doc, query)) {
    return []
  }

  const start = contributionStart(ranges, query.sent)
  const next =
    start < 0
      ? competingRanges(ranges, query.own, state.excluded)
      : overlaps(ranges, query, start)

  if (
    next.size === state.excluded.size &&
    [...next].every(key => state.excluded.has(key))
  ) {
    return ranges
  }

  state.excluded = next

  // Before the first host request after editing there is no registration
  // change. Replace only our verified block, preserving every external slot.
  if (!state.served && start >= 0) {
    return [
      ...ranges.slice(0, start),
      ...filteredColors(query.own, next),
      ...ranges.slice(start + query.sent.length),
    ]
  }

  return undefined
}

async function initialCoverage(doc: TextDocument, query: Query) {
  const ranges = await listRanges(doc, query)

  let resolved = resolveCoverage(doc, query, ranges)

  // Registration changes can cause the editor to call our provider during
  // a scan with an older provider list. Recheck once if no overlap already
  // requires a second pass.
  if (resolved && query.concurrent === true && current(doc, query)) {
    resolved = resolveCoverage(doc, query, await listRanges(doc, query))
  }

  return resolved
}

async function mergedRanges(doc: TextDocument, query: Query) {
  const state = documents.get(doc)

  if (!state) {
    return []
  }

  try {
    const resolved = await initialCoverage(doc, query)

    if (resolved) {
      return resolved
    }

    // After typing, the editor normally requests its colors after our scan.
    // Re-register only if the host may already have painted the old ranges.
    if (state.served) {
      await query.refresh?.(() => current(doc, query))

      if (!current(doc, query)) {
        return []
      }
    }

    // Removing a duplicate frees a slot and may change provider ordering.
    const refreshed = await listRanges(doc, query)

    return current(doc, query) ? refreshed : []
  } finally {
    if (state.query === query) {
      state.scannedVersion = query.version
      state.query = undefined
    }
  }
}

/** Split editors for the same document share the host request and its order. */
function queryRanges(
  doc: TextDocument,
  signature: string,
): Promise<ColorInformation[]> | undefined {
  const state = documents.get(doc)

  if (!state) {
    return undefined
  }

  const pending = state.query

  if (
    pending?.result &&
    pending.version === doc.version &&
    pending.signature === signature
  ) {
    return pending.result
  }

  const query: Query = {
    cancelled: Promise.withResolvers(),
    version: doc.version,
    signature,
    own: [],
    sent: [],
  }

  cancelSwatchQuery(doc)
  state.query = query
  query.result = mergedRanges(doc, query)

  return query.result
}

/** Yield overlapping native ranges even when the editor marker is not a dot. */
export async function reconcileSwatches(
  doc: TextDocument,
  signature: string,
): Promise<ColorInformation[] | undefined> {
  try {
    return await queryRanges(doc, signature)
  } catch {
    // Keep the extension's markers if the host cannot supply the merged list.
    return undefined
  }
}

/** Count every slot in VS Code's merged order before matching exact UTF-16 ranges. */
export async function coveredMatches(
  doc: TextDocument,
  matches: readonly ColorMatch[],
  { limit, runSignature }: { limit: number; runSignature: string },
  onSlow?: (expired: boolean) => void,
): Promise<Set<ColorMatch> | undefined> {
  if (!limit || matches.length === 0) {
    return undefined
  }

  // Do not restart the display delay on every edit behind a blocked host.
  if (hasPendingColors(doc)) {
    onSlow?.(true)
  }

  // Keep dots visible during slow requests and reconcile when the host replies.
  const timer = onSlow ? setTimeout(() => onSlow(false), 2000) : undefined
  // A display timeout releases stale coverage without abandoning the host slot.
  const timeout = onSlow
    ? setTimeout(() => onSlow(true), DISPLAY_TIMEOUT)
    : undefined

  try {
    const ranges = await reconcileSwatches(doc, runSignature)

    if (!ranges) {
      return undefined
    }

    const visible = new Map<string, Color[]>()

    for (const { range, color } of ranges.slice(0, limit)) {
      const key = `${doc.offsetAt(range.start)}:${doc.offsetAt(range.end)}`
      const colors = visible.get(key)

      if (colors) {
        colors.push(color)
      } else {
        visible.set(key, [color])
      }
    }

    const covers = createDotMatcher()

    return new Set(
      matches.filter(({ start, end, color }) => {
        const colors = visible.get(`${start}:${end}`)

        return colors !== undefined && covers(color, colors)
      }),
    )
  } finally {
    clearTimeout(timer)
    clearTimeout(timeout)
  }
}
