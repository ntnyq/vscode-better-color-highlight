import { getWorkspacePathIdentity } from './file-system'

/**
 * Shared allowance for distinct workspace paths across dependency loaders.
 */
export interface WorkspaceReadBudget {
  /**
   * Reserve a read for a path or URI. Repeated identities remain available
   * after the limit is reached.
   *
   * @param uri - Workspace path or URI to canonicalize.
   * @returns False only for a new identity beyond the limit.
   */
  readonly tryClaim: (uri: string) => boolean
}

/**
 * Create a shared bound for unique workspace dependency reads.
 *
 * @param maxUniqueReads - Positive integer limit on distinct path identities.
 * @returns A fresh budget that can be shared by all loaders in a scan.
 * @throws {RangeError} If the limit is not a positive integer.
 */
export function createWorkspaceReadBudget(
  maxUniqueReads: number,
): WorkspaceReadBudget {
  if (!Number.isInteger(maxUniqueReads) || maxUniqueReads <= 0) {
    throw new RangeError('maxUniqueReads must be a positive integer')
  }

  const claimed = new Set<string>()

  return {
    tryClaim(value) {
      const identity = getWorkspacePathIdentity(value)

      if (claimed.has(identity)) {
        return true
      }

      if (claimed.size >= maxUniqueReads) {
        return false
      }

      claimed.add(identity)

      return true
    },
  }
}

export function exceedsReadBudget(
  budget: WorkspaceReadBudget | undefined,
  filePath: string,
) {
  return budget !== undefined && !budget.tryClaim(filePath)
}
