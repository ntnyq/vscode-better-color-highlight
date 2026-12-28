import { expect } from 'vitest'

/** Require a successful parse or lookup before checking its contents. */
export function requireValue<T>(value: T | undefined | null): T {
  expect.assert(value != null)

  return value
}
