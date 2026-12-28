import { isNonEmptyString, isCancelled } from '../../../shared/guards'
import { visitInOrder } from '../../../shared/sequential'
import type { CancellationSignal } from '../../detection'

/**
 * Resolve each variable once and allocate a cycle check only for aliases.
 * Work and memory are bounded by the number of definitions, including cycles.
 *
 * @param definitions - Raw expressions indexed by variable name.
 * @param getAlias - Extract a target name when the normalized expression is an
 *   alias.
 * @param resolveLiteral - Try to resolve a literal using its variable name as a
 *   hint.
 * @param signal - Cancellation state shared across all chains.
 * @returns Only successfully resolved names, or an empty map on cancellation.
 */
export async function resolveVariableColors(
  definitions: ReadonlyMap<string, string>,
  getAlias: (value: string) => string | null,
  resolveLiteral: (value: string, name: string) => Promise<string | null>,
  signal?: CancellationSignal,
): Promise<Map<string, string>> {
  const colors = new Map<string, string>()
  const unresolved = new Set<string>()

  await visitInOrder(definitions, async ([name, raw]) => {
    if (isCancelled(signal)) {
      return true
    }

    if (colors.has(name) || unresolved.has(name)) {
      return undefined
    }

    const value = normalizeValue(raw)
    const color = await resolveLiteral(value, name)

    if (isNonEmptyString(color)) {
      colors.set(name, color)
    } else if (!isCancelled(signal)) {
      await resolveAlias(name, getAlias(value))
    }

    return undefined
  })

  return isCancelled(signal) ? new Map() : colors

  async function resolveAlias(name: string, target: string | null) {
    const path = new Set([name])
    const color = await followAlias(target, path)

    cacheAliasPath(path, color, colors, unresolved)
  }

  async function followAlias(
    current: string | null,
    path: Set<string>,
  ): Promise<string | null> {
    if (
      current === null ||
      isCancelled(signal) ||
      unresolved.has(current) ||
      path.has(current)
    ) {
      return null
    }

    const cached = colors.get(current)

    if (cached !== undefined) {
      return cached
    }

    const raw = definitions.get(current)

    if (raw === undefined) {
      return null
    }

    path.add(current)
    const value = normalizeValue(raw)
    const color = await resolveLiteral(value, current)

    return isNonEmptyString(color) ? color : followAlias(getAlias(value), path)
  }
}

function normalizeValue(raw: string) {
  return raw.includes('!')
    ? raw.replaceAll(/!important\b/gu, '').trim()
    : raw.trim()
}

function cacheAliasPath(
  path: Set<string>,
  color: string | null,
  colors: Map<string, string>,
  unresolved: Set<string>,
) {
  for (const visited of path) {
    if (isNonEmptyString(color)) {
      colors.set(visited, color)
    } else {
      unresolved.add(visited)
    }
  }
}
