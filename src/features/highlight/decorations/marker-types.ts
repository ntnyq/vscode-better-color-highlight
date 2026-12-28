import { type DecorationRenderOptions, OverviewRulerLane } from 'vscode'
import { getContrastColor, rgbString } from '../../../shared/color'
import {
  parseResolvedColor,
  type RgbaColor,
} from '../../../shared/color/presentation'
import type { DecorationStyle } from '../types'

/** Keep markers readable at any opacity, including fully transparent colors. */
function markerStroke(alpha: number) {
  if (alpha === 0) {
    return 'dotted'
  }

  return alpha < 1 ? 'dashed' : 'solid'
}

/**
 * Build VS Code decoration render options for a given marker type and color.
 *
 * @param markerType - The decoration style.
 * @param color - Resolved rgb() or rgba() value in display order.
 * @param markRuler - Whether to show the color in the overview ruler.
 */
export function buildDecorationOptions(
  markerType: DecorationStyle,
  color: string,
  markRuler: boolean,
): DecorationRenderOptions {
  const rgba = parseResolvedColor(color) ?? { r: 0, g: 0, b: 0, a: 1 }
  const displayColor = rgbString(rgba.r, rgba.g, rgba.b)
  const options = markerOptions(markerType, rgba, displayColor)

  if (markRuler) {
    options.overviewRulerColor = displayColor
    options.overviewRulerLane = OverviewRulerLane.Center
  }

  return options
}

function markerOptions(
  markerType: DecorationStyle,
  rgba: RgbaColor,
  displayColor: string,
): DecorationRenderOptions {
  if (markerType === 'ruler-only') {
    return {}
  }

  const { r, g, b, a } = rgba
  const stroke = markerStroke(a)

  switch (markerType) {
    case 'background': {
      const color = getContrastColor(r, g, b)

      return {
        backgroundColor: displayColor,
        color,
        borderRadius: '3px',
        border: `1px ${stroke} ${a < 1 ? color : displayColor}`,
      }
    }
    case 'outline': {
      return {
        border: `2px ${stroke} ${displayColor}`,
        borderRadius: '3px',
      }
    }
    case 'foreground': {
      return {
        color: displayColor,
        // Keep the opacity cue visible when the text matches the editor background.
        ...(a < 1 && {
          textDecoration: `underline ${stroke} var(--vscode-editor-foreground)`,
        }),
      }
    }
    case 'underline': {
      return {
        textDecoration: `underline ${stroke} ${displayColor} 2px`,
      }
    }
    case 'dot-before':
    case 'dot-after': {
      return dotOptions(markerType, displayColor, rgba)
    }
    default: {
      return {}
    }
  }
}

function dotOptions(
  markerType: 'dot-before' | 'dot-after',
  displayColor: string,
  { r, g, b, a }: RgbaColor,
): DecorationRenderOptions {
  const dot = {
    contentText: ' ',
    margin: '0.1em 0.2em 0 0.2em',
    width: '0.7em',
    height: '0.7em',
    backgroundColor: displayColor,
    borderRadius: '50%',
    ...(a < 1 && {
      border: `1px ${markerStroke(a)} ${getContrastColor(r, g, b)}`,
    }),
  }

  return markerType === 'dot-before' ? { before: dot } : { after: dot }
}
