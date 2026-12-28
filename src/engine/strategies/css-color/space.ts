import { hslToSrgb, hwbToSrgb, srgbToHsl, srgbToHwb } from './color-conversions'
import { toXyzD65, fromXyzD65 } from './xyz'

export { normalizeHue } from './color-conversions'

/**
 * Processing spaces supported by CSS color conversion and interpolation.
 */
export type CssColorSpace =
  | 'a98-rgb'
  | 'display-p3'
  | 'display-p3-linear'
  | 'hsl'
  | 'hwb'
  | 'lab'
  | 'lch'
  | 'oklab'
  | 'oklch'
  | 'prophoto-rgb'
  | 'rec2020'
  | 'srgb'
  | 'srgb-linear'
  | 'xyz-d50'
  | 'xyz-d65'

/**
 * Three non-alpha coordinates in the order defined by the color space.
 */
export type ColorChannels = [number, number, number]

/**
 * Missing flags for the three coordinates followed by alpha.
 */
export type MissingColorComponents = [boolean, boolean, boolean, boolean]

/**
 * Color coordinates and missing-component metadata retained across conversions.
 */
export interface CssColorValue {
  /**
   * Opacity on the 0–1 scale, tracked separately from color coordinates.
   */
  readonly alpha: number

  /**
   * Numeric coordinates in the units of the current color space.
   */
  readonly channels: ColorChannels

  /**
   * Components to carry over from the other color during interpolation.
   */
  readonly missing: MissingColorComponents

  /**
   * Coordinate system that determines channel order and units.
   */
  readonly space: CssColorSpace
}

/**
 * Group of analogous channels used to transfer missing values between color
 * spaces.
 */
type ComponentCategory =
  | 'blackness'
  | 'blue'
  | 'colorfulness'
  | 'green'
  | 'hue'
  | 'lightness'
  | 'opponent-a'
  | 'opponent-b'
  | 'red'
  | 'whiteness'

/**
 * Spaces with a circular hue coordinate that requires angular interpolation.
 */
const POLAR_SPACES: ReadonlySet<CssColorSpace> = new Set([
  'hsl',
  'hwb',
  'lch',
  'oklch',
])

/**
 * Analogous channel order shared by RGB and XYZ spaces.
 */
const RGB_COMPONENTS: readonly ComponentCategory[] = ['red', 'green', 'blue']

/**
 * Corresponding channel categories in the native order of each color space.
 */
const COMPONENT_CATEGORIES: Readonly<
  Record<CssColorSpace, readonly ComponentCategory[]>
> = {
  'a98-rgb': RGB_COMPONENTS,
  'display-p3': RGB_COMPONENTS,
  'display-p3-linear': RGB_COMPONENTS,
  hsl: ['hue', 'colorfulness', 'lightness'],
  hwb: ['hue', 'whiteness', 'blackness'],
  lab: ['lightness', 'opponent-a', 'opponent-b'],
  lch: ['lightness', 'colorfulness', 'hue'],
  oklab: ['lightness', 'opponent-a', 'opponent-b'],
  oklch: ['lightness', 'colorfulness', 'hue'],
  'prophoto-rgb': RGB_COMPONENTS,
  rec2020: RGB_COMPONENTS,
  srgb: RGB_COMPONENTS,
  'srgb-linear': RGB_COMPONENTS,
  'xyz-d50': RGB_COMPONENTS,
  'xyz-d65': RGB_COMPONENTS,
}

/**
 * Whether a CSS color space uses a cylindrical hue component.
 *
 * @param space - Processing space selected for interpolation.
 * @returns Whether the space has an angular hue component.
 */
export function isPolarColorSpace(space: CssColorSpace): boolean {
  return POLAR_SPACES.has(space)
}

/**
 * Index of a polar color space's hue channel.
 *
 * @param space - Coordinate system used by the color.
 * @returns Zero for HSL and HWB, two for LCH and Oklch, or null for other
 *   spaces.
 */
export function getHueChannelIndex(space: CssColorSpace): number | null {
  if (space === 'hsl' || space === 'hwb') {
    return 0
  }

  if (space === 'lch' || space === 'oklch') {
    return 2
  }

  return null
}

/**
 * Convert a high-precision color value without clipping intermediate channels.
 *
 * @param color - Source coordinates and missing-component flags.
 * @param targetSpace - Processing space for the result.
 * @param options - Preserve powerless channels when a relative expression may
 *   restore their effect.
 * @returns Converted coordinates with alpha and analogous missing channels
 *   retained.
 */
