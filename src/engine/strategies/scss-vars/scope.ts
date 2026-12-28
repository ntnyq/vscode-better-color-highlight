import { isNonEmptyString } from '../../../shared/guards'
import type {
  RangedVariableDefinition,
  VariableUsage,
} from '../shared/variable-definition'

/**
 * SCSS block and the bindings available while processing it in source order.
 */
interface ScssScope {
  /**
   * Local bindings indexed by normalized Sass variable name.
   */
  readonly definitions: Map<string, RangedVariableDefinition>

  /**
   * Whether to bind assignments, invalidate uncertain values, or defer
   * evaluation.
   */
  readonly kind: 'static' | 'dynamic' | 'deferred'
}

/**
 * SCSS reference bound to the declaration visible at its source position.
 */
export interface BoundScssUsage extends VariableUsage {
  /**
   * Binding captured at the usage site before later reassignments.
   */
  readonly definition: RangedVariableDefinition
}

/**
 * Scan qualified Sass variables and scope delimiters while skipping comments
 * and strings.
 */
const TOKEN_REGEX =
  /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|(?:(?<namespace>[-\w]+)\.)?\$(?<name>[-\w]+)|[{}();[\]]/gu

/**
 * Maximum number of active SCSS scopes including the root.
 */
const MAX_SCOPE_DEPTH = 256

/**
 * Normalize variable names while preserving underscore-sensitive namespaces.
 */
function normalizeScssVariableKey(name: string): string {
  const memberStart = name.lastIndexOf('.') + 1

  return (
    name.slice(0, memberStart) + name.slice(memberStart).replaceAll('_', '-')
  )
}

/**
 * Bind references in source order. Aliases retain their value at assignment,
 * and only the root scope is exported to importing stylesheets.
 *
 * @param text - SCSS source to process in assignment order.
 * @param filePath - Source identity attached to local declarations.
 * @param initialDefinitions - Bindings available in the root scope before
 *   scanning.
 * @param privateDefinitions - Fallback bindings visible locally but excluded
 *   from the initial exports.
 * @returns Root bindings and resolved usages, both empty if the scope limit is
 *   exceeded.
 */
export function bindScssVariables(
  text: string,
  filePath: string,
  initialDefinitions: ReadonlyMap<string, RangedVariableDefinition> = new Map(),
  privateDefinitions: ReadonlyMap<string, RangedVariableDefinition> = new Map(),
): {
  readonly definitions: Map<string, RangedVariableDefinition>
  readonly usages: readonly BoundScssUsage[]
} {
  return new ScssBindings(
    text,
    filePath,
    initialDefinitions,
    privateDefinitions,
  ).collect()
}

function parseAssignment(rawValue: string) {
  let value = rawValue.trim()
  let isDefault = false
  let isGlobal = false

  for (let index = 0; index < 2; index++) {
    const flag = value.match(/\s*!(?<flag>default|global)\s*$/u)

    if (!flag) {
      break
    }

    isDefault ||= flag.groups?.flag === 'default'
    isGlobal ||= flag.groups?.flag === 'global'
    value = value.slice(0, flag.index).trimEnd()
  }

  return {
    value,
    isGlobal,
    isDefault,
  }
}

class ScssBindings {
  private readonly text: string
  private readonly filePath: string
  private readonly root: ScssScope
  private readonly scopes: ScssScope[]
  private readonly privateDefinitions: ReadonlyMap<
    string,
    RangedVariableDefinition
  >
  private readonly usages: BoundScssUsage[] = []
  private statementStart = 0
  private expressionDepth = 0
  private pending:
    | {
        readonly name: string
        readonly start: number
        readonly valueStart: number
      }
    | undefined

  constructor(
    text: string,
    filePath: string,
    initialDefinitions: ReadonlyMap<string, RangedVariableDefinition>,
    privateDefinitions: ReadonlyMap<string, RangedVariableDefinition>,
  ) {
    this.text = text
    this.filePath = filePath
    this.privateDefinitions = privateDefinitions
    this.root = {
      definitions: new Map(
        [...initialDefinitions].map(([name, definition]) => [
          normalizeScssVariableKey(name),
          definition,
        ]),
      ),
      kind: 'static',
    }
    this.scopes = [this.root]
  }
  private currentScope(): ScssScope {
    return this.scopes[this.scopes.length - 1]
  }

  private lookup(initialName: string): RangedVariableDefinition | undefined {
    let name = initialName

    name = normalizeScssVariableKey(name)

    for (let index = this.scopes.length - 1; index >= 0; index--) {
      const definition = this.scopes[index].definitions.get(name)

      if (definition) {
        return definition
      }
    }

    return this.privateDefinitions.get(name)
  }

