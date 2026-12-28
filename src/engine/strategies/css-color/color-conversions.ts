import { mapChannels } from '../../../shared/color/map-channels'
import type { ColorChannels } from './space'

/**
 * Three rows of coefficients for a linear color-space transformation.
 */
type Matrix3x3 = [ColorChannels, ColorChannels, ColorChannels]

/**
 * D50 reference white in XYZ coordinates normalized to a luminance of one.
 */
const D50_REFERENCE_WHITE: ColorChannels = [0.964295676, 1, 0.825104603]

/**
 * Normalize a hue to the [0, 360) interval.
 *
 * @param value - Hue angle in degrees, possibly negative or spanning multiple
 *   turns.
 * @returns The equivalent angle within one positive turn.
 */
export function normalizeHue(value: number): number {
  return ((value % 360) + 360) % 360
}

/**
 * Transform linear sRGB channels to XYZ D65.
 */
export function linearSrgbToXyz(channels: ColorChannels): ColorChannels {
  return multiplyMatrixAndVector(
    [
      [0.4123908, 0.35758434, 0.18048079],
      [0.212639, 0.71516868, 0.07219232],
      [0.01933082, 0.11919478, 0.95053215],
    ],
    channels,
  )
}

/**
 * Transform XYZ D65 channels to linear sRGB.
 */
