# 🎨 vscode-better-color-highlight

English · [简体中文](README.zh-CN.md)

[![GitHub release](https://img.shields.io/github/v/release/ntnyq/vscode-better-color-highlight?include_prereleases)](https://github.com/ntnyq/vscode-better-color-highlight/releases/latest)
[![Visual Studio Marketplace](https://img.shields.io/badge/Visual%20Studio%20Marketplace-install-blue)](https://marketplace.visualstudio.com/items?itemName=ntnyq.vscode-better-color-highlight)
[![GitHub Workflow Status](https://img.shields.io/github/actions/workflow/status/ntnyq/vscode-better-color-highlight/ci.yml?branch=main)](https://github.com/ntnyq/vscode-better-color-highlight/actions/workflows/ci.yml)
[![GitHub top language](https://img.shields.io/github/languages/top/ntnyq/vscode-better-color-highlight)](https://github.com/ntnyq/vscode-better-color-highlight)
[![GitHub](https://img.shields.io/github/license/ntnyq/vscode-better-color-highlight)](https://github.com/ntnyq/vscode-better-color-highlight/blob/main/LICENSE)

Highlight and preview colors in multiple formats across code, comments, and strings.

Requires VS Code 1.116.0 or later.

Install [Better Color Highlight](https://marketplace.visualstudio.com/items?itemName=ntnyq.vscode-better-color-highlight)
or run this command in VS Code Quick Open (`Ctrl+P` / `⌘P`).

```text
ext install ntnyq.vscode-better-color-highlight
```

[Getting started](docs/guide/getting-started.md) · [Documentation](docs/README.md) · [Settings](docs/reference/configurations.md) · [Commands](docs/reference/commands.md)

## Preview

Highlight CSS variables, color functions, and Tailwind utilities in the editor.

![CSS and Tailwind color highlighting](docs/screenshots/highlight.png)

<details>
<summary>Color hover</summary>

Enable `color-highlight.enableHover` to preview a color, copy or replace its value, adjust opacity, and follow variable references.

![Translucent color preview with a format table, action buttons, and a CSS variable reference chain](docs/screenshots/hover.png)

</details>

<details>
<summary>Workspace palette and contrast checks</summary>

Run **Color Highlight: Show Workspace Palette** to find colors by frequency. Select a row to see occurrences, or use **Check contrast** to compare two colors. The checkerboard shows transparency in the palette and hover preview.

![Workspace palette with color swatches, occurrence counts, and contrast action](docs/screenshots/palette.png)

</details>

## Features

- Choose a background, outline, underline, foreground, or dot
  [marker](docs/guide/highlighting.md). Dashed and dotted strokes distinguish
  partially and fully transparent colors.
- [Hover over a color](docs/guide/color-hover.md) to copy HEX, RGB, HSL, or
  OKLCH, convert editable values in place, or adjust opacity. You can also
  enable the native VS Code color picker.
- Use [Go to Definition](docs/guide/color-navigation.md) to follow variable
  references, token aliases, and Android color resources.
- Open the [workspace palette](docs/guide/workspace-palette.md) to find
  repeated colors and jump to their occurrences.
- [Check WCAG contrast](docs/guide/contrast.md) for two colors or enable
  warnings for low-contrast text in CSS, inline styles, and Tailwind classes.

## Common settings

Highlighting starts automatically. To use outlines, enable hover actions,
and skip Markdown files, add these entries to `settings.json`.

```json
{
  "color-highlight.markerType": "outline",
  "color-highlight.enableHover": true,
  "color-highlight.languages": ["*", "!markdown"]
}
```

For a shorter hover preview, see [how to hide MDN documentation](docs/guide/color-hover.md#hide-mdn-references-and-property-documentation).

## Supported colors

| Source                                                      | Examples                                                                                                 |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Hex and named colors                                        | `#fa0`, `#ff880080`, `rebeccapurple`                                                                     |
| CSS functions                                               | `rgb(255 0 0 / 50%)`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `color()`                |
| [Static CSS expressions](docs/reference/css-expressions.md) | `color-mix(in srgb, red, blue)`, `rgb(from red r g b / .5)`                                              |
| Stylesheet variables                                        | [CSS custom properties](docs/guide/css-variables.md), [SCSS](docs/guide/scss-variables.md), Less, Stylus |
| [Tailwind CSS](docs/guide/tailwind.md)                      | `bg-red-500`, `hover:border-white/75`, v4 `@theme` colors                                                |
| [Design tokens](docs/guide/design-tokens.md)                | JSON, JSONC, `.tokens`, YAML, DTCG aliases                                                               |
| [Native colors](docs/reference/native-colors.md)            | Android, Compose, SwiftUI, UIKit, Unity                                                                  |
| Other formats                                               | Flutter, Hyprland, [ANSI SGR escapes](docs/reference/ansi-colors.md)                                     |

See the [format reference](docs/reference/color-formats.md) for the complete
list and language-specific alpha order.

## Switching from Color Highlight

Better Color Highlight keeps the `color-highlight.*` namespace and adds
modern CSS expressions, Tailwind themes, design tokens, and workspace tools.
Disable the original extension to avoid duplicate markers. The
[migration guide](docs/guide/migration.md) maps settings and commands.

## VS Code Web

This extension supports browser-based VS Code environments, including [vscode.dev](https://vscode.dev) and [github.dev](https://github.dev).
Runtime file access uses the VS Code Workspace FS API, so SCSS dependency resolution can work with web and virtual workspace file systems when those files are readable by VS Code.

See [compatibility and workspace trust](docs/reference/compatibility.md)
for cross-file behavior.

## 🙏 Credits

This extension is implemented based on [naumovs/vscode-ext-color-highlight](https://github.com/naumovs/vscode-ext-color-highlight.git).
Thanks to the original project and its contributors for the foundation of the VS Code color highlighting experience.

## 📄 License

[MIT](./LICENSE) License © 2026-PRESENT [ntnyq](https://github.com/ntnyq)
