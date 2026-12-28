import { isNonEmptyString, isCancelled } from '../../shared/guards'
import { visitInOrder } from '../../shared/sequential'
import type { ColorDefinitionTarget } from '../definition/types'
import type { ColorMatch, StrategyContext } from '../detection'
import { resolveDirectColor } from './shared/direct-color'
import { toColorDefinitionTarget } from './shared/variable-definition'
import type {
  RangedVariableDefinition,
  VariableUsage,
} from './shared/variable-definition'

/**
 * Lexical Less scope populated before evaluating variable references.
 */
interface LessScope {
  /**
   * Enclosing block searched when this scope has no matching definition.
   */
  readonly parent?: LessScope

  /**
   * Last assignment to each name, visible even to earlier references.
   */
  readonly definitions: Map<string, RangedVariableDefinition>
}

/**
 * Less reference and the lexical scope where lookup begins.
 */
interface ScopedLessUsage extends VariableUsage {
  /**
   * Innermost block containing this reference.
   */
  readonly scope: LessScope
}

/**
 * Color and terminal declaration reached through a Less alias chain.
 */
interface ResolvedLessVariable {
  /**
   * Resolved CSS color string used for highlighting.
   */
  readonly color: string

  /**
   * Final color-valued binding used for navigation.
   */
  readonly definition: RangedVariableDefinition
}

/**
 * Scan Less variables and delimiters while consuming comments and strings as
 * whole tokens.
 */
const LESS_TOKEN_REGEX =
  /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)|@(?<name>[-\w]+)|[{}();[\]]/gu

/**
 * Collect lexical scopes before resolving references so the final assignment
 * in each scope is visible even to earlier usages (Less lazy evaluation).
 */
function collectLessVarUsages(
  text: string,
  filePath: string,
): ScopedLessUsage[] {
  return new LessBindings(text, filePath).collect()
}

/**
 * Resolve aliases in the reference's scope, caching each scoped name once.
 * An inherited alias can refer to a variable overridden in the child scope.
 */
function createLessVarResolver(context?: Partial<StrategyContext>) {
  const resolutions = new Map<
    LessScope,
    Map<string, ResolvedLessVariable | null>
  >()
  const literalColors = new Map<RangedVariableDefinition, string | null>()

  return async (
    usage: ScopedLessUsage,
  ): Promise<ResolvedLessVariable | null> => {
    let cache = resolutions.get(usage.scope)

    if (!cache) {
      cache = new Map()
      resolutions.set(usage.scope, cache)
    }

    const chain = followLessAlias(usage, cache, context)

    if (!chain) {
      return null
    }

    const { literal, literalValue, path } = chain
    let { resolved } = chain

    if (literal) {
      if (!literalColors.has(literal)) {
        literalColors.set(
          literal,
          await resolveDirectColor(literalValue, context),
        )
      }

      const color = literalColors.get(literal)

      resolved = isNonEmptyString(color) ? { color, definition: literal } : null
    }

    for (const visited of path) {
      cache.set(visited, resolved)
    }

    return isCancelled(context?.signal) ? null : resolved
  }
}

/**
 * Resolve a LESS reference to its color definition through scoped aliases.
 *
 * @param text - Less source containing the reference and its lexical scopes.
 * @param offset - Document offset within the variable reference.
 * @param context - Source identity and literal parsing settings.
 * @returns The terminal color declaration, or null if lookup fails.
 */
export async function resolveLessVarDefinition(
  text: string,
  offset: number,
  context?: Partial<StrategyContext>,
): Promise<ColorDefinitionTarget | null> {
  const usage = collectLessVarUsages(text, context?.filePath ?? '').find(
    item => offset >= item.originRange.start && offset < item.originRange.end,
  )

  if (!usage) {
    return null
  }

  const resolved = await createLessVarResolver(context)(usage)

  return resolved ? toColorDefinitionTarget(usage, resolved.definition) : null
}

/**
 * Detect Less variable colors using the nearest scope's final assignments.
 *
 * @param text - Less document containing the declarations and their usages.
 * @param context - Parsing settings and optional cancellation signal.
 * @returns Color-valued references, or an empty list on cancellation.
 */
export async function findLessVars(
  text: string,
  context?: StrategyContext,
): Promise<ColorMatch[]> {
  const usages = collectLessVarUsages(text, context?.filePath ?? '')
  const resolve = createLessVarResolver(context)
  const matches: ColorMatch[] = []

  const usageResult = await visitInOrder(usages, async usage => {
    const resolved = await resolve(usage)

    if (isCancelled(context?.signal)) {
      return []
    }

    if (resolved) {
      matches.push({ ...usage.originRange, color: resolved.color })
    }

    return undefined
  })

  if (usageResult !== undefined) {
    return usageResult
  }

  return matches
}