export function convertCssColor(
  color: CssColorValue,
  targetSpace: CssColorSpace,
  options: { readonly preservePowerless?: boolean } = {},
): CssColorValue {
  const sourceMissing =
    options.preservePowerless === true
      ? color.missing
      : getEffectiveMissing(color)

  if (color.space === targetSpace) {
    return {
      ...color,
      missing: sourceMissing,
    }
  }

  const channels = convertChannels(color.space, targetSpace, color.channels)
  const missing = convertMissingComponents(
    color.space,
    targetSpace,
    sourceMissing,
  )

  if (options.preservePowerless !== true) {
    const targetPowerless = getPowerlessComponents(targetSpace, channels)

    for (let index = 0; index < 3; index++) {
      missing[index] ||= targetPowerless[index]
    }
  }

  return {
    alpha: color.alpha,
    channels,
    missing,
    space: targetSpace,
  }
}

/**
 * Convert channels directly where supported or through XYZ D65.
 */
function convertChannels(
  sourceSpace: CssColorSpace,
  targetSpace: CssColorSpace,
  channels: ColorChannels,
): ColorChannels {
  if (sourceSpace === 'hsl' && targetSpace === 'srgb') {
    return hslToSrgb(channels)
  }

  if (sourceSpace === 'hwb' && targetSpace === 'srgb') {
    return hwbToSrgb(channels)
  }

  if (sourceSpace === 'srgb' && targetSpace === 'hsl') {
    return srgbToHsl(channels)
  }

  if (sourceSpace === 'srgb' && targetSpace === 'hwb') {
    return srgbToHwb(channels)
  }

  return fromXyzD65(targetSpace, toXyzD65(sourceSpace, channels))
}

/**
 * Create a color in its native space, preserving any missing components.
 *
 * @param space - Coordinate system for the supplied channel values.
 * @param channels - Three coordinates in native space order.
 * @param alpha - Opacity on the 0–1 scale, defaulting to opaque.
 * @param missing - Flags for each channel and alpha, all present by default.
 * @returns A color retaining the supplied channel and flag arrays.
 */
export function createCssColor(
  space: CssColorSpace,
  channels: ColorChannels,
  alpha = 1,
  missing: MissingColorComponents = [false, false, false, false],
): CssColorValue {
  return {
    alpha,
    channels,
    missing,
    space,
  }
}

/**
 * Transfer missing-component flags between analogous color-space channels.
 */
function convertMissingComponents(
  sourceSpace: CssColorSpace,
  targetSpace: CssColorSpace,
  sourceMissing: MissingColorComponents,
): MissingColorComponents {
  const sourceCategories = COMPONENT_CATEGORIES[sourceSpace]
  const targetCategories = COMPONENT_CATEGORIES[targetSpace]
  const missing: MissingColorComponents = [
    false,
    false,
    false,
    sourceMissing[3],
  ]
  const analogousSource = new Set<number>()
  const analogousTarget = new Set<number>()

  for (let targetIndex = 0; targetIndex < 3; targetIndex++) {
    const sourceIndex = sourceCategories.indexOf(targetCategories[targetIndex])

    if (sourceIndex === -1) {
      continue
    }

    analogousSource.add(sourceIndex)
    analogousTarget.add(targetIndex)
    missing[targetIndex] = sourceMissing[sourceIndex]
  }

  const remainingSource = [0, 1, 2].filter(index => !analogousSource.has(index))
  const remainingTarget = [0, 1, 2].filter(index => !analogousTarget.has(index))

  if (
    remainingSource.length > 0 &&
    remainingSource.every(index => sourceMissing[index])
  ) {
    for (const index of remainingTarget) {
      missing[index] = true
    }
  }

  return missing
}

/**
 * Combine explicit missing flags with powerless components for interpolation.
 */
function getEffectiveMissing(color: CssColorValue): MissingColorComponents {
  const missing = [...color.missing] as MissingColorComponents
  const powerless = getPowerlessComponents(color.space, color.channels)

  for (let index = 0; index < 3; index++) {
    missing[index] ||= powerless[index]
  }

  return missing
}

/**
 * Identify hue components that have no effect at the current channel values.
 */
function getPowerlessComponents(
  space: CssColorSpace,
  channels: ColorChannels,
): MissingColorComponents {
  const missing: MissingColorComponents = [false, false, false, false]

  if (space === 'hsl') {
    missing[0] = channels[1] <= 0.00001
  } else if (space === 'hwb') {
    missing[0] = channels[1] + channels[2] >= 0.99999
  } else if (space === 'lch' || space === 'oklch') {
    missing[2] = Math.abs(channels[1]) < 1e-12
  }

  return missing
}
