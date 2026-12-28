import type { Color, ColorInformation } from 'vscode'
import {
  parseResolvedColor,
  type RgbaColor,
} from '../../shared/color/presentation'

// Match at eight bits per channel so 128 / 255 and the detector's 0.502
// describe the same opacity, without conflating ARGB and RGBA interpretations.
function rgbaKey(r: number, g: number, b: number, a: number) {
  return ((r * 256 + g) * 256 + b) * 256 + Math.round(a * 255)
}

function nativeKey({ red, green, blue, alpha }: Color) {
  return rgbaKey(
    Math.round(red * 255),
    Math.round(green * 255),
    Math.round(blue * 255),
    alpha,
  )
}

export function swatchKey({ range: { start, end }, color }: ColorInformation) {
  return `${start.line}:${start.character}-${end.line}:${end.character}:${nativeKey(color)}`
}

export function sameSwatch(a: ColorInformation, b: ColorInformation) {
  const { start, end } = a.range

  return (
    start.line === b.range.start.line &&
    start.character === b.range.start.character &&
    end.line === b.range.end.line &&
    end.character === b.range.end.character &&
    nativeKey(a.color) === nativeKey(b.color)
  )
}

// VS Code truncates fractional HSL hues. Allow one RGB step of rounding
// for visual coverage, but require the same alpha byte.
function coversDot(rgba: RgbaColor, color: Color) {
  return (
    Math.abs(rgba.r - Math.round(color.red * 255)) <= 1 &&
    Math.abs(rgba.g - Math.round(color.green * 255)) <= 1 &&
    Math.abs(rgba.b - Math.round(color.blue * 255)) <= 1 &&
    Math.round(rgba.a * 255) === Math.round(color.alpha * 255)
  )
}

// The renderer groups matches by color. Parse each group just once.
export function createDotMatcher() {
  let previous: string | undefined
  let rgba: RgbaColor | null = null

  return (source: string, colors: Color[]) => {
    if (previous !== source) {
      previous = source
      rgba = parseResolvedColor(source)
    }

    const resolved = rgba

    return resolved !== null && colors.some(color => coversDot(resolved, color))
  }
}
