import { isNonEmptyString, isCancelled } from '../../../shared/guards'
import { visitInOrder } from '../../../shared/sequential'
import type { ColorDefinitionTarget } from '../../definition/types'
import type { StrategyContext, ColorMatch } from '../../detection'
import { resolveDirectColor } from '../shared/direct-color'
import {
  type RangedVariableDefinition,
  type VariableUsage,
  toColorDefinitionTarget,
} from '../shared/variable-definition'
import {
  createScssResolveState,
  canResolveScssAcrossFiles,
} from './module-paths'
import {
  mergeMissingScssVarDefs,
  collectImportedScssVarDefs,
  collectUsedStarScssVarDefs,
  collectUsedScssModules,
} from './modules'
import { bindScssVariables } from './scope'

/**
 * Load dependency exports, then bind entry references using lexical scope and
 * assignment order. Both highlighting and navigation consume these bindings.
 */
async function bindEntryScssVariables(text: string, context?: StrategyContext) {
  const state = createScssResolveState(context)
  const definitions = new Map<string, RangedVariableDefinition>()

  if (canResolveScssAcrossFiles(context)) {
    mergeMissingScssVarDefs(
      definitions,
      await collectImportedScssVarDefs(text, context, state),
    )
    mergeMissingScssVarDefs(
      definitions,
      await collectUsedStarScssVarDefs(text, context, state),
    )

    for (const module of await collectUsedScssModules(text, context, state)) {
      for (const [name, definition] of module.varDefs) {
        definitions.set(`${module.namespace}.${name}`, definition)
      }
    }
  }

  return bindScssVariables(text, context?.filePath ?? '', definitions)
}

/**
 * Variable reference under the cursor, optionally qualified by a Sass module.
 */
interface ScssVarToken extends VariableUsage {
  /**
   * Module prefix before the dot in a qualified reference.
   */
  readonly namespace?: string
}

/**
 * Find a possibly namespaced SCSS variable reference at a document offset.
 */
function findScssVarTokenAtOffset(
  text: string,
  offset: number,
): ScssVarToken | null {
  const regex = /(?:(?<namespace>[-\w]+)\.)?\$(?<name>[-\w]+)/gu

  for (const match of text.matchAll(regex)) {
    const name = match.groups?.name

    if (!isNonEmptyString(name)) {
      continue
    }

    const start = match.index
    const end = start + match[0].length

    if (offset < start || offset >= end) {
      continue
    }

    if (/[-\w$.]/u.test(text[start - 1] ?? '')) {
      continue
    }

    if (/^\s*:/u.test(text.slice(end))) {
      continue
    }

    return {
      name,
      namespace: match.groups?.namespace,
      originRange: { start, end },
    }
  }

  return null
}

/**
 * Resolve the SCSS variable reference at an offset to its final color
 * declaration.
 *
 * @param text - Current SCSS document snapshot.
 * @param offset - Document offset within the variable or module-qualified
 *   reference.
 * @param context - Source path, load paths, and dependency permissions.
 * @returns A source link to the bound color declaration, or null if unresolved.
 */
export async function resolveScssVarDefinition(
  text: string,
  offset: number,
  context?: StrategyContext,
): Promise<ColorDefinitionTarget | null> {
  const usage = findScssVarTokenAtOffset(text, offset)

  if (!usage) {
    return null
  }

  const { usages } = await bindEntryScssVariables(text, context)
  const bound = usages.find(
    item => item.originRange.start === usage.originRange.start,
  )

  if (!bound || isCancelled(context?.signal)) {
    return null
  }

  const color = await resolveDirectColor(bound.definition.value, context)

  return isNonEmptyString(color) && !isCancelled(context?.signal)
    ? toColorDefinitionTarget(bound, bound.definition)
    : null
}

/**
 * Detect SCSS variable colors using the binding visible at each reference.
 *
 * @param text - SCSS document to bind in assignment order.
 * @param context - Source path, dependency settings, and cancellation state.
 * @returns Color-valued usages, or an empty list on cancellation.
 */
export async function findScssVars(
  text: string,
  context?: StrategyContext,
): Promise<ColorMatch[]> {
  const { usages } = await bindEntryScssVariables(text, context)
  const colors = new Map<RangedVariableDefinition, string | null>()
  const matches: ColorMatch[] = []

  const usageResult = await visitInOrder(usages, async usage => {
    if (isCancelled(context?.signal)) {
      return []
    }

    const { definition, originRange } = usage

    if (!colors.has(definition)) {
      colors.set(
        definition,
        await resolveDirectColor(definition.value, context),
      )
    }

    const color = colors.get(definition)

    if (isNonEmptyString(color)) {
      matches.push({ start: originRange.start, end: originRange.end, color })
    }

    return undefined
  })

  if (usageResult !== undefined) {
    return usageResult
  }

  return isCancelled(context?.signal) ? [] : matches
}
