import { hexARGBToRgb, rgbString } from '../../shared/color'
import { isNonEmptyString } from '../../shared/guards'
import type { ColorMatch } from '../detection'

/**
 * Unqualified Compose Color calls with eight ARGB digits and an optional Kotlin
 * long suffix.
 */
const COMPOSE_ARGB_HEX_REGEX =
  /(?<prefix>^|[^\w.])(?<source>Color\(\s*(?<hex>0x[a-f\d]{8})(?:u?l)?\s*\))/giu

/**
 * Detect statically packed ARGB colors in Jetpack Compose constructors.
 *
 * @param text - Kotlin source containing Compose color expressions.
 * @returns Matches covering each constructor, including its integer suffix.
 */
export function findComposeArgbHexColors(text: string): ColorMatch[] {
  const matches: ColorMatch[] = []

  for (const match of text.matchAll(COMPOSE_ARGB_HEX_REGEX)) {
    const prefix = match.groups?.prefix ?? ''
    const source = match.groups?.source
    const hex = match.groups?.hex

    if (!isNonEmptyString(source) || !isNonEmptyString(hex)) {
      continue
    }

    const color = hexARGBToRgb(hex)

    if (!color) {
      continue
    }

    const start = match.index + prefix.length

    matches.push({
      start,
      end: start + source.length,
      color: rgbString(color.r, color.g, color.b, color.a),
      editMode: 'source',
      sourceKind: 'compose-argb-hex',
    })
  }

  return matches
}
