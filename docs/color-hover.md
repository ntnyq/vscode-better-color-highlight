# Color hover

Enable `color-highlight.enableHover` in VS Code and hover over a highlighted
value. The preview shows the resolved color, HEX value, and opacity. A
checkerboard behind the color indicates transparency.

The table below the preview lists HEX, RGB, HSL, and OKLCH values. Use the
blue copy button in the Actions column to copy the full value, even when it wraps.
Where the source format supports editing, use the purple arrow button to convert the
value in place or the minus and plus icons to adjust opacity by 10 percentage
points. Enable `color-highlight.enableColorPicker` for VS Code's native picker.

## Hide MDN references and property documentation

VS Code can show CSS property documentation above the color preview, including
when you hover over a value such as `var(--brand)` in `color: var(--brand)`.

To hide only the **MDN Reference** link, set `css.hover.references` to
`false`. To also hide the description, browser support, and syntax, add both
settings for each language you use to your user or workspace `settings.json`.

```json
{
  "color-highlight.enableHover": true,
  "css.hover.documentation": false,
  "css.hover.references": false,
  "scss.hover.documentation": false,
  "scss.hover.references": false,
  "less.hover.documentation": false,
  "less.hover.references": false
}
```

These VS Code settings affect all properties in each configured language,
including properties without colors. Keep editor hovers enabled so the color
preview and its actions remain available. Remove the corresponding settings
to restore the built-in defaults.
