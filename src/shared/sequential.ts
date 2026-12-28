/** Start the next visit only when its predecessor has completed.
 * @yields A single pending visit at a time.
 */
async function* visits<T, R>(
  items: Iterable<T>,
  visit: (item: T) => Promise<R> | R,
) {
  for (const item of items) {
    const result = visit(item)

    if (result !== undefined) {
      yield result
    }
  }
}

/** Stop at the first defined result and close the input iterator. */
export async function visitInOrder<T, R>(
  items: Iterable<T>,
  visit: (item: T) => Promise<R> | R,
): Promise<R | undefined> {
  for await (const result of visits(items, visit)) {
    if (result !== undefined) {
      return result
    }
  }

  return undefined
}
