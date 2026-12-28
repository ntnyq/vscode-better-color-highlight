# Better Color Highlight documentation

English · [简体中文](zh/README.md)

## Guides

- [Getting started](guide/getting-started.md)
- [Marker styles and transparency](guide/highlighting.md)
- [Color hover and native picker](guide/color-hover.md)
- [Color navigation](guide/color-navigation.md)
- [Workspace palette](guide/workspace-palette.md)
- [Color contrast](guide/contrast.md)
- [CSS custom properties](guide/css-variables.md)
- [SCSS variables](guide/scss-variables.md)
- [Tailwind CSS theme colors](guide/tailwind.md)
- [Design tokens](guide/design-tokens.md)
- [Migration from Color Highlight](guide/migration.md)

## Reference

- [Commands](reference/commands.md)
- [Configuration settings](reference/configurations.md)
- [Supported color formats](reference/color-formats.md)
- [Native component colors](reference/native-colors.md)
- [Static CSS color expressions](reference/css-expressions.md)
- [ANSI SGR escape colors](reference/ansi-colors.md)
- [Compatibility and workspace trust](reference/compatibility.md)

## Development

- [Design records](design/README.md)
- [Color format research](research/2026-08-12-color-format-roadmap-research.md)
- [Performance baseline](performance-baseline.md)
- [Feature audit](repository-feature-audit.md)
- [Release process](releasing.md) and [release notes](releases/)

After changing commands or settings in `package.json`, update the Chinese descriptions
in `scripts/docs-zh.ts` and run `pnpm generate:meta` to refresh `src/meta.ts` and both
languages' command and configuration references.

[Extension overview](../README.md)
