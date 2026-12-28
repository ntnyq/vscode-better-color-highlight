import { isNonEmptyString } from '../../../shared/guards'
import type { ReferenceLocator, ColorReference } from '../../detection'
import { resolveShorthandColor } from '../color-functions'
import { parseCssColorExpression, formatCssColor } from '../css-color/parser'
import { resolveDirectColor } from '../shared/direct-color'
import {
  type IndexedCssVarOptions,
  selectIndexedCssVarDeclaration,
} from './cascade'
import type { CssVarDeclaration } from './parser'
import type { CssVarResolution } from './resolver'
import {
  type CssVarUsage,
  type CssVarSourceContext,
  getOutermostCssVarUsages,
  findCssVarUsages,
  getExactCssVarAlias,
} from './usages'

/**
 * Maximum recursive depth when following aliases or expanding nested var()
 * expressions.
 */
const MAX_RESOLUTION_DEPTH = 16

/**
 * Resolve one parsed `var(...)` usage.
 *
 * @param usage - Variable name and optional fallback
 * @param context - Selector and at-rule context for declaration lookup
 * @param options - Resolver declaration sets
 * @param seen - Variable names already visited in this chain
 * @param depth - Current recursion depth
 * @param canUseInvalidFallback - Whether invalid declarations may use caller
 *   fallback
 * @returns Resolution state for the variable usage
 */
export async function resolveCssVarUsage(
  usage: Pick<CssVarUsage, 'name' | 'fallback'>,
  input: UsageOptions,
): Promise<CssVarResolution> {
  const { context, options, seen, depth, canUseInvalidFallback } = input

  if (depth > MAX_RESOLUTION_DEPTH || seen.has(usage.name)) {
    return canUseInvalidFallback
      ? resolveFallback(usage, {
          context,
          options,
          seen,
          depth,
          status: 'invalid',
        })
      : { status: 'invalid' }
  }

  const candidate = selectIndexedCssVarDeclaration(usage.name, options, context)

  if (candidate.status === 'missing') {
    return resolveFallback(usage, { context, options, seen, depth })
  }

  if (candidate.status === 'ambiguous') {
    return {
      status: 'ambiguous',
    }
  }

  const nextSeen = new Set(seen)

  nextSeen.add(usage.name)

  const result = await resolveCssVarValue(
    candidate.declaration.value,
    candidate.declaration.name,
    {
      context: candidate.declaration,
      options,
      seen: nextSeen,
      depth: depth + 1,
    },
  )

  if (
    result.status === 'missing' ||
    (result.status === 'invalid' && canUseInvalidFallback)
  ) {
    return resolveFallback(usage, {
      context,
      options,
      seen,
      depth,
      status: result.status,
    })
  }

  return withCssReference(result, options, usage.name, candidate.declaration)
}

/**
 * Keep only the branch that supplied the color. A fallback must not link to
 * a missing declaration or to a discarded cyclic or invalid value.
 */
async function resolveFallback(
  usage: Pick<CssVarUsage, 'name' | 'fallback'>,
  {
    context,
    options,
    seen,
    depth,
    status = 'missing',
  }: {
    context: CssVarSourceContext | undefined
    options: IndexedCssVarOptions
    seen: ReadonlySet<string>
    depth: number
    status?: 'missing' | 'invalid'
  },
): Promise<CssVarResolution> {
  if (usage.fallback === undefined) {
    return {
      status,
    }
  }

  const result = await resolveCssVarValue(usage.fallback, undefined, {
    context,
    options,
    seen,
    depth: depth + 1,
  })

  return withCssReference(result, options, usage.name)
}

/**
 * Attach the caller to the resolved branch only when tracing is requested.
 */
function withCssReference(
  result: CssVarResolution,
  options: IndexedCssVarOptions,
  name: string,
  declaration?: CssVarDeclaration,
): CssVarResolution {
  const locate = options.strategyContext?.locateReference

  if (!locate || result.status !== 'resolved') {
    return result
  }

  return {
    ...result,
    references: [
      createCssReference(locate, name, declaration, result.references),
    ],
  }
}

/**
 * Record the winning declaration or a fallback and its resolved inputs.
 */
function createCssReference(
  locate: ReferenceLocator,
  name: string,
  declaration: CssVarDeclaration | undefined,
  children: readonly ColorReference[] | undefined,
): ColorReference {
  if (!declaration) {
    return {
      name,
      fallback: true,
      children,
    }
  }

  return {
    name,
    location: locate(
      declaration.nameRange.start,
      declaration.filePath,
      declaration.sourceText,
    ),
    children,
  }
}

/**
 * Resolve a raw custom property value to a color.
 *
 * @param value - Raw custom property or fallback value
 * @param currentName - Current custom property name used for shorthand hints
 * @param context - Context inherited by variable references inside the value
 * @param options - Resolver declaration sets
 * @param seen - Variable names already visited in this chain
 * @param depth - Current recursion depth
 * @returns Resolution state for the raw value
 */
