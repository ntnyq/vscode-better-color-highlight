import { mapChannels } from '../../../shared/color/map-channels'
import {
  hslToSrgb,
  hwbToSrgb,
  srgbToHsl,
  srgbToHwb,
  linearSrgbToXyz,
  srgbToLinear,
  multiplyMatrixAndVector,
  a98RgbToLinear,
  prophotoToLinear,
  adaptD50ToD65,
  rec2020ToLinear,
  labToXyzD50,
  lchToLab,
  oklabToLinearSrgb,
  xyzToLinearSrgb,
  linearToSrgb,
  linearToA98Rgb,
  adaptD65ToD50,
  linearToProphoto,
  linearToRec2020,
  xyzD50ToLab,
  labToLch,
  linearSrgbToOklab,
} from './color-conversions'
import type { CssColorSpace, ColorChannels } from './space'

/**
 * Convert supported color-space channels to XYZ with a D65 white point.
 */
export function toXyzD65(
  space: CssColorSpace,
  channels: ColorChannels,
): ColorChannels {
  return toXyzD65BySpace[space](channels)
}

const toXyzD65BySpace: Record<
  CssColorSpace,
  (input: ColorChannels) => ColorChannels
> = {
  srgb(channels) {
    return linearSrgbToXyz(mapChannels(channels, srgbToLinear))
  },
  'srgb-linear'(channels) {
    return linearSrgbToXyz(channels)
  },
  'display-p3'(channels) {
    return multiplyMatrixAndVector(
      [
        [0.48657095, 0.26566769, 0.19821729],
        [0.22897456, 0.69173852, 0.07928691],
        [0, 0.04511338, 1.04394437],
      ],
      mapChannels(channels, srgbToLinear),
    )
  },
  'display-p3-linear'(channels) {
    return multiplyMatrixAndVector(
      [
        [0.48657095, 0.26566769, 0.19821729],
        [0.22897456, 0.69173852, 0.07928691],
        [0, 0.04511338, 1.04394437],
      ],
      channels,
    )
  },
  'a98-rgb'(channels) {
    return multiplyMatrixAndVector(
      [
        [0.5767309, 0.185554, 0.1881852],
        [0.2973769, 0.6273491, 0.0752741],
        [0.0270343, 0.0706872, 0.9911085],
      ],
      mapChannels(channels, a98RgbToLinear),
    )
  },
  'prophoto-rgb'(channels) {
    return prophotoToXyz(channels)
  },
  rec2020(channels) {
    return multiplyMatrixAndVector(
      [
        [0.63695805, 0.1446169, 0.16888098],
        [0.26270021, 0.67799807, 0.05930172],
        [0, 0.02807269, 1.06098506],
      ],
      mapChannels(channels, rec2020ToLinear),
    )
  },
  'xyz-d65'(channels) {
    return channels
  },
  'xyz-d50'(channels) {
    return adaptD50ToD65(channels)
  },
  lab(channels) {
    return adaptD50ToD65(labToXyzD50(channels))
  },
  lch(channels) {
    return adaptD50ToD65(labToXyzD50(lchToLab(channels)))
  },
  oklab(channels) {
    return linearSrgbToXyz(oklabToLinearSrgb(channels))
  },
  oklch(channels) {
    return linearSrgbToXyz(oklabToLinearSrgb(lchToLab(channels)))
  },
  hsl(channels) {
    return toXyzD65('srgb', hslToSrgb(channels))
  },
  hwb(channels) {
    return toXyzD65('srgb', hwbToSrgb(channels))
  },
}

function prophotoToXyz(channels: ColorChannels) {
  const xyzD50 = multiplyMatrixAndVector(
    [
      [0.7976749, 0.1351917, 0.0313534],
      [0.2880402, 0.7118741, 0.0000857],
      [0, 0, 0.82521],
    ],
    mapChannels(channels, prophotoToLinear),
  )

  return adaptD50ToD65(xyzD50)
}

/**
 * Convert XYZ D65 channels to a supported target color space.
 */
export function fromXyzD65(
  space: CssColorSpace,
  xyz: ColorChannels,
): ColorChannels {
  return fromXyzD65BySpace[space](xyz)
}

const fromXyzD65BySpace: Record<
  CssColorSpace,
  (input: ColorChannels) => ColorChannels
> = {
  srgb(xyz) {
    return mapChannels(xyzToLinearSrgb(xyz), linearToSrgb)
  },
  'srgb-linear'(xyz) {
    return xyzToLinearSrgb(xyz)
  },
  'display-p3'(xyz) {
    const linear = multiplyMatrixAndVector(
      [
        [2.49349691, -0.93138362, -0.40271078],
        [-0.82948897, 1.76266406, 0.02362469],
        [0.03584583, -0.07617239, 0.95688452],
      ],
      xyz,
    )

    return mapChannels(linear, linearToSrgb)
  },
  'display-p3-linear'(xyz) {
    const linear = multiplyMatrixAndVector(
      [
        [2.49349691, -0.93138362, -0.40271078],
        [-0.82948897, 1.76266406, 0.02362469],
        [0.03584583, -0.07617239, 0.95688452],
      ],
      xyz,
    )

    return linear
  },
  'a98-rgb'(xyz) {
    return toA98Channels(xyz)
  },
  'prophoto-rgb'(xyz) {
    return mapChannels(
      multiplyMatrixAndVector(
        [
          [1.3459433, -0.2556075, -0.0511118],
          [-0.5445989, 1.5081673, 0.0205351],
          [0, 0, 1.2118128],
        ],
        adaptD65ToD50(xyz),
      ),
      linearToProphoto,
    )
  },
  rec2020(xyz) {
    return mapChannels(
      multiplyMatrixAndVector(
        [
          [1.71665119, -0.35567078, -0.25336628],
          [-0.66668435, 1.61648124, 0.01576855],
          [0.01763986, -0.04277061, 0.94210312],
        ],
        xyz,
      ),
      linearToRec2020,
    )
  },
  'xyz-d65'(xyz) {
    return xyz
  },
  'xyz-d50'(xyz) {
    return adaptD65ToD50(xyz)
  },
  lab(xyz) {
    return xyzD50ToLab(adaptD65ToD50(xyz))
  },
  lch(xyz) {
    return labToLch(xyzD50ToLab(adaptD65ToD50(xyz)))
  },
  oklab(xyz) {
    return linearSrgbToOklab(xyzToLinearSrgb(xyz))
  },
  oklch(xyz) {
    return labToLch(linearSrgbToOklab(xyzToLinearSrgb(xyz)))
  },
  hsl(xyz) {
    return srgbToHsl(fromXyzD65('srgb', xyz))
  },
  hwb(xyz) {
    return srgbToHwb(fromXyzD65('srgb', xyz))
  },
}

function toA98Channels(xyz: ColorChannels): ColorChannels {
  return mapChannels(
    multiplyMatrixAndVector(
      [
        [2.041369, -0.5649464, -0.3446944],
        [-0.969266, 1.8760108, 0.041556],
        [0.0134474, -0.1183897, 1.0154096],
      ],
      xyz,
    ),
    linearToA98Rgb,
  )
}
