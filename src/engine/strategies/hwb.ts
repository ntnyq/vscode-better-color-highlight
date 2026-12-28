import type { ColorMatch } from '../detection'
import {
  formatCssColor,
  parseHwbColor,
  scanCssColorFunctions,
} from './css-color/parser'

/**
 * Detect modern CSS hwb() functions.
 *
 * @param text - Source containing potential HWB expressions.
 * @returns Full call ranges for successfully parsed HWB colors.
 */
export function findHwb(text: string): ColorMatch[] {
  if (!/hwb\(/iu.test(text)) {
    return []
  }

  const matches: ColorMatch[] = []

  for (const { name, source, start, end } of scanCssColorFunctions(text)) {
    if (name !== 'hwb') {
      continue
    }

    const parsed = parseHwbColor(source)

    if (!parsed) {
      continue
    }

    matches.push({
      start,
      end,
      color: formatCssColor(parsed),
    })
  }

  return matches
}
