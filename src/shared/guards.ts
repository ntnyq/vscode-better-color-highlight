export function isNonEmptyString(
  value: string | undefined | null,
): value is string {
  return typeof value === 'string' && value !== ''
}

/** Read the live flag again after asynchronous work. */
export function isCancelled(signal?: {
  readonly isCancellationRequested: boolean
}) {
  return signal?.isCancellationRequested === true
}

export function isMember<T extends string>(
  values: ReadonlySet<T>,
  value: string,
): value is T {
  const strings: ReadonlySet<string> = values

  return strings.has(value)
}
