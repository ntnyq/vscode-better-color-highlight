/** Preserve tuple length when transforming three color components. */
export function mapChannels<T>(
  channels: readonly T[],
  transform: (value: T, index: number) => number,
): [number, number, number] {
  return [
    transform(channels[0], 0),
    transform(channels[1], 1),
    transform(channels[2], 2),
  ]
}
