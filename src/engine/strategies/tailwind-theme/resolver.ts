import { isNonEmptyString } from '../../../shared/guards'
import type { CssVarDeclaration } from '../css-vars/parser'
import { resolveTailwindColorValueImmediately } from './color'
import { createTailwindBasePalette } from './palette-v4'
import type {
  ParsedTailwindThemeSource,
  TailwindThemeDeclaration,
} from './parser'
import type {
  TailwindColorMode,
  TailwindColorTheme,
  TailwindRangedValue,
  TailwindThemeColor,
} from './types'

/**
 * Base palette selection before applying stylesheet declarations.
 */
export interface ResolveTailwindThemeOptions {
  /**
   * Use v4 in automatic mode when a source signals v4 syntax, otherwise v3.
   * @default 'auto'
   */
  readonly mode?: TailwindColorMode
}

/**
 * Theme lookup result with optional provenance for source navigation.
 */
export type TailwindResolvedColor = TailwindThemeColor

/**
 * Winning base or stylesheet value before resolving aliases.
 */
interface ThemeValueDefinition {
  /**
   * Whether a var() alias may refer to an ordinary CSS custom property.
   */
  readonly inline: boolean

  /**
   * Original declaration when the value came from a stylesheet.
   */
  readonly source?: TailwindRangedValue

  /**
   * Unresolved color expression or variable alias.
   */
  readonly value: string
}

/**
 * Color reached after following theme and custom property aliases.
 */
interface ResolvedThemeValue {
  /**
   * Terminal declaration when the resolved color has a source location.
   */
  readonly source?: TailwindRangedValue

  /**
   * Resolved rgb() or rgba() string before utility opacity is applied.
   */
  readonly value: string
}

/**
 * Ordered change that clears the color namespace, removes a name, or assigns a
 * value.
 */
type ThemeCascadeEvent =
  | {
      readonly kind: 'reset'
    }
  | {
      readonly kind: 'remove'
      readonly name: string
    }
  | {
      readonly definition: ThemeValueDefinition
      readonly kind: 'set'
      readonly name: string
    }

/**
 * Single var() alias with no fallback or surrounding expression.
 */
const EXACT_VAR_REGEX = /^var\(\s*(?<name>--[-\w]+)\s*\)$/u

/**
 * Maximum number of theme and property lookups along a single alias chain.
 */
const MAX_ALIAS_DEPTH = 32

/**
 * Merge parsed sources with the selected base palette and resolve colors.
 *
 * @param sources - Parsed stylesheets in cascade order.
 * @param options - Base palette selection policy.
 * @returns Resolvable colors and the palette mode selected for these sources.
 */
export function resolveTailwindTheme(
  sources: readonly ParsedTailwindThemeSource[],
  options: ResolveTailwindThemeOptions = {},
): Promise<TailwindColorTheme> {
  return Promise.resolve(resolveTailwindThemeImmediately(sources, options))
}

/**
 * Synchronously merge parsed sources for detectors that do not load files.
 *
 * @param sources - Parsed stylesheets in cascade order.
 * @param options - Palette selection policy applied before the cascade.
 * @returns A resolved theme using only the supplied sources and base palette.
 */
export function resolveTailwindThemeImmediately(
  sources: readonly ParsedTailwindThemeSource[],
  options: ResolveTailwindThemeOptions = {},
): TailwindColorTheme {
  const requestedMode = options.mode ?? 'auto'
  const hasV4Signal = sources.some(source => source.hasV4Signal)
  const mode = selectResolvedMode(requestedMode, hasV4Signal)
  const definitions = new Map<string, ThemeValueDefinition>()

  for (const [name, value] of createTailwindBasePalette(mode, hasV4Signal)) {
    definitions.set(name, { inline: false, value })
  }

  let hasColorNamespaceReset = false

  for (const event of createCascadeEvents(sources)) {
    if (event.kind === 'reset') {
      definitions.clear()
      hasColorNamespaceReset = true
    } else if (event.kind === 'remove') {
      definitions.delete(event.name)
    } else {
      definitions.set(event.name, event.definition)
    }
  }

  const customProperties = sources.flatMap(source => source.customProperties)
  const colors = new Map<string, TailwindThemeColor>()

  for (const [name, definition] of definitions) {
    const resolved = resolveDefinition(name, definition, {
      definitions,
      customProperties,
      stack: new Set(),
      depth: 0,
    })

    if (resolved) {
      colors.set(name, resolved)
    }
  }

  return {
    colors,
    hasColorNamespaceReset,
    hasV4Signal,
    mode,
  }
}

/**
 * Resolve one utility color name from an already resolved theme.
 *
 * @param theme - Result of applying theme declarations and resolving aliases.
 * @param name - Utility value without its prefix or opacity modifier.
 * @returns The matching color and optional declaration, or null for an absent
 *   name.
 */
export function resolveTailwindThemeColor(
  theme: TailwindColorTheme,
  name: string,
): Promise<TailwindResolvedColor | null> {
  return Promise.resolve(theme.colors.get(name) ?? null)
}

/**
 * Collect supported theme declarations as ordered cascade events.
 */
function createCascadeEvents(
  sources: readonly ParsedTailwindThemeSource[],
): ThemeCascadeEvent[] {
  const events: ThemeCascadeEvent[] = []

  for (const source of sources) {
    for (const declaration of source.themeDeclarations) {
      const event = createCascadeEvent(declaration)

      if (event) {
        events.push(event)
      }
    }
  }

  return events
}

/**
 * Convert a color theme declaration into a set, remove, or reset event.
 */