async function resolveCssVarValue(
  value: string,
  currentName: string | undefined,
  input: ValueOptions,
): Promise<CssVarResolution> {
  const { context, options, seen, depth } = input

  if (depth > MAX_RESOLUTION_DEPTH) {
    return {
      status: 'invalid',
    }
  }

  const normalized = value.trim()

  if (/^initial$/iu.test(normalized)) {
    return {
      status: 'missing',
    }
  }

  const varUsages = getOutermostCssVarUsages(findCssVarUsages(normalized))

  if (varUsages.length > 0) {
    const usage = getExactCssVarAlias(normalized, varUsages)

    if (!usage) {
      const expanded = expandCssColorVariables(normalized, {
        ...input,
        claimExpansion: createExpansionBudget(),
      })

      if (expanded.status !== 'resolved') {
        return expanded
      }

      return parseExpandedColor(expanded)
    }

    return await resolveCssVarUsage(usage, {
      context,
      options,
      seen,
      depth: depth + 1,
      canUseInvalidFallback: false,
    })
  }

  const directColor = await resolveDirectColor(
    normalized,
    options.strategyContext,
  )

  if (isNonEmptyString(directColor)) {
    return {
      status: 'resolved',
      color: directColor,
    }
  }

  const shorthandColor = resolveShorthandColor(normalized, currentName)

  if (isNonEmptyString(shorthandColor)) {
    return {
      status: 'resolved',
      color: shorthandColor,
    }
  }

  return {
    status: 'non-color',
  }
}

/**
 * Substituted expression and optional reference trace, or the reason
 * substitution stopped.
 */
type ExpandedCssValue =
  | {
      readonly status: 'resolved'
      readonly value: string
      readonly references?: readonly ColorReference[]
    }
  | { readonly status: 'invalid' | 'ambiguous' | 'missing' }

function parseExpandedColor(expanded: {
  readonly status: 'resolved'
  readonly value: string
  readonly references?: readonly ColorReference[]
}): CssVarResolution {
  const parsed = parseCssColorExpression(expanded.value)

  return parsed
    ? {
        status: 'resolved',
        color: formatCssColor(parsed),
        references: expanded.references,
      }
    : { status: 'non-color' }
}

/**
 * Substitute deterministic custom-property tokens before parsing an expression.
 * Keep original color spaces and numeric precision, with independent recursion,
 * expansion-count, and output-length bounds for branching variable graphs.
 */
export function expandCssColorVariables(
  value: string,
  input: ExpansionOptions,
): ExpandedCssValue {
  const { options, depth, claimExpansion } = input

  if (exceedsExpansionLimit(depth, value) || !claimExpansion()) {
    return {
      status: 'invalid',
    }
  }

  if (/^initial$/iu.test(value.trim())) {
    return {
      status: 'missing',
    }
  }

  let result = value
  const usages = getOutermostCssVarUsages(findCssVarUsages(value))
  const locate = options.strategyContext?.locateReference
  const references: ColorReference[] | undefined = referenceList(locate, usages)

  // Substitute right to left to preserve offsets, retaining source order for hovers.
  for (let index = usages.length - 1; index >= 0; index--) {
    const usage = usages[index]

    const part = expandUsage(usage, input)

    if (part.status !== 'resolved') {
      return part
    }

    const { expanded, declaration } = part

    if (locate && references) {
      references[index] = createCssReference(
        locate,
        usage.name,
        declaration,
        expanded.references,
      )
    }

    result =
      result.slice(0, usage.originRange.start) +
      expanded.value +
      result.slice(usage.originRange.end)

    if (result.length > 65_536) {
      return {
        status: 'invalid',
      }
    }
  }

  return {
    status: 'resolved',
    value: result,
    references,
  }
}

function referenceList(
  locate: ReferenceLocator | undefined,
  usages: CssVarUsage[],
): ColorReference[] | undefined {
  return locate && usages.length > 0 ? [] : undefined
}

export function createExpansionBudget() {
  let remaining = 1024

  return () => --remaining >= 0
}

function expandUsage(usage: CssVarUsage, input: ExpansionOptions) {
  const { context, options, seen } = input

  if (seen.has(usage.name)) {
    return {
      status: 'invalid' as const,
    }
  }

  const candidate = selectIndexedCssVarDeclaration(usage.name, options, context)

  if (candidate.status === 'ambiguous') {
    return {
      status: 'ambiguous' as const,
    }
  }

  return expandSelectedUsage(
    usage,
    candidate.status === 'found' ? candidate.declaration : undefined,
    input,
  )
}

function expandSelectedUsage(
  usage: CssVarUsage,
  selected: CssVarDeclaration | undefined,
  { context, options, seen, depth, claimExpansion }: ExpansionOptions,
) {
  const nextSeen = new Set(seen)

  nextSeen.add(usage.name)
  let declaration = selected
  const source = usageValue(declaration, usage)

  if (source === undefined) {
    return {
      status: 'missing' as const,
    }
  }

  let expanded = expandCssColorVariables(source, {
    context: declaration ?? context,
    options,
    seen: nextSeen,
    depth: depth + 1,
    claimExpansion,
  })

  if (
    expanded.status === 'missing' &&
    declaration &&
    usage.fallback !== undefined
  ) {
    declaration = undefined
    expanded = expandCssColorVariables(usage.fallback, {
      context,
      options,
      seen,
      depth: depth + 1,
      claimExpansion,
    })
  }

  if (expanded.status !== 'resolved') {
    return expanded
  }

  return {
    status: 'resolved' as const,
    expanded,
    declaration,
  }
}

interface UsageOptions {
  context: CssVarSourceContext | undefined
  options: IndexedCssVarOptions
  seen: ReadonlySet<string>
  depth: number
  canUseInvalidFallback: boolean
}

interface ValueOptions {
  context: CssVarSourceContext | undefined
  options: IndexedCssVarOptions
  seen: ReadonlySet<string>
  depth: number
}

interface ExpansionOptions {
  context: CssVarSourceContext | undefined
  options: IndexedCssVarOptions
  seen: ReadonlySet<string>
  depth: number
  claimExpansion: () => boolean
}

function usageValue(
  declaration: CssVarDeclaration | undefined,
  usage: CssVarUsage,
) {
  return declaration?.value ?? usage.fallback
}

function exceedsExpansionLimit(depth: number, value: string) {
  return depth > MAX_RESOLUTION_DEPTH || value.length > 65536
}
