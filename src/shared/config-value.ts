/**
 * Object settings exposed as properties or through a configuration getter.
 * @template TKey - Name of the object setting.
 * @template TValue - Shape shared by the setting and its fallback.
 */
type ObjectConfigSource<TKey extends string, TValue extends object> = Record<
  TKey,
  TValue | undefined
> & {
  readonly get?: (section: string) => TValue | undefined
}

/**
 * Read an object setting without leaking reactive-vscode's nested proxy.
 *
 * @param source - Configuration proxy or plain settings snapshot.
 * @param key - Setting to read through the getter when available.
 * @param fallback - Value to use when the setting is null or undefined.
 * @returns The configured object or the supplied fallback.
 */
export function readObjectConfigValue<
  TKey extends string,
  TValue extends object,
>(
  source: ObjectConfigSource<TKey, TValue>,
  key: TKey,
  fallback: TValue,
): TValue {
  return typeof source.get === 'function'
    ? (source.get(key) ?? fallback)
    : (source[key] ?? fallback)
}