function createCascadeEvent(
  declaration: TailwindThemeDeclaration,
): ThemeCascadeEvent | null {
  const semanticValue = normalizeSemanticValue(declaration.value)

  if (declaration.name === '--*' || declaration.name === '--color-*') {
    return semanticValue === 'initial' ? { kind: 'reset' } : null
  }

  if (!declaration.name.startsWith('--color-')) {
    return null
  }

  const name = declaration.name.slice('--color-'.length)

  if (!name) {
    return null
  }

  if (semanticValue === 'initial') {
    return {
      kind: 'remove',
      name,
    }
  }

  return {
    kind: 'set',
    name,
    definition: {
      inline: declaration.inline,
      source: {
        filePath: declaration.filePath,
        range: declaration.range,
        value: declaration.value,
        valueRange: declaration.valueRange,
      },
      value: declaration.value,
    },
  }
}

/**
 * Resolve a theme color and its aliases with cycle and depth guards.
 */
function resolveDefinition(
  name: string,
  definition: ThemeValueDefinition,
  {
    definitions,
    customProperties,
    stack,
    depth,
  }: {
    definitions: ReadonlyMap<string, ThemeValueDefinition>
    customProperties: readonly CssVarDeclaration[]
    stack: Set<string>
    depth: number
  },
): ResolvedThemeValue | null {
  if (depth >= MAX_ALIAS_DEPTH || stack.has(`theme:${name}`)) {
    return null
  }

  const semanticValue = normalizeSemanticValue(definition.value)
  const direct = resolveTailwindColorValueImmediately(semanticValue)

  if (isNonEmptyString(direct)) {
    return {
      value: direct,
      ...(definition.source ? { source: definition.source } : {}),
    }
  }

  const alias = readAlias(semanticValue)

  if (!isNonEmptyString(alias)) {
    return null
  }

  const nextStack = new Set(stack).add(`theme:${name}`)

  if (alias.startsWith('--color-')) {
    const targetName = alias.slice('--color-'.length)
    const target = definitions.get(targetName)

    return target
      ? resolveDefinition(targetName, target, {
          definitions,
          customProperties,
          stack: nextStack,
          depth: depth + 1,
        })
      : null
  }

  return definition.inline
    ? resolveRegularProperty(alias, {
        definitions,
        customProperties,
        stack: nextStack,
        depth: depth + 1,
      })
    : null
}

function readAlias(semanticValue: string) {
  return EXACT_VAR_REGEX.exec(semanticValue)?.groups?.name
}

/**
 * Resolve a custom property color through guarded property and theme aliases.
 */
function resolveRegularProperty(
  name: string,
  {
    definitions,
    customProperties,
    stack,
    depth,
  }: {
    definitions: ReadonlyMap<string, ThemeValueDefinition>
    customProperties: readonly CssVarDeclaration[]
    stack: Set<string>
    depth: number
  },
): ResolvedThemeValue | null {
  if (depth >= MAX_ALIAS_DEPTH || stack.has(`property:${name}`)) {
    return null
  }

  const declaration = selectRegularProperty(name, customProperties)

  if (!declaration) {
    return null
  }

  const semanticValue = normalizeSemanticValue(declaration.value)
  const direct = resolveTailwindColorValueImmediately(semanticValue)

  if (isNonEmptyString(direct)) {
    return resolvedProperty(direct, declaration)
  }

  const alias = EXACT_VAR_REGEX.exec(semanticValue)?.groups?.name

  if (!isNonEmptyString(alias)) {
    return null
  }

  const nextStack = new Set(stack).add(`property:${name}`)

  if (alias.startsWith('--color-')) {
    const targetName = alias.slice('--color-'.length)
    const target = definitions.get(targetName)

    return target
      ? resolveDefinition(targetName, target, {
          definitions,
          customProperties,
          stack: nextStack,
          depth: depth + 1,
        })
      : null
  }

  return resolveRegularProperty(alias, {
    definitions,
    customProperties,
    stack: nextStack,
    depth: depth + 1,
  })
}

function resolvedProperty(
  direct: string,
  declaration: CssVarDeclaration,
): ResolvedThemeValue | null {
  return {
    value: direct,
    source: {
      filePath: declaration.filePath,
      range: {
        start: declaration.nameRange.start,
        end: declaration.valueRange.end,
      },
      value: declaration.value,
      valueRange: declaration.valueRange,
    },
  }
}

/**
 * Select by importance and source order only in an unambiguous context.
 */
function selectRegularProperty(
  name: string,
  declarations: readonly CssVarDeclaration[],
): CssVarDeclaration | null {
  const candidates = declarations.filter(
    declaration => declaration.name === name,
  )

  if (candidates.length === 0) {
    return null
  }

  const contexts = new Set(
    candidates.map(declaration =>
      JSON.stringify([declaration.selectorContext, declaration.atRuleContext]),
    ),
  )

  if (contexts.size !== 1) {
    return null
  }

  let selected = candidates[0]

  for (const candidate of candidates) {
    if (!selected.isImportant || candidate.isImportant) {
      selected = candidate
    }
  }

  return selected
}

/**
 * Resolve automatic palette selection from the presence of v4 signals.
 */
function selectResolvedMode(
  mode: TailwindColorMode,
  hasV4Signal: boolean,
): Exclude<TailwindColorMode, 'auto'> {
  if (mode !== 'auto') {
    return mode
  }

  return hasV4Signal ? 'v4' : 'v3'
}

/**
 * Remove CSS comments and surrounding whitespace before resolving a value.
 */
function normalizeSemanticValue(value: string): string {
  return value.replaceAll(/\/\*[\s\S]*?\*\//gu, ' ').trim()
}
