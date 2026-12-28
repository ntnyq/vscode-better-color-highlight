import { isNonEmptyString } from '../../../shared/guards'
import type { ColorMatch, StrategyContext } from '../../detection'
import { findColorFunctions } from '../color-functions'
import { findHexARGB, findHexRGBA } from '../hex'
import { findNamedColors } from '../named-colors'
import { resolveDesignTokenColors } from './external-loader'
import { parseJsonDesignTokenDocument } from './json-document'
import { resolveLocalDesignTokenColors } from './resolver'

/**
 * Detect JSON design token color values.
 *
 * @param text - The JSON or JSONC text to scan
 * @param context - Optional strategy context
 * @returns Local string and structured color matches enabled by the mode
 */
export function findJsonDesignTokens(
  text: string,
  context?: StrategyContext & {
    readonly resolveDesignTokensAcrossFiles?: false
  },
): ColorMatch[]

/**
 * Detect JSON token colors with optional trusted external reference resolution.
 *
 * @param text - JSON or JSONC source with potential external aliases.
 * @param context - Cross-file settings, document path, and workspace trust.
 * @returns Local results or a promise when trusted external lookup is used.
 */
export function findJsonDesignTokens(
  text: string,
  context: StrategyContext & { readonly resolveDesignTokensAcrossFiles: true },
): ColorMatch[] | Promise<ColorMatch[]>

/**
 * Detect JSON token colors according to the document's matching mode.
 *
 * @param text - JSON or JSONC document to scan.
 * @param context - Detection policy and optional dependency settings.
 * @returns Matches for enabled token forms, or an empty list when detection is
 *   off.
 */
export function findJsonDesignTokens(
  text: string,
  context?: StrategyContext,
): ColorMatch[] | Promise<ColorMatch[]>

/**
 * Collect JSON string and structured token colors, resolving enabled aliases.
 *
 * @param text - Original document text used for source ranges.
 * @param context - Matching mode, reference tracing, and external read
 *   permissions.
 * @returns Deduplicated string and structured color matches.
 */
export function findJsonDesignTokens(
  text: string,
  context?: StrategyContext,
): ColorMatch[] | Promise<ColorMatch[]> {
  const mode = tokenMode(context)

  if (mode === 'off') {
    return []
  }

  const matches: ColorMatch[] = collectJsonMatches(text, mode, context)

  if (mode === 'token-values' || mode === 'all') {
    const document = parseJsonDesignTokenDocument(text)

    if (document) {
      const externalFilePath = getExternalFilePath(context)

      if (isNonEmptyString(externalFilePath)) {
        return resolveDesignTokenColors(document, {
          filePath: externalFilePath,
          locateReference: context?.locateReference,
          signal: context?.signal,
          workspaceReadBudget: context?.workspaceReadBudget,
        }).then(structuredMatches =>
          dedupeMatches([...matches, ...structuredMatches]),
        )
      }

      matches.push(
        ...resolveLocalDesignTokenColors(document, context?.locateReference),
      )
    }
  }

  return dedupeMatches(matches)
}

function tokenMode(context: StrategyContext | undefined) {
  return context?.designTokenJsonMode ?? 'token-values'
}

function collectJsonMatches(
  text: string,
  mode: 'token-values' | 'strings' | 'all',
  context: StrategyContext | undefined,
) {
  const matches: ColorMatch[] = []
  let pendingKey: string | undefined
  let pendingKeyHasDelimiter = false

  for (let index = 0; index < text.length; index++) {
    if (text[index] === '/') {
      const commentEnd = skipComment(text, index)

      if (commentEnd !== index) {
        index = commentEnd
        continue
      }
    }

    if (
      shouldClearPendingKey(text[index], pendingKey, pendingKeyHasDelimiter)
    ) {
      pendingKey = undefined
      pendingKeyHasDelimiter = false
    }

    if (startsPropertyValue(pendingKey, text, index)) {
      pendingKeyHasDelimiter = true
    }

    if (text[index] !== '"') {
      continue
    }

    const token = readString(text, index)

    if (!token) {
      continue
    }

    if (text[skipWhitespace(text, token.end + 1)] === ':') {
      pendingKey = token.content
      pendingKeyHasDelimiter = false
      index = token.end
      continue
    }

    if (shouldMatchValue(mode, pendingKey)) {
      matches.push(
        ...findWholeStringColor(token.raw, token.contentStart, context),
      )
    }

    pendingKey = undefined
    pendingKeyHasDelimiter = false
    index = token.end
  }

  return matches
}

function startsPropertyValue(
  pendingKey: string | undefined,
  text: string,
  index: number,
) {
  return pendingKey !== undefined && text[index] === ':'
}

/**
 * Return the root path only when trusted cross-file resolution is enabled.
 */
function getExternalFilePath(context?: StrategyContext): string | null {
  return context?.resolveDesignTokensAcrossFiles === true &&
    context.workspaceIsTrusted === true &&
    isNonEmptyString(context.filePath)
    ? context.filePath
    : null
}

/**
 * Decoded JSON string with the raw spelling needed for source offsets.
 */
interface JsonStringToken {
  /**
   * String value after processing JSON escapes.
   */
  readonly content: string

  /**
   * Document offset immediately after the opening quote.
   */
  readonly contentStart: number

  /**
   * Offset of the closing quote, exclusive of the string content.
   */
  readonly end: number

