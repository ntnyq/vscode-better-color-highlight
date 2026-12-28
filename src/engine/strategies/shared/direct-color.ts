import { isNonEmptyString } from '../../../shared/guards'
import type { ColorMatch, StrategyContext } from '../../detection'
import { findColorFunctions } from '../color-functions'
import { findHexRGBA, findHexARGB } from '../hex'
import { findNamedColors } from '../named-colors'

/**
 * Language, keyword policy, and HEX byte order for parsing a single literal.
 */
type DirectColorContext = Partial<
  Pick<StrategyContext, 'languageId' | 'namedColorMatchMode' | 'useARGB'>
>

/**
 * Resolve a value that is exactly one supported color literal.
 *
 * @param value - Normalized literal value
 * @param context - Optional strategy context with parser settings
 * @returns Resolved rgb()/rgba() string, or null when the value is not a color
 */
export function resolveDirectColor(
  value: string,
  context?: DirectColorContext,
): Promise<string | null> {
  const detectorContext: StrategyContext | undefined = isNonEmptyString(
    context?.languageId,
  )
    ? { ...context, languageId: context.languageId }
    : undefined
  // Only a whole-value match is eligible. The function scanner also covers
  // hwb(), Hyprland rgba() and channel shorthand declarations.
  let matches: ColorMatch[]

  if (/^(?:#|0x)/iu.test(value)) {
    const findHex = context?.useARGB === true ? findHexARGB : findHexRGBA

    matches = findHex(value, detectorContext)
  } else if (value.includes('(') || value.startsWith('--')) {
    matches = findColorFunctions(value)
  } else if (context?.namedColorMatchMode === 'never') {
    return Promise.resolve(null)
  } else {
    matches = findNamedColors(value, detectorContext)
  }

  const first = matches.at(0)

  return Promise.resolve(fullMatchColor(first, value))
}

function fullMatchColor(
  first: ColorMatch | undefined,
  value: string,
): string | null {
  return first?.start === 0 && first.end === value.length ? first.color : null
}
