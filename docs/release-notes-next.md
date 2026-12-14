# v0.11.0 release notes

Changes since [v0.10.0](releases/v0.10.0.md).

## Color hovers

- Show how CSS custom properties and design token aliases resolve to a color
  when `color-highlight.enableHover` is enabled. The reference chain includes
  the file and line of each declaration. With color navigation enabled, select
  a location to open its definition in supported workspaces.
- Mark CSS fallbacks when used and show separate inputs for expressions such
  as `color-mix()`. Design token references respect workspace trust and
  cross-file settings. Hover actions for token aliases remain copy-only.

## Compatibility

- Restore support for VS Code 1.116.0 and later. Pin the API types to 1.116.0
  and test both the minimum and stable desktop versions on Ubuntu and Windows.

## Validation on 2026-12-14

- On macOS arm64 with Node.js 26.13.1 and pnpm 12.29.0, `pnpm release:check`
  passed formatting, lint, TypeScript, 2,722 tests in 89 files, Electron
  (VS Code 1.150.0), Chromium Web, and isolated VSIX installation and activation.
- Desktop extension-host tests also passed on VS Code 1.116.0.
- The preparation build contained eight files. Its SHA-256 was
  `142de06c4e26c7c9b4993835199f4f10f2d39162c39ca2ac0293cd875613c703`.
