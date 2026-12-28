import type { StrategyContext } from '../../detection'
import type { CssVarDeclaration } from './parser'
import type { CssVarCandidateResolution } from './resolver'
import type { CssVarSourceContext } from './usages'

/**
 * Local and external declarations available to one custom property lookup.
 */
export interface ResolveCssVarMatchOptions {
  /**
   * Declarations in the requesting document, which take precedence by name.
   */
  readonly currentDeclarations: readonly CssVarDeclaration[]

  /**
   * Declarations loaded from configured sources for names absent locally.
   */
  readonly externalDeclarations: readonly CssVarDeclaration[]

  /**
   * Optional parser settings, cancellation signal, and reference locator.
   */
  readonly strategyContext?: StrategyContext
}

/**
 * Cascade candidates for one property name in one declaration set.
 */
interface CssVarDeclarationGroup {
  /**
   * Winning declaration for each selector list and at-rule combination.
   */
  readonly byContext: Map<string, CssVarDeclaration>

  /**
   * Whether any declaration makes external lookup of this name ambiguous.
   */
  hasUntrusted: boolean
}

/**
 * Per-scan lookup tables reused across variable references and aliases.
 */
export interface IndexedCssVarOptions extends ResolveCssVarMatchOptions {
  /**
   * Current document declarations grouped by property name.
   */
  readonly currentByName: ReadonlyMap<string, CssVarDeclarationGroup>

  /**
   * Configured source declarations grouped by property name.
   */
  readonly externalByName: ReadonlyMap<string, CssVarDeclarationGroup>
}

/**
 * Build per-run name indexes; unrelated declarations are never rescanned while
 * resolving aliases or usages. No index survives changes to a source document.
 */
export function indexCssVarOptions(
  options: ResolveCssVarMatchOptions,
): IndexedCssVarOptions {
  return {
    ...options,
    currentByName: indexCssVarDeclarations(options.currentDeclarations),
    externalByName: indexCssVarDeclarations(options.externalDeclarations),
  }
}

/**
 * Index the cascade winner in each name/context group. Repeated names in many
 * rules remain constant-time lookups, and external trust covers every candidate.
 */
function indexCssVarDeclarations(declarations: readonly CssVarDeclaration[]) {
  const byName = new Map<string, CssVarDeclarationGroup>()

  for (const declaration of declarations) {
    const name = declaration.name
    let group = byName.get(name)

    if (!group) {
      group = { byContext: new Map(), hasUntrusted: false }
      byName.set(name, group)
    }

    group.hasUntrusted ||= !declaration.isTrusted
    const key = getCssVarContextKey(declaration)
    const current = group.byContext.get(key)

    if (
      !current ||
      (declaration.isImportant === current.isImportant
        ? declaration.sourceOrder > current.sourceOrder
        : declaration.isImportant)
    ) {
      group.byContext.set(key, declaration)
    }
  }

  return byName
}

/**
 * Select the declaration that should satisfy a variable name.
 *
 * @param name - CSS custom property name, including `--`
 * @param options - Resolver declaration sets
 * @param context - Optional rule context to prefer over a global candidate
 * @returns Candidate selection state
 */
export function selectCssVarDeclaration(
  name: string,
  options: ResolveCssVarMatchOptions,
  context?: CssVarSourceContext,
): CssVarCandidateResolution {
  return selectIndexedCssVarDeclaration(
    name,
    indexCssVarOptions(options),
    context,
  )
}

/**
 * Apply cascade and ambiguity rules to candidates for just one variable name.
 */
export function selectIndexedCssVarDeclaration(
  name: string,
  options: IndexedCssVarOptions,
  context?: CssVarSourceContext,
): CssVarCandidateResolution {
  const current = options.currentByName.get(name)
  const external = options.externalByName.get(name)
  const group = current ?? external

  if (!group) {
    return {
      status: 'missing',
    }
  }

  if (!current && group.hasUntrusted) {
    return {
      status: 'ambiguous',
    }
  }

  const exact = context
    ? group.byContext.get(getCssVarContextKey(context))
    : undefined

  if (exact) {
    return {
      status: 'found',
      declaration: exact,
    }
  }

  if (group.byContext.size > 1) {
    return {
      status: 'ambiguous',
    }
  }

  const declaration = group.byContext.values().next().value

  return declaration ? { status: 'found', declaration } : { status: 'missing' }
}

/**
 * Identify selector and at-rule context consistently for declarations and usages.
 */
function getCssVarContextKey(context: CssVarSourceContext): string {
  return JSON.stringify([context.selectorContext, context.atRuleContext])
}