class LessBindings {
  private readonly text: string
  private readonly filePath: string
  private scope: LessScope = { definitions: new Map() }
  private scopeDepth = 0
  private expressionDepth = 0
  private pending:
    | {
        readonly name: string
        readonly start: number
        readonly valueStart: number
      }
    | undefined
  private readonly usages: ScopedLessUsage[] = []

  constructor(text: string, filePath: string) {
    this.text = text
    this.filePath = filePath
  }
  private assign(end: number) {
    if (!this.pending) {
      return
    }

    const { name, start, valueStart } = this.pending
    const rawValue = this.text.slice(valueStart, end)
    const value = rawValue.trim()
    const offset = valueStart + rawValue.length - rawValue.trimStart().length

    this.scope.definitions.set(name, {
      name,
      value,
      filePath: this.filePath,
      nameRange: { start, end: start + name.length + 1 },
      valueRange: { start: offset, end: offset + value.length },
    })
    this.pending = undefined
  }

  private isTrivia(source: string) {
    if (
      source.startsWith('/') ||
      source.startsWith('"') ||
      source.startsWith("'")
    ) {
      return true
    }

    if (source === '(' || source === '[') {
      this.expressionDepth++

      return true
    }

    if (source === ')' || source === ']') {
      this.expressionDepth = Math.max(0, this.expressionDepth - 1)

      return true
    }

    return false
  }
  private consume(token: RegExpExecArray) {
    const source = token[0]
    const start = token.index

    if (this.isTrivia(source)) {
      return true
    }

    if (source === '{' && this.expressionDepth === 0) {
      // Bound the parent chain searched for each variable in deeply nested Less.
      if (++this.scopeDepth > 256) {
        return false
      }

      this.pending = undefined
      this.scope = { parent: this.scope, definitions: new Map() }

      return true
    }

    if ((source === ';' || source === '}') && this.expressionDepth === 0) {
      this.assign(start)

      if (source === '}' && this.scope.parent) {
        this.scope = this.scope.parent
        this.scopeDepth--
      }

      return true
    }

    this.recordUsage(token, start, source)

    return true
  }
  private recordUsage(token: RegExpExecArray, start: number, source: string) {
    const name = token.groups?.name

    if (!isNonEmptyString(name) || /[-\w@]/u.test(this.text[start - 1] ?? '')) {
      return
    }

    const end = start + source.length
    const colon = this.text.slice(end).match(/^\s*:\s*/u)

    if (colon) {
      if (!this.pending && this.expressionDepth === 0) {
        this.pending = { name, start, valueStart: end + colon[0].length }
      }

      return
    }

    this.usages.push({ name, originRange: { start, end }, scope: this.scope })
  }
  collect() {
    for (const token of this.text.matchAll(LESS_TOKEN_REGEX)) {
      if (!this.consume(token)) {
        return []
      }
    }

    this.assign(this.text.length)

    return this.usages
  }
}

function findLessDefinition(usage: ScopedLessUsage, name: string) {
  let scope: LessScope | undefined = usage.scope

  while (scope && !scope.definitions.has(name)) {
    scope = scope.parent
  }

  const definition: RangedVariableDefinition | undefined =
    scope?.definitions.get(name)

  return definition
}

function followLessAlias(
  usage: ScopedLessUsage,
  cache: Map<string, ResolvedLessVariable | null>,
  context?: Partial<StrategyContext>,
) {
  const path = new Set<string>()
  let name: string | undefined = usage.name
  let resolved: ResolvedLessVariable | null = null

  let literal: RangedVariableDefinition | undefined
  let literalValue = ''

  while (!path.has(name)) {
    if (isCancelled(context?.signal)) {
      return null
    }

    if (cache.has(name)) {
      resolved = cache.get(name) ?? null
      break
    }

    path.add(name)
    const definition = findLessDefinition(usage, name)

    if (!definition) {
      break
    }

    const value: string = definition.value
      .replaceAll(/!important\b/gu, '')
      .trim()
    const alias: string | undefined =
      value.match(/^@(?<name>[-\w]+)$/u)?.groups?.name

    if (isNonEmptyString(alias)) {
      name = alias
      continue
    }

    literal = definition
    literalValue = value
    break
  }

  return {
    literal,
    literalValue,
    path,
    resolved,
  }
}
