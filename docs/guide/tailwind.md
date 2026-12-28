# Tailwind CSS theme colors

English · [简体中文](../zh/guide/tailwind.md)

Tailwind color utilities use one of two bundled palettes. The legacy palette
keeps existing Tailwind CSS v3 projects compatible, while the v4 palette comes
from Tailwind's official `tailwindcss/colors` export and includes its published
OKLCH values and color families.

## Palette selection

`color-highlight.tailwindColorMode` controls palette selection:

- `auto` (the default) uses the v4 palette when the current document or a
  loaded theme source contains CSS-first v4 signals: a top-level `@theme`, an
  `@reference`, or `@import "tailwindcss"`. Without v4 signals it keeps the v3
  palette.
- `v3` always uses the legacy v3 palette, then applies custom theme
  declarations.
- `v4` always uses the official v4 palette, then applies custom theme
  declarations.

## Custom themes

The extension reads top-level `@theme`, `@theme inline`, and `@theme static`
blocks in source order. Direct `--color-*` values and exact
`var(--color-other)` aliases create or replace utility colors. Both
`--color-*: initial` and `--*: initial` reset the color namespace, while
`--color-name: initial` removes one color. An inline theme alias may also
resolve through a regular custom property when that property has one
unambiguous selector/at-rule context. Nested or malformed theme blocks,
cycles, missing aliases, ambiguous properties, unsupported colors, and
composite values are skipped instead of guessed.

For markup and script documents, configure trusted theme sources with files,
directories, or glob patterns:

```jsonc
{
  "color-highlight.tailwindColorMode": "auto",
  "color-highlight.tailwindStylesheetPaths": [
    "./src/theme.css",
    "./src/styles",
    "./packages/*/theme.css",
  ],
}
```

The default empty `tailwindStylesheetPaths` array disables cross-file Tailwind
theme loading. Loading also requires workspace trust. Each highlight or
navigation load follows only relative CSS `@import` and `@reference`
dependencies and reads at most 32 theme files per request, to a maximum
dependency depth of 5, with a limit of 512 KiB per file. Package, HTTP, data,
absolute, non-CSS, unreadable, and over-limit dependencies are not followed.
An import of `tailwindcss` selects v4 in `auto` mode but does not read package
internals.

## Utility syntax

Supported utility syntax includes custom theme names, variants, gradients,
SVG colors, borders, rings, shadows, slash opacity, leading v3-compatible and
trailing v4 important modifiers, arbitrary colors such as `bg-[#50d71e]` and
`text-[oklch(...)]`, and custom-property shorthand such as
`bg-(--color-brand)`. Prefix variants such as `tw:hover:bg-red-600` and
trailing important utilities such as `bg-red-500!` are also recognized.
Numeric slash opacity is a percentage: `/0.5` means 0.5% opacity, while
the arbitrary modifier `/[0.5]` means 50%.
Incomplete dynamic template fragments, arbitrary expressions that are not a
complete supported color, malformed utilities, and negative color utilities
are ignored.

## Navigation

Go to Definition and Peek Definition for a Tailwind utility point to the final
custom `--color-*` declaration or uniquely resolved inline custom property.
This works in enabled markup, component, script, and style languages. Bundled
palette colors and arbitrary literal colors have no workspace definition, so
they do not produce a link. Navigation uses the same mode, source order,
resets, aliases, trust gate, configured paths, and loading bounds as color
highlighting.

The Tailwind compiler is not bundled or run. The extension does not execute
JavaScript configuration, plugins, or arbitrary project code, and it does not
search the workspace beyond configured theme paths and their bounded relative
dependencies. Workspace file access uses VS Code APIs so the same behavior is
available in desktop, Web, and virtual workspaces when the files are readable.

[Documentation index](../README.md)
