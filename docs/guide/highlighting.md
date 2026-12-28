# Marker styles and transparency

English · [简体中文](../zh/guide/highlighting.md)

Set `color-highlight.markerType` to `background` (default), `outline`,
`foreground`, `underline`, `dot-before`, or `dot-after`. Set
`color-highlight.markRuler` to `false` to hide overview ruler indicators.

Markers use opaque RGB so that even fully transparent colors remain visible. **Dashed** strokes indicate partial opacity and **dotted** strokes indicate zero opacity. Hover with `color-highlight.enableHover` enabled to see the exact opacity.

- `background` uses a 1px border matching the opaque fill. For transparent colors, `background`, `dot-before`, and `dot-after` use a contrasting black or white border.
- `outline` uses a 2px border with a 3px corner radius. Opaque colors use a solid line.
- `underline` uses the color itself for the line. `foreground` adds an underline in the editor's text color only for colors with transparency.

See [color hover and the native picker](color-hover.md) for swatch behavior.

[Documentation index](../README.md)
