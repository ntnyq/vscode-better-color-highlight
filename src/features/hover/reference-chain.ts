import type {
  ColorReference,
  ColorReferenceLocation,
  ReferenceLocator,
} from '../../engine/detection'
import { isNonEmptyString } from '../../shared/guards'
import { basenameWorkspacePath } from '../../shared/workspace/file-system'

/**
 * Maximum reference rows across all branches of one hover. This leaves room
 * for a full 32-edge DTCG chain while bounding branching CSS expressions.
 */
const MAX_VISIBLE_REFERENCES = 40

/**
 * Maximum UTF-16 length of a token name or filename before adding an ellipsis.
 */
const MAX_LABEL_LENGTH = 160

/**
 * Index each source at most once per scan. Only coordinates survive in the
 * hover cache, so cached matches do not retain external document snapshots.
 *
 * @param documentPath - Default path or URI for local declarations.
 * @param documentText - Source snapshot for the current document.
 * @returns A locator that maps valid offsets to one-based source coordinates.
 */
export function createReferenceLocator(
  documentPath: string,
  documentText: string,
): ReferenceLocator {
  const indexes = new Map<string, number[]>()

  return (offset, path, sourceText) => {
    const filePath = path ?? documentPath
    const text =
      sourceText ?? (filePath === documentPath ? documentText : undefined)

    if (text === undefined || offset < 0 || offset > text.length) {
      return undefined
    }

    return getLineStarts(indexes, filePath, text, offset)
  }
}

function getLineStarts(
  indexes: Map<string, number[]>,
  filePath: string,
  text: string,
  offset: number,
) {
  let starts = indexes.get(filePath)

  if (!starts) {
    starts = [0]

    for (const match of text.matchAll(/\r\n?|\n/gu)) {
      starts.push(match.index + match[0].length)
    }

    indexes.set(filePath, starts)
  }

  let low = 0
  let high = starts.length

  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2)

    if (starts[middle] <= offset) {
      low = middle
    } else {
      high = middle
    }
  }

  return {
    filePath,
    line: low + 1,
    column: offset - starts[low] + 1,
  }
}

/**
 * Render aliases in resolution order and keep sibling inputs at the same level.
 *
 * @param references - Resolved inputs in source order.
 * @param hex - Final color after evaluating all inputs.
 * @param definitionLink - Optional link builder for a declaration location.
 * @returns Markdown with the bounded reference tree and final HEX value.
 */
export function formatReferenceChain(
  references: readonly ColorReference[],
  hex: string,
  definitionLink?: (location: ColorReferenceLocation) => string | undefined,
): string {
  const lines: string[] = []
  const state = { truncated: false }

  function visit(inputs: readonly ColorReference[], depth: number) {
    for (const input of inputs) {
      if (lines.length >= MAX_VISIBLE_REFERENCES) {
        state.truncated = true

        return
      }

      // Cap indentation at eight levels so deep aliases still fit the hover.
      const prefix = depth
        ? `${'\u00A0\u00A0'.repeat(Math.min(depth, 8))}→ `
        : ''
      const name = formatCodeLabel(input.name)
      let line = prefix + name

      if (input.fallback === true) {
        line += ' (fallback)'
      } else if (input.location) {
        const { filePath, line: lineNumber } = input.location
        const label = formatCodeLabel(
          basenameWorkspacePath(filePath),
          `:${lineNumber}`,
        )
        const link = definitionLink?.(input.location)

        line += isNonEmptyString(link)
          ? ` · [${label}](${link} "Go to Definition")`
          : ` · ${label}`
      }

      lines.push(line)

      if (input.children) {
        visit(input.children, depth + 1)
      }
    }
  }

  visit(references, 0)

  if (state.truncated) {
    lines.push('…')
  }

  // Even a single input can be transformed by a color function.
  lines.push(`Result → \`${hex}\``)

  return `**Reference chain**\n\n${lines.join('  \n')}`
}

/**
 * Keep arbitrary token keys and filenames inside a single inline code span
 * in Markdown that also contains trusted command links and theme icons.
 */
function formatCodeLabel(value: string, suffix = ''): string {
  const label =
    value.length > MAX_LABEL_LENGTH
      ? `${value.slice(0, MAX_LABEL_LENGTH)}…`
      : value

  return `\`${label.replaceAll(
    /[\p{Cc}\p{Zl}\p{Zp}`[\]\\]|\$(?=\()/gu,
    char => `\\u${char.codePointAt(0)?.toString(16).padStart(4, '0')}`,
  )}${suffix}\``
}
