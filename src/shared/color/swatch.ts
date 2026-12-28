import { parseResolvedColor, type ColorPresentations } from './presentation'

type Preview = Pick<ColorPresentations, 'hex' | 'alpha'>

/** Keep the palette icon small and use the source's byte order in hover labels. */
export function createColorSwatch(color: string, preview: 'icon' | Preview) {
  const rgba = parseResolvedColor(color)

  if (!rgba) {
    return null
  }

  const { r, g, b, a } = rgba
  const icon = preview === 'icon'
  const { width, height, radius, canvasWidth, canvasHeight } = icon
    ? { width: 16, height: 16, radius: 3, canvasWidth: 16, canvasHeight: 16 }
    : { width: 156, height: 80, radius: 8, canvasWidth: 320, canvasHeight: 88 }
  const bounds = `width="${width}" height="${height}" rx="${radius}"`
  const checkerboard =
    a < 1
      ? '<pattern id="grid" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#fff"/><path fill="#bbb" d="M0 0h4v4H0zM4 4h4v4H4z"/></pattern>' +
        `<rect ${bounds} fill="url(#grid)"/>`
      : ''
  const swatch = [
    checkerboard,
    `<rect ${bounds} fill="rgb(${r},${g},${b})" fill-opacity="${a}"/>`,
    `<rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="${radius - 0.5}" fill="none" stroke="#888" stroke-opacity=".75"/>`,
  ].join('')

  // Only allow ASCII color labels inside the embedded SVG.
  if (
    !icon &&
    (!/^#[\da-f]{6}(?:[\da-f]{2})?$/iu.test(preview.hex) ||
      !/^\d+(?:\.\d+)?%$/u.test(preview.alpha))
  ) {
    return null
  }

  const content = icon
    ? swatch
    : [
        '<rect width="320" height="88" rx="11" fill="#161e2c"/>',
        `<g transform="translate(4 4)">${swatch}</g>`,
        `<text x="176" y="41" font-family="monospace" font-size="22" font-weight="bold" fill="#f8fafc">${preview.hex.toUpperCase()}</text>`,
        `<circle cx="181" cy="60" r="5" fill="rgb(${r},${g},${b})" stroke="#ffffff" stroke-opacity=".35"/>`,
        `<text x="193" y="65" font-family="sans-serif" font-size="13" fill="#cbd5e1">${preview.alpha} opacity</text>`,
      ].join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasWidth}" height="${canvasHeight}">${content}</svg>`

  return `data:image/svg+xml;base64,${btoa(svg)}`
}
