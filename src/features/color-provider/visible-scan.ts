import type { TextDocument } from 'vscode'
import type { ColorMatch } from '../../engine/detection'
import { parseResolvedColor } from '../../shared/color/presentation'
import { nativeColorMatches, MAX_DOCUMENT_COLOR_COUNT } from './native-matches'

type Matches = readonly ColorMatch[]

interface VisibleScan {
  readonly version: number
  readonly result: Promise<Matches>
}

const visible = new WeakMap<TextDocument, VisibleScan>()

/** The picker waits only for detection, never for the aggregate provider command. */
export function visibleMatches(document: TextDocument) {
  const scan = visible.get(document)

  // A picker request can arrive before the text watcher invalidates the old scan.
  return scan && scan.version === document.version ? scan.result : undefined
}

/** Share one pending or completed detector result across visible consumers. */
export function trackVisibleScan(
  document: TextDocument,
  refreshPicker?: () => void,
) {
  let previous: Matches | undefined
  let pending: PromiseWithResolvers<Matches> | undefined

  function invalidate() {
    if (pending && visibleMatches(document) === pending.promise) {
      return
    }

    if (visible.get(document)?.version !== document.version) {
      previous = undefined
    }

    pending?.resolve([])
    pending = Promise.withResolvers<Matches>()
    visible.set(document, {
      version: document.version,
      result: pending.promise,
    })
  }

  invalidate()

  return {
    invalidate,
    begin() {
      if (!pending) {
        invalidate()
      }
    },
    publish(matches: Matches) {
      // Avoid retaining unbounded detector output for a dense document.
      const retained =
        matches.length > MAX_DOCUMENT_COLOR_COUNT
          ? Array.from(
              nativeColorMatches(matches, true, parseResolvedColor),
              entry => entry.match,
            )
          : matches

      if (pending) {
        pending.resolve(retained)
        pending = undefined
      } else {
        visible.set(document, {
          version: document.version,
          result: Promise.resolve(retained),
        })
      }

      // VS Code observes text edits itself. A settings-only rescan needs a
      // provider refresh if it changes the colors on the unchanged document.
      const before = previous

      previous = retained

      if (refreshPicker && before && !samePickerMatches(before, retained)) {
        refreshPicker()
      }
    },
    dispose() {
      pending?.resolve([])
      visible.delete(document)
    },
  }
}

function samePickerMatches(before: Matches, after: Matches) {
  return (
    before.length === after.length &&
    before.every((match, index) => {
      const next = after[index]

      return (
        match.start === next.start &&
        match.end === next.end &&
        match.color === next.color &&
        match.editMode === next.editMode
      )
    })
  )
}
