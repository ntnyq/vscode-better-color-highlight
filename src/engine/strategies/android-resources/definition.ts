import { isNonEmptyString, isCancelled } from '../../../shared/guards'
import type { ColorDefinitionTarget } from '../../definition/types'
import type { StrategyContext } from '../../detection'
import {
  type AndroidColorReference,
  parseAndroidColorReference,
  parseAndroidResourceDocument,
} from './parser'
import {
  type AndroidColorSource,
  getAndroidResourceLocation,
  loadAndroidColorSources,
  MAX_ANDROID_RESOURCE_FILE_SIZE,
} from './sources'

/**
 * Literal RGB or alpha-first HEX value that terminates an Android alias chain.
 */
const STATIC_ANDROID_COLOR = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu

/**
 * Maximum declarations visited per lookup, including the final color.
 */
const MAX_ALIAS_DEPTH = 64

/**
 * Follow an XML `@color/name` reference to a unique static declaration.
 * Every alias must be unqualified and unambiguous in the same resource root.
 *
 * @param text - Current resource XML snapshot.
 * @param offset - UTF-16 offset within the reference.
 * @param context - Resource location, trust state, and read constraints.
 * @returns A navigation target, or null if a unique static color cannot be
 *   resolved.
 */
export async function resolveAndroidColorDefinition(
  text: string,
  offset: number,
  context: StrategyContext,
): Promise<ColorDefinitionTarget | null> {
  if (!isNonEmptyString(context.filePath) || skipResource(context, text)) {
    return null
  }

  const location = getAndroidResourceLocation(context.filePath)

  if (!location) {
    return null
  }

  const document = parseAndroidResourceDocument(
    text,
    /^values(?:-|$)/u.test(location.directory),
  )
  const reference = document?.references.find(
    candidate => candidate.start <= offset && offset < candidate.end,
  )

  if (!document || !reference) {
    return null
  }

  const sources = await loadAndroidColorSources(text, document, {
    filePath: context.filePath,
    location,
    context,
  })

  if (!sources || isCancelled(context.signal)) {
    return null
  }

  return followAliases(reference, sources)
}

function followAliases(
  reference: AndroidColorReference,
  sources: ReadonlyMap<string, AndroidColorSource | null>,
) {
  const visited = new Set<string>()
  let name = reference.name

  for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth++) {
    if (visited.has(name)) {
      return null
    }

    visited.add(name)
    const source = sources.get(name)

    if (!isNonEmptyString(source?.value)) {
      return null
    }

    if (STATIC_ANDROID_COLOR.test(source.value)) {
      return {
        originRange: { start: reference.start, end: reference.end },
        targetFilePath: source.filePath,
        targetRange: source.range,
        targetSelectionRange: source.nameRange,
        targetText: source.text,
      }
    }

    const alias = parseAndroidColorReference(source.value)

    if (!isNonEmptyString(alias)) {
      return null
    }

    name = alias
  }

  return null
}

function skipResource(context: StrategyContext, text: string) {
  return (
    context.languageId !== 'xml' ||
    context.workspaceIsTrusted !== true ||
    isCancelled(context.signal) ||
    text.length > MAX_ANDROID_RESOURCE_FILE_SIZE ||
    new TextEncoder().encode(text).byteLength > MAX_ANDROID_RESOURCE_FILE_SIZE
  )
}