  private assign(end: number) {
    if (!this.pending) {
      return
    }

    const { name: sourceName, start, valueStart } = this.pending
    const name = normalizeScssVariableKey(sourceName)

    this.pending = undefined
    const rawValue = this.text.slice(valueStart, end)
    const { value, isGlobal, isDefault } = parseAssignment(rawValue)
    const scope = this.currentScope()

    if (scope.kind === 'deferred') {
      return
    }

    const previous = isGlobal
      ? this.root.definitions.get(name)
      : this.lookup(name)

    if (keepDefault(isDefault, previous)) {
      return
    }

    const { declaration, target } = this.resolveAssignment(
      sourceName,
      start,
      valueStart,
      { rawValue, value },
    )

    if (scope.kind === 'dynamic') {
      // Control-flow assignment may mutate an outer binding. Its outcome is
      // unknown without executing Sass, so invalidate that binding instead.
      const owner = isGlobal
        ? this.root
        : this.scopes.findLast(item => item.definitions.has(name))

      owner?.definitions.set(name, { ...declaration, value: '' })

      return
    }

    const owner = isGlobal ? this.root : scope

    owner.definitions.set(name, target ?? { ...declaration, value: '' })
  }

  private openScope(start: number) {
    const prelude = this.text.slice(this.statementStart, start)
    let kind = this.currentScope().kind

    if (kind === 'static') {
      if (/@(?:mixin|function|include)\b/u.test(prelude)) {
        kind = 'deferred'
      } else if (/@(?:if|else|each|for|while)\b/u.test(prelude)) {
        kind = 'dynamic'
      }
    }

    this.scopes.push({ definitions: new Map(), kind })
  }

  private resolveAssignment(
    sourceName: string,
    start: number,
    valueStart: number,
    { rawValue, value }: { rawValue: string; value: string },
  ) {
    const valueOffset =
      valueStart + rawValue.length - rawValue.trimStart().length
    const declaration: RangedVariableDefinition = {
      name: sourceName,
      filePath: this.filePath,
      nameRange: { start, end: start + sourceName.length + 1 },
      valueRange: { start: valueOffset, end: valueOffset + value.length },
      value: value.replaceAll(/!important\b/gu, '').trim(),
    }
    const alias = declaration.value.match(
      /^(?:(?<namespace>[-\w]+)\.)?\$(?<name>[-\w]+)$/u,
    )?.groups
    const target = alias
      ? this.lookup(
          `${alias.namespace ? `${alias.namespace}.` : ''}${alias.name}`,
        )
      : declaration

    return {
      declaration,
      target,
    }
  }

  private isTrivia(source: string, start: number) {
    if (source.startsWith('//') || source.startsWith('/*')) {
      if (!this.text.slice(this.statementStart, start).trim()) {
        this.statementStart = start + source.length
      }

      return true
    }

    if (source.startsWith('"') || source.startsWith("'")) {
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

    if (this.isTrivia(source, start)) {
      return true
    }

    if (source === ';' || source === '}') {
      if (this.expressionDepth > 0) {
        return true
      }

      this.assign(start)

      if (source === '}' && this.scopes.length > 1) {
        this.scopes.pop()
      }

      this.statementStart = start + 1

      return true
    }

    if (source === '{') {
      if (this.scopes.length >= MAX_SCOPE_DEPTH) {
        return false
      }

      this.openScope(start)
      this.statementStart = start + 1

      return true
    }

    this.recordUsage(token, start, source)

    return true
  }
  private canAssign(namespace?: string) {
    return (
      !isNonEmptyString(namespace) &&
      this.expressionDepth === 0 &&
      !this.pending
    )
  }
  private recordUsage(token: RegExpExecArray, start: number, source: string) {
    const { name, namespace } = token.groups ?? {}

    if (
      !isNonEmptyString(name) ||
      /[-\w$.]/u.test(this.text[start - 1] ?? '')
    ) {
      return
    }

    const end = start + source.length
    const colon = this.text.slice(end).match(/^\s*:\s*/u)

    if (colon && this.canAssign(namespace)) {
      this.pending = { name, start, valueStart: end + colon[0].length }

      return
    }

    if (colon || this.currentScope().kind !== 'static') {
      return
    }

    const definition = this.lookup(qualifiedName(namespace, name))

    if (definition) {
      this.usages.push({ name, originRange: { start, end }, definition })
    }
  }
  collect() {
    for (const token of this.text.matchAll(TOKEN_REGEX)) {
      if (!this.consume(token)) {
        return {
          definitions: new Map<string, RangedVariableDefinition>(),
          usages: [],
        }
      }
    }

    return {
      definitions: this.root.definitions,
      usages: this.usages,
    }
  }
}

function qualifiedName(namespace: string | undefined, name: string): string {
  return isNonEmptyString(namespace) ? `${namespace}.${name}` : name
}

function keepDefault(
  isDefault: boolean,
  previous: RangedVariableDefinition | undefined,
) {
  return isDefault && previous !== undefined && previous.value !== 'null'
}