  /**
   * Text between the quotes with escape sequences preserved.
   */
  readonly raw: string
}

/**
 * Read a JSON string token starting at a quote character.
 *
 * @param text - Full JSON or JSONC source text
 * @param start - Offset of the opening quote
 * @returns Parsed string token, or null when the string is incomplete
 */
function readString(text: string, start: number): JsonStringToken | null {
  let index = start + 1

  while (index < text.length) {
    const char = text[index]

    if (char === '\\') {
      index += 2
      continue
    }

    if (char === '"') {
      const raw = text.slice(start + 1, index)

      return {
        content: decodeJsonString(raw),
        contentStart: start + 1,
        end: index,
        raw,
      }
    }

    index++
  }

  return null
}

/**
 * Skip a JSONC line or block comment.
 *
 * @param text - Full JSON or JSONC source text
 * @param start - Offset of a slash character
 * @returns Offset of the comment end, or the original offset when no comment starts
 */
function skipComment(text: string, start: number): number {
  if (text[start + 1] === '/') {
    const lineEnd = findLineEnd(text, start + 2)

    return lineEnd === -1 ? text.length : lineEnd
  }

  if (text[start + 1] === '*') {
    const blockEnd = text.indexOf('*/', start + 2)

    return blockEnd === -1 ? text.length : blockEnd + 1
  }

  return start
}

/**
 * Find the nearest line terminator from an offset.
 *
 * @param text - Source text to scan
 * @param start - Offset where scanning begins
 * @returns Offset of the next line terminator, or -1 when none exists
 */
function findLineEnd(text: string, start: number): number {
  const newline = text.indexOf('\n', start)
  const carriageReturn = text.indexOf('\r', start)

  if (newline === -1) {
    return carriageReturn
  }

  if (carriageReturn === -1) {
    return newline
  }

  return Math.min(newline, carriageReturn)
}

/**
 * Skip whitespace from a source offset.
 *
 * @param text - Source text to scan
 * @param start - Offset where scanning begins
 * @returns Offset of the first non-whitespace character
 */
function skipWhitespace(text: string, start: number): number {
  let index = start

  while (/\s/u.test(text[index] ?? '')) {
    index++
  }

  return index
}

/**
 * Check whether a pending JSON object key should be cleared.
 *
 * @param char - Current source character
 * @param key - Pending key captured from the last string token
 * @param hasDelimiter - Whether the key delimiter colon has been consumed
 * @returns Whether the pending key is no longer valid for the next value
 */
function shouldClearPendingKey(
  char: string | undefined,
  key: string | undefined,
  hasDelimiter: boolean,
): boolean {
  return (
    key !== undefined &&
    char !== '"' &&
    !(char === ':' && !hasDelimiter) &&
    !/\s/u.test(char ?? '')
  )
}

/**
 * Check whether a JSON string value should be color-matched for a mode.
 *
 * @param mode - JSON design token matching mode
 * @param key - Object key associated with the current value
 * @returns Whether the string value should be scanned for a whole color
 */
function shouldMatchValue(
  mode: 'token-values' | 'strings' | 'all',
  key: string | undefined,
): boolean {
  if (mode === 'strings' || mode === 'all') {
    return true
  }

  return isTokenValueKey(key)
}

/**
 * Check whether a JSON key is a design token value key.
 *
 * @param key - Object key to check
 * @returns Whether the key is value or $value
 */
function isTokenValueKey(key: string | undefined): boolean {
  return key === 'value' || key === '$value'
}

/**
 * Decode JSON string escape sequences best-effort.
 *
 * @param raw - Raw string content without surrounding quotes
 * @returns Decoded string content, or the raw value when decoding fails
 */
function decodeJsonString(raw: string): string {
  try {
    const value: unknown = JSON.parse(`"${raw}"`)

    if (typeof value === 'string') {
      return value
    }

    throw new Error('Expected JSON string')
  } catch {
    return raw
  }
}

/**
 * Find colors that occupy an entire JSON string value.
 *
 * @param rawValue - Raw encoded string content without surrounding quotes
 * @param contentStart - Offset of the raw string content in the source text
 * @param context - Optional strategy context
 * @returns Color matches mapped back to the original JSON source range
 */
function findWholeStringColor(
  rawValue: string,
  contentStart: number,
  context?: StrategyContext,
): ColorMatch[] {
  const value = decodeJsonString(rawValue)
  const namedColorContext: StrategyContext = {
    ...context,
    languageId: context?.languageId ?? 'json',
    namedColorMatchMode: 'always',
  }
  const findHex = context?.useARGB === true ? findHexARGB : findHexRGBA

  return [
    ...findHex(value, context),
    ...findColorFunctions(value),
    ...(context?.namedColorMatchMode === 'never'
      ? []
      : findNamedColors(value, namedColorContext)),
  ]
    .filter(match => match.start === 0 && match.end === value.length)
    .map(match => ({
      start: contentStart,
      end: contentStart + rawValue.length,
      color: match.color,
    }))
}

/**
 * Remove duplicate color matches while preserving first-seen order.
 *
 * @param matches - Color matches to deduplicate
 * @returns Deduplicated color matches
 */
function dedupeMatches(matches: ColorMatch[]): ColorMatch[] {
  const seen = new Set<string>()
  const deduped: ColorMatch[] = []

  for (const match of matches) {
    const key = `${match.start}:${match.end}:${match.color}`

    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    deduped.push(match)
  }

  return deduped
}
