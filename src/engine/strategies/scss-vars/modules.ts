import { isNonEmptyString, isCancelled } from '../../../shared/guards'
import { visitInOrder } from '../../../shared/sequential'
import {
  basenameWorkspacePath,
  extnameWorkspacePath,
} from '../../../shared/workspace/file-system'
import type { StrategyContext } from '../../detection'
import type { RangedVariableDefinition } from '../shared/variable-definition'
import {
  type ScssResolveState,
  resolveScssModulePath,
  readCachedScssFile,
} from './module-paths'
import { bindScssVariables } from './scope'

/**
 * Regex for SCSS `@use` statements with optional namespace aliases.
 */
const SCSS_USE_REGEX =
  /@use\s+(?<quote>["'])(?<path>[^"']+)\k<quote>(?:\s+as\s+(?<namespace>[-\w*]+))?\s*;/gu

/**
 * Regex for SCSS `@forward` statements.
 */
const SCSS_FORWARD_REGEX =
  /@forward\s+(?<quote>["'])(?<path>[^"']+)\k<quote>\s*;/gu

/**
 * Regex for legacy SCSS `@import` statements.
 */
const SCSS_IMPORT_REGEX =
  /@import\s+(?<quote>["'])(?<path>[^"']+)\k<quote>\s*;/gu

/**
 * Match dependency directives only outside comments and string literals.
 *
 * @yields {RegExpMatchArray} Each real directive with its captured path and namespace
 */
function* findScssDirectives(text: string, directive: RegExp) {
  const ignored =
    /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)/u
  const tokens = new RegExp(`${ignored.source}|${directive.source}`, 'gu')

  for (const match of text.matchAll(tokens)) {
    if (isNonEmptyString(match.groups?.path)) {
      yield match
    }
  }
}

/**
 * Maximum recursive depth for SCSS dependency resolution.
 */
const MAX_SCSS_RESOLVE_DEPTH = 5

/**
 * Maximum number of SCSS dependency files to read per strategy run.
 */
const MAX_SCSS_RESOLVE_FILES = 32

/**
 * Resolved SCSS module metadata and exported variable definitions.
 */
interface ScssModule {
  /**
   * Absolute file path for the resolved module.
   */
  readonly filePath: string

  /**
   * Namespace used by `@use` references.
   */
  readonly namespace: string

  /**
   * Variable definitions exported by the module.
   */
  readonly varDefs: Map<string, RangedVariableDefinition>
}

/**
 * Infer a Sass module namespace from an import specifier.
 *
 * @param specifier - The raw Sass module specifier
 * @returns The namespace Sass would use by default
 */
function getScssNamespace(specifier: string): string {
  const normalized = specifier.replaceAll(/[/\\]+$/gu, '')
  const fileName = basenameWorkspacePath(normalized)
  const ext = extnameWorkspacePath(fileName)
  const bareName = ext ? fileName.slice(0, -ext.length) : fileName

  return bareName.replace(/^_/u, '')
}

/**
 * Merge source variable definitions into a target without overriding target values.
 *
 * @param target - The target variable definition map
 * @param source - The source variable definition map
 */
export function mergeMissingScssVarDefs(
  target: Map<string, RangedVariableDefinition>,
  source: Map<string, RangedVariableDefinition>,
) {
  for (const [name, value] of source) {
    if (!target.has(name)) {
      target.set(name, value)
    }
  }
}

/**
 * Load a Sass module and collect variables exported directly or through imports/forwards.
 *
 * @param fromFilePath - The file path containing the Sass statement
 * @param specifier - The raw Sass module specifier
 * @param namespace - The namespace assigned to the module
 * @param state - Shared resolver state for bounds and cycle detection
 * @param depth - Current recursive resolution depth
 * @returns The loaded module, or null when resolution is skipped or fails
 */
async function loadScssModule(
  fromFilePath: string,
  specifier: string,
  {
    namespace,
    state,
    depth = 0,
  }: { namespace: string; state: ScssResolveState; depth?: number },
): Promise<ScssModule | null> {
  if (exceedsModuleLimit(state, depth)) {
    return null
  }

  const filePath = await resolveScssModulePath(fromFilePath, specifier, state)

  if (isCancelled(state.signal)) {
    return null
  }

  if (!isNonEmptyString(filePath) || state.resolvingFiles.has(filePath)) {
    return null
  }

  try {
    state.resolvingFiles.add(filePath)
    state.recordRead()

    const text = await readCachedScssFile(
      filePath,
      state.workspaceReadBudget,
      state.signal,
    )

    if (isCancelled(state.signal)) {
      return null
    }

    if (text === null) {
      return null
    }

    const { varDefs, privateDefinitions } = await collectModuleDefinitions(
      text,
      filePath,
      state,
      depth,
    )

    const { definitions } = bindScssVariables(
      text,
      filePath,
      varDefs,
      privateDefinitions,
    )

    for (const [name, definition] of definitions) {
      if (definition.filePath === filePath) {
        definitions.set(name, { ...definition, sourceText: text })
      }
    }

    return {
      filePath,
      namespace,
      varDefs: definitions,
    }
  } finally {
    state.resolvingFiles.delete(filePath)
  }
}

function exceedsModuleLimit(state: ScssResolveState, depth: number) {
  return (
    isCancelled(state.signal) ||
    depth >= MAX_SCSS_RESOLVE_DEPTH ||
    state.filesRead >= MAX_SCSS_RESOLVE_FILES
  )
}

async function collectModuleDefinitions(
  text: string,
  filePath: string,
  state: ScssResolveState,
  depth: number,
) {
  const varDefs = new Map<string, RangedVariableDefinition>()
  const importedVarDefs = await collectImportedScssVarDefs(
    text,
    { languageId: 'scss', filePath },
    state,
    depth + 1,
  )
  const forwardedVarDefs = await collectForwardedScssVarDefs(
    filePath,
    text,
    state,
    depth + 1,
  )

  for (const [name, value] of importedVarDefs) {
    if (!varDefs.has(name)) {
      varDefs.set(name, value)
    }
  }

  for (const [name, value] of forwardedVarDefs) {
    if (!varDefs.has(name)) {
      varDefs.set(name, value)
    }
  }

  const context = { languageId: 'scss', filePath }
  const privateDefinitions = await collectUsedStarScssVarDefs(
    text,
    context,
    state,
    depth + 1,
  )

  for (const module of await collectUsedScssModules(
    text,
    context,
    state,
    depth + 1,
  )) {
    for (const [name, definition] of module.varDefs) {
      privateDefinitions.set(`${module.namespace}.${name}`, definition)
    }
  }

  return {
    varDefs,
    privateDefinitions,
  }
}

/**
 * Collect variable definitions forwarded by a Sass module.
 *
 * @param filePath - The module file path containing forward statements
 * @param text - The module source text
 * @param state - Shared resolver state for bounds and cycle detection
 * @param depth - Current recursive resolution depth
 * @returns Forwarded names mapped to their source declarations
 */
async function collectForwardedScssVarDefs(
  filePath: string,
  text: string,
  state: ScssResolveState,
  depth: number,
): Promise<Map<string, RangedVariableDefinition>> {
  const varDefs = new Map<string, RangedVariableDefinition>()
  const ambiguousNames = new Set<string>()

  await visitInOrder(findScssDirectives(text, SCSS_FORWARD_REGEX), async m => {
    if (isCancelled(state.signal)) {
      return 'stop' as const
    }

    const specifier = m.groups?.path

    if (!isNonEmptyString(specifier)) {
      return undefined
    }

    const module = await loadScssModule(filePath, specifier, {
      namespace: getScssNamespace(specifier),
      state,
      depth,
    })

    if (!module) {
      return undefined
    }

    mergeForwardedDefinitions(module, ambiguousNames, varDefs)

    return undefined
  })

  return varDefs
}

function mergeForwardedDefinitions(
  module: ScssModule,
  ambiguousNames: Set<string>,
  varDefs: Map<string, RangedVariableDefinition>,
) {
  for (const [name, value] of module.varDefs) {
    if (name.startsWith('-')) {
      continue
    }

    if (ambiguousNames.has(name)) {
      continue
    }

    const existing = varDefs.get(name)

    if (existing && isSameScssVarDefinition(existing, value)) {
      continue
    }

    if (existing) {
      varDefs.delete(name)
      ambiguousNames.add(name)
      continue
    }

    varDefs.set(name, value)
  }
}

/**
 * Check whether two SCSS definitions identify the same file and source ranges.
 */
function isSameScssVarDefinition(
  left: RangedVariableDefinition,
  right: RangedVariableDefinition,
): boolean {
  return (
    left.filePath === right.filePath &&
    left.nameRange.start === right.nameRange.start &&
    left.nameRange.end === right.nameRange.end &&
    left.valueRange.start === right.valueRange.start &&
    left.valueRange.end === right.valueRange.end
  )
}

/**
 * Collect variable definitions from legacy SCSS imports.
 *
 * @param text - The SCSS source text to scan for imports
 * @param context - Strategy context containing the current file path
 * @param state - Shared resolver state for nested imports
 * @param depth - Current recursive resolution depth
 * @returns Imported names mapped to their source declarations
 */
export async function collectImportedScssVarDefs(
  text: string,
  context: StrategyContext | undefined,
  state: ScssResolveState,
  depth = 0,
): Promise<Map<string, RangedVariableDefinition>> {
  const varDefs = new Map<string, RangedVariableDefinition>()

  const filePath = context?.filePath

  if (!isNonEmptyString(filePath)) {
    return varDefs
  }

  await visitInOrder(findScssDirectives(text, SCSS_IMPORT_REGEX), async m => {
    if (isCancelled(state.signal)) {
      return 'stop' as const
    }

    const specifier = m.groups?.path

    if (!isNonEmptyString(specifier)) {
      return undefined
    }

    const module = await loadScssModule(filePath, specifier, {
      namespace: getScssNamespace(specifier),
      state,
      depth,
    })

    if (!module) {
      return undefined
    }

    for (const [name, value] of module.varDefs) {
      varDefs.set(name, value)
    }

    return undefined
  })

  return varDefs
}

/**
 * Collect variable definitions exposed by `@use ... as *`.
 *
 * @param text - The SCSS source text to scan for `@use` statements
 * @param context - Strategy context containing the current file path
 * @param state - Shared module probes and traversal limits
 * @param depth - Current dependency depth, starting at zero
 * @returns Unambiguous public names mapped to their source declarations
 */
export async function collectUsedStarScssVarDefs(
  text: string,
  context: StrategyContext | undefined,
  state: ScssResolveState,
  depth = 0,
): Promise<Map<string, RangedVariableDefinition>> {
  const varDefs = new Map<string, RangedVariableDefinition>()
  const ambiguousNames = new Set<string>()

  const filePath = context?.filePath

  if (!isNonEmptyString(filePath)) {
    return varDefs
  }

  await visitInOrder(findScssDirectives(text, SCSS_USE_REGEX), async m => {
    if (isCancelled(state.signal)) {
      return 'stop' as const
    }

    const specifier = m.groups?.path
    const namespace = m.groups?.namespace

    if (!isNonEmptyString(specifier) || namespace !== '*') {
      return undefined
    }

    const module = await loadScssModule(filePath, specifier, {
      namespace: getScssNamespace(specifier),
      state,
      depth,
    })

    if (!module) {
      return undefined
    }

    mergeStarDefinitions(module, ambiguousNames, varDefs)

    return undefined
  })

  return varDefs
}

function mergeStarDefinitions(
  module: ScssModule,
  ambiguousNames: Set<string>,
  varDefs: Map<string, RangedVariableDefinition>,
) {
  for (const [name, value] of module.varDefs) {
    if (name.startsWith('-')) {
      continue
    }

    if (ambiguousNames.has(name)) {
      continue
    }

    if (varDefs.has(name)) {
      varDefs.delete(name)
      ambiguousNames.add(name)
      continue
    }

    varDefs.set(name, value)
  }
}

/**
 * Collect namespaced modules referenced by `@use`.
 *
 * @param text - The SCSS source text to scan for `@use` statements
 * @param context - Strategy context containing the current file path
 * @param state - Shared module probes and traversal limits
 * @param depth - Current dependency depth, starting at zero
 * @returns Array of loaded namespaced SCSS modules
 */
export async function collectUsedScssModules(
  text: string,
  context: StrategyContext | undefined,
  state: ScssResolveState,
  depth = 0,
): Promise<ScssModule[]> {
  const filePath = context?.filePath

  if (!isNonEmptyString(filePath)) {
    return []
  }

  const modules: ScssModule[] = []

  await visitInOrder(findScssDirectives(text, SCSS_USE_REGEX), async m => {
    if (isCancelled(state.signal)) {
      return 'stop' as const
    }

    const specifier = m.groups?.path
    const namespace = m.groups?.namespace ?? getScssNamespace(specifier ?? '')

    if (!isNonEmptyString(specifier) || namespace === '*') {
      return undefined
    }

    const module = await loadScssModule(filePath, specifier, {
      namespace,
      state,
      depth,
    })

    if (module) {
      modules.push({
        ...module,
        varDefs: new Map(
          [...module.varDefs].filter(([name]) => !name.startsWith('-')),
        ),
      })
    }

    return undefined
  })

  const namespaceCounts = new Map<string, number>()

  for (const module of modules) {
    namespaceCounts.set(
      module.namespace,
      (namespaceCounts.get(module.namespace) ?? 0) + 1,
    )
  }

  return modules.filter(module => namespaceCounts.get(module.namespace) === 1)
}
