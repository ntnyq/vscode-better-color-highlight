# Color hover and native picker

English · [简体中文](../zh/guide/color-hover.md)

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

## Reference chains

Enable `color-highlight.enableHover` to see how a CSS custom property or DTCG
alias resolves to a color. Hover over `var(--button-bg)` in this example to
see `--button-bg → --primary → --blue-500 → #3b82f6`.

```css
:root {
  --blue-500: #3b82f6;
  --primary: var(--blue-500);
  --button-bg: var(--primary);
}

.button {
  background: var(--button-bg);
}
```

The **Reference chain** section shows the filename and line of each selected
declaration. With color navigation enabled, click a location to open its
definition in supported workspaces. CSS fallbacks are marked when used, and
functions such as `color-mix()` list their inputs separately. In the [YAML example](design-tokens.md), hovering over `{palette.brand}` shows `palette.accent` followed
by `palette.brand`. DTCG `$ref` pointers follow the same cross-file settings
and workspace trust requirements as highlighting.

DTCG aliases remain copy-only.

## Native picker

When `color-highlight.enableColorPicker` is enabled, detected colors are also
provided to VS Code's native color picker with HEX, RGB, HSL, and OKLCH
replacement presentations. The picker is disabled by default. When disabled,
the extension leaves VS Code's built-in color provider and other extensions'
color providers in control of swatches and replacement formats.

With the picker enabled, the extension checks the combined color ranges
returned by VS Code in every marker style. It yields a native swatch to
another provider only when the text range and 8-bit RGBA values match.
Changing detection settings such as `color-highlight.matchWords` refreshes
the picker when the detected colors change, without requiring a text edit.

In `dot-before` and `dot-after` modes, a native swatch hides a dot only
within `editor.colorDecoratorsLimit` and for the same range and color.
The comparison allows one step of RGB rounding per channel and requires
the same alpha byte. For example, with `color-highlight.useARGB` enabled,
`#80ff0000` keeps its red dot if the only native swatch interprets the value
as fully transparent RGBA. Conflicting swatches can appear side by side.
Read-only references keep their dots unless another provider covers them.
Turning off `editor.colorDecorators` restores all dots. Other marker styles
and `color-highlight.markRuler` are independent of the picker.

If a language overrides `editor.defaultColorDecorators` to `auto` while the
workspace forces `always` or `never`, VS Code can return the same ranges for
an empty provider and for no provider. The extension keeps dots in ambiguous
cases, so a built-in swatch may appear beside a dot. A third-party provider
returning the complete built-in list with identical colors and ranges also
cannot be distinguished from the built-in provider.

While a color query is pending, edits show fallback dots and only the
latest document version is queued. If a result arrives after five seconds
or more, the extension discards it and asks for confirmation once. If the
original query is still pending at eight seconds, confirmation starts then.

The confirmation has its own five-second limit. If it takes five seconds or
longer, the extension keeps the dots visible and makes no further attempt
until the next refresh. VS Code cannot cancel these commands. If both remain
pending, a new refresh can start a query only after one command finishes.

[Documentation index](../README.md)
