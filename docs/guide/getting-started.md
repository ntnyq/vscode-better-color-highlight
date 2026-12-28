# Getting started

English · [简体中文](../zh/guide/getting-started.md)

Install [Better Color Highlight](https://marketplace.visualstudio.com/items?itemName=ntnyq.vscode-better-color-highlight)
in VS Code 1.116.0 or later. If you use Color Highlight by naumovs, follow
the [migration guide](migration.md) to avoid duplicate decorations.

## Try a color

Open a CSS file and paste this rule.

```css
.button {
  color: #fff;
  background-color: #1d4ed8;
}
```

Both values should have background markers. Place the cursor on the background
value and run **Color Highlight: Copy Color as RGB** from the Command Palette.

## Customize the preview

Open **Preferences: Open User Settings (JSON)** and add these entries.

```json
{
  "color-highlight.markerType": "outline",
  "color-highlight.enableHover": true
}
```

Hover over `#1d4ed8` to [copy or edit the color](color-hover.md).
To compare it with the text color, save the file in your workspace and
[check contrast](contrast.md).

## If markers are missing

Run **Color Highlight: Enable Better Color Highlight**. Check that
`color-highlight.languages` includes your language and that the file fits
within `color-highlight.maxFileSize`. See the [configuration defaults](../reference/configurations.md).

[Documentation index](../README.md)
