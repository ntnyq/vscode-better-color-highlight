import type { RgbaColor } from '../../shared/color/presentation'
import { convertCssColor, createCssColor } from './css-color/space'

/**
 * Resolve a deliberately small, literal-only subset of Compose RGB spaces.
 */
export function resolveComposeColorSpace(
  source: string,
): 'srgb' | 'srgb-linear' | 'display-p3' | null {
  const name = source.match(
    /^(?:androidx\.compose\.ui\.graphics\.colorspace\.)?ColorSpaces\.(?<name>Srgb|LinearSrgb|DisplayP3)$/u,
  )?.groups?.name

  switch (name) {
    case undefined:
      return null
    case 'Srgb': {
      return 'srgb'
    }
    case 'LinearSrgb': {
      return 'srgb-linear'
    }
    case 'DisplayP3': {
      return 'display-p3'
    }
    default: {
      return null
    }
  }
}

function androidHueColor(
  values: Map<string, number>,
  method: string | undefined,
  space: AndroidSpace,
  alpha: number,
): RgbaColor {
  const hue = values.get('hue') ?? 0
  const saturation = values.get('saturation') ?? 0
  const third = values.get(method === 'hsl' ? 'lightness' : 'value') ?? 0
  // HSV and HSL share hue but differ in the meaning of the third channel.
  const lightness = method === 'hsv' ? third * (1 - saturation / 2) : third
  let hslSaturation = saturation

  if (method === 'hsv') {
    hslSaturation =
      lightness === 0 || lightness === 1
        ? 0
        : (third - lightness) / Math.min(lightness, 1 - lightness)
  }

  const nativeRgb = convertCssColor(
    createCssColor('hsl', [hue, hslSaturation, lightness], alpha),
    'srgb',
  )
  const rgb = convertCssColor(
    createCssColor(space, nativeRgb.channels, alpha),
    'srgb',
  )

  return {
    r: rgb.channels[0] * 255,
    g: rgb.channels[1] * 255,
    b: rgb.channels[2] * 255,
    a: alpha,
  }
}

export function androidComponents(
  values: Map<string, number>,
  space: AndroidSpace,
  {
    isHue,
    method,
    alpha,
    scale,
  }: {
    isHue: boolean
    method: string | undefined
    alpha: number
    scale: number
  },
) {
  let color: RgbaColor

  if (isHue) {
    color = androidHueColor(values, method, space, alpha)
  } else {
    const rgb = convertCssColor(
      createCssColor(space, [
        (values.get('red') ?? 0) / scale,
        (values.get('green') ?? 0) / scale,
        (values.get('blue') ?? 0) / scale,
      ]),
      'srgb',
    ).channels

    color = {
      r: rgb[0] * 255,
      g: rgb[1] * 255,
      b: rgb[2] * 255,
      a: alpha,
    }
  }

  return color
}

type AndroidSpace = NonNullable<ReturnType<typeof resolveComposeColorSpace>>

export function pickerValues(
  next: RgbaColor,
  space: AndroidSpace,
  scale: number,
  method: string | undefined,
) {
  // Picker channels are sRGB; HSL/HSV must describe the original RGB space.
  const nativeRgb = convertCssColor(
    createCssColor('srgb', [next.r / 255, next.g / 255, next.b / 255]),
    space,
  ).channels.map(channel => Math.min(1, Math.max(0, channel)))
  const nextValues: Record<string, number> = {
    red: nativeRgb[0] * scale,
    green: nativeRgb[1] * scale,
    blue: nativeRgb[2] * scale,
    alpha: next.a * scale,
  }

  if (method === 'hsl' || method === 'hsv') {
    const hsl = convertCssColor(
      createCssColor('srgb', [nativeRgb[0], nativeRgb[1], nativeRgb[2]]),
      'hsl',
    ).channels
    const value = Math.max(...nativeRgb)

    nextValues.hue = hsl[0]
    nextValues.saturation = hsl[1]

    if (method === 'hsv') {
      nextValues.saturation =
        value === 0 ? 0 : 1 - Math.min(...nativeRgb) / value
    }

    nextValues.lightness = hsl[2]
    nextValues.value = value
  }

  return nextValues
}