export function xyzToLinearSrgb(xyz: ColorChannels): ColorChannels {
  return multiplyMatrixAndVector(
    [
      [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
      [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
      [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
    ],
    xyz,
  )
}

/**
 * Adapt XYZ channels from the D50 white point to D65.
 */
export function adaptD50ToD65(xyz: ColorChannels): ColorChannels {
  return multiplyMatrixAndVector(
    [
      [0.9555766, -0.0230393, 0.0631636],
      [-0.0282895, 1.0099416, 0.0210077],
      [0.0122982, -0.020483, 1.3299098],
    ],
    xyz,
  )
}

/**
 * Adapt XYZ channels from the D65 white point to D50.
 */
export function adaptD65ToD50(xyz: ColorChannels): ColorChannels {
  return multiplyMatrixAndVector(
    [
      [1.0478112, 0.0228866, -0.050127],
      [0.0295424, 0.9904844, -0.0170491],
      [-0.0092345, 0.0150436, 0.7521316],
    ],
    xyz,
  )
}

/**
 * Convert Lab channels to XYZ using the D50 reference white.
 */
export function labToXyzD50([lightness, a, b]: ColorChannels): ColorChannels {
  const fy = (lightness + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200

  return mapChannels(
    [fx, fy, fz],
    (coordinate, index) => D50_REFERENCE_WHITE[index] * labFInv(coordinate),
  )
}

/**
 * Convert XYZ D50 channels to Lab.
 */
export function xyzD50ToLab(xyz: ColorChannels): ColorChannels {
  const [fx, fy, fz] = mapChannels(xyz, (coordinate, index) =>
    labF(coordinate / D50_REFERENCE_WHITE[index]),
  )

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/**
 * Convert polar lightness, chroma, and hue to Cartesian Lab-family channels.
 */
export function lchToLab([
  lightness,
  chroma,
  hue,
]: ColorChannels): ColorChannels {
  const radians = (hue * Math.PI) / 180

  return [lightness, chroma * Math.cos(radians), chroma * Math.sin(radians)]
}

/**
 * Convert Cartesian Lab-family channels to lightness, chroma, and hue.
 */
export function labToLch([lightness, a, b]: ColorChannels): ColorChannels {
  return [
    lightness,
    Math.hypot(a, b),
    normalizeHue((Math.atan2(b, a) * 180) / Math.PI),
  ]
}

/**
 * Convert Oklab channels to linear sRGB without gamut clipping.
 */
export function oklabToLinearSrgb([
  lightness,
  a,
  b,
]: ColorChannels): ColorChannels {
  const lPrime = lightness + 0.3963377774 * a + 0.2158037573 * b
  const mPrime = lightness - 0.1055613458 * a - 0.0638541728 * b
  const sPrime = lightness - 0.0894841775 * a - 1.291485548 * b
  const l = lPrime ** 3
  const m = mPrime ** 3
  const s = sPrime ** 3

  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

/**
 * Convert linear sRGB channels to Oklab.
 */
export function linearSrgbToOklab([
  red,
  green,
  blue,
]: ColorChannels): ColorChannels {
  const l = Math.cbrt(
    0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue,
  )
  const m = Math.cbrt(
    0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue,
  )
  const s = Math.cbrt(
    0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue,
  )

  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/**
 * Convert HSL channels to sRGB while retaining extended saturation and lightness.
 */
export function hslToSrgb([
  hue,
  saturation,
  lightness,
]: ColorChannels): ColorChannels {
  const h = normalizeHue(hue) / 360
  const s = Math.max(saturation, 0)
  const l = lightness

  if (s === 0) {
    return [l, l, l]
  }

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q

  return mapChannels([h + 1 / 3, h, h - 1 / 3], value =>
    cleanFloatingNoise(hueToRgb(p, q, value)),
  )
}

/**
 * Convert normalized sRGB channels to HSL with hue expressed in degrees.
 */
export function srgbToHsl([red, green, blue]: ColorChannels): ColorChannels {
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const lightness = (max + min) / 2

  if (max === min) {
    return [0, 0, lightness]
  }

  const difference = max - min
  const saturation =
    lightness > 0.5 ? difference / (2 - max - min) : difference / (max + min)
  let hue: number

  if (max === red) {
    hue = (green - blue) / difference + (green < blue ? 6 : 0)
  } else if (max === green) {
    hue = (blue - red) / difference + 2
  } else {
    hue = (red - green) / difference + 4
  }

  return [hue * 60, saturation, lightness]
}

/**
 * Convert HWB channels to sRGB, normalizing excessive whiteness and blackness.
 */
export function hwbToSrgb([
  hue,
  whiteness,
  blackness,
]: ColorChannels): ColorChannels {
  const white = Math.max(whiteness, 0)
  const black = Math.max(blackness, 0)

  if (white + black >= 1) {
    // Scaling first preserves the ratio even when their finite sum overflows.
    const maximum = Math.max(white, black)
    const scaledWhite = white / maximum
    const gray = scaledWhite / (scaledWhite + black / maximum)

    return [gray, gray, gray]
  }

  const pure = hslToSrgb([hue, 1, 0.5])
  const scale = 1 - white - black

  return mapChannels(pure, channel =>
    cleanFloatingNoise(channel * scale + white),
  )
}

/**
 * Derive hue, whiteness, and blackness from normalized sRGB channels.
 */
export function srgbToHwb(channels: ColorChannels): ColorChannels {
  const [hue] = srgbToHsl(channels)

  return [hue, Math.min(...channels), 1 - Math.max(...channels)]
}

/**
 * Apply a three-by-three color conversion matrix to a channel vector.
 */
export function multiplyMatrixAndVector(
  matrix: Matrix3x3,
  vector: ColorChannels,
): ColorChannels {
  return [
    matrix[0][0] * vector[0] +
      matrix[0][1] * vector[1] +
      matrix[0][2] * vector[2],
    matrix[1][0] * vector[0] +
      matrix[1][1] * vector[1] +
      matrix[1][2] * vector[2],
    matrix[2][0] * vector[0] +
      matrix[2][1] * vector[1] +
      matrix[2][2] * vector[2],
  ]
}

/**
 * Decode an sRGB channel to linear light while preserving its sign.
 */
export function srgbToLinear(value: number): number {
  const sign = Math.sign(value)
  const absolute = Math.abs(value)

  return (
    sign *
    (absolute <= 0.04045
      ? absolute / 12.92
      : ((absolute + 0.055) / 1.055) ** 2.4)
  )
}

/**
 * Encode a linear-light channel with the sRGB transfer function.
 */
export function linearToSrgb(value: number): number {
  const sign = Math.sign(value)
  const absolute = Math.abs(value)

  return (
    sign *
    (absolute <= 0.0031308
      ? absolute * 12.92
      : 1.055 * absolute ** (1 / 2.4) - 0.055)
  )
}

/**
 * Decode an A98 RGB channel to linear light while preserving its sign.
 */
export function a98RgbToLinear(value: number): number {
  return Math.sign(value) * Math.abs(value) ** 2.19921875
}

/**
 * Encode a linear-light channel with the A98 RGB transfer function.
 */
export function linearToA98Rgb(value: number): number {
  return Math.sign(value) * Math.abs(value) ** (1 / 2.19921875)
}

/**
 * Decode a ProPhoto RGB channel to linear light while preserving its sign.
 */
export function prophotoToLinear(value: number): number {
  const sign = Math.sign(value)
  const absolute = Math.abs(value)

  return sign * (absolute <= 16 / 512 ? absolute / 16 : absolute ** 1.8)
}

/**
 * Encode a linear-light channel with the ProPhoto RGB transfer function.
 */
export function linearToProphoto(value: number): number {
  const sign = Math.sign(value)
  const absolute = Math.abs(value)

  return sign * (absolute <= 1 / 512 ? absolute * 16 : absolute ** (1 / 1.8))
}

/**
 * Decode a Rec. 2020 channel to linear light while preserving its sign.
 */
export function rec2020ToLinear(value: number): number {
  const alpha = 1.09929682680944
  const beta = 0.018053968510807
  const sign = Math.sign(value)
  const absolute = Math.abs(value)

  return (
    sign *
    (absolute < beta * 4.5
      ? absolute / 4.5
      : ((absolute + alpha - 1) / alpha) ** (1 / 0.45))
  )
}

/**
 * Encode a linear-light channel with the Rec. 2020 transfer function.
 */
export function linearToRec2020(value: number): number {
  const alpha = 1.09929682680944
  const beta = 0.018053968510807
  const sign = Math.sign(value)
  const absolute = Math.abs(value)

  return (
    sign *
    (absolute < beta ? absolute * 4.5 : alpha * absolute ** 0.45 - (alpha - 1))
  )
}

/**
 * Apply the piecewise XYZ-to-Lab coordinate transform.
 */
function labF(value: number): number {
  const delta = 6 / 29

  return value > delta ** 3
    ? Math.cbrt(value)
    : value / (3 * delta ** 2) + 4 / 29
}

/**
 * Apply the inverse Lab-to-XYZ coordinate transform.
 */
function labFInv(value: number): number {
  const delta = 6 / 29

  return value > delta ? value ** 3 : 3 * delta ** 2 * (value - 4 / 29)
}

/**
 * Compute an HSL-derived RGB channel from a wrapped hue fraction.
 */
function hueToRgb(p: number, q: number, rawHue: number): number {
  const hue = ((rawHue % 1) + 1) % 1

  if (hue < 1 / 6) {
    return p + (q - p) * 6 * hue
  }

  if (hue < 1 / 2) {
    return q
  }

  if (hue < 2 / 3) {
    return p + (q - p) * (2 / 3 - hue) * 6
  }

  return p
}

/**
 * Round conversion noise to twelve decimal places.
 */
function cleanFloatingNoise(value: number): number {
  return Number(value.toFixed(12))
}
