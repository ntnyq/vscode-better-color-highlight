# Repository Guidelines

## Project Structure & Module Organization

This repository is a TypeScript VS Code extension built with
`reactive-vscode` and bundled by `tsdown`. Source code lives in `src/`.
Extension activation is in `src/index.ts`. VS Code configuration, commands,
and editor integration live in `src/extension/`; user-facing capabilities
live in `src/features/`; detection and parsing live in `src/engine/`; shared
color, CSS, workspace, logging, and constant modules live in `src/shared/`.
Tests live in `tests/`; playground fixtures live in `playground/`; static
assets live in `res/`; generated extension metadata is in `src/meta.ts`.

## Build, Test, and Development Commands

Use `pnpm` for all package tasks.

- `pnpm generate:meta`: refresh `src/meta.ts` and the command and configuration
  references in `docs/reference/` and `docs/zh/reference/` from `package.json`
  and `scripts/docs-zh.ts`.
- `pnpm dev`: run `tsdown` in watch mode for local extension development.
- `pnpm build`: bundle the extension into `dist/`.
- `pnpm test`: run unit/snapshot tests, build, then run headless Chromium Web tests.
- `pnpm test:all`: run unit/snapshot and desktop/Web tests. Opens VS Code.
- `pnpm test:unit`: run only the Vitest unit and snapshot suite.
- `pnpm test:e2e`: build, then run Electron and Chromium extension-host tests.
- `pnpm test:package`: package a VSIX, install it into a temporary profile,
  and verify the shipped extension activates and highlights colors.
- `pnpm bench`: run the detection performance baselines.
- `pnpm lint`: run `oxlint`.
- `pnpm format` / `pnpm format:check`: write or verify formatting with
  `oxfmt`.
- `pnpm typecheck`: run TypeScript checks with `tsc --noEmit`.
- `pnpm run pack`: create a `.vsix` package with `vsce` (the `run` is required
  to distinguish the script from pnpm's package-archive command).
- `pnpm release:version --release <version> --yes`: set the release version and
  regenerate metadata/build output without committing, tagging, or pushing.
- `pnpm release:check`: run formatting, lint, types, all unit/desktop/Web tests,
  and installed-VSIX checks against the current version.
- `pnpm release:verify`: check that the release tree is clean. Pushing a matching
  `v<version>` tag triggers the full checks, Marketplace publication via OIDC
  and GitHub release creation. See `docs/releasing.md`.

## Coding Style & Naming Conventions

Follow `.editorconfig` and `.oxfmtrc.jsonc`: 2-space indentation, LF line
endings, single quotes, no semicolons, trailing commas, and 80-column wrapping
where practical. Keep modules ESM-only and prefer focused exports. Name parser
strategy files by syntax, for example `hex.ts`, `scss-vars.ts`, or
`named-colors.ts`. Keep test files close to the behavior name, such as
`hex.test.ts` or `css-vars-cache.test.ts`.

## Testing Guidelines

Organize module tests by their source owner under `tests/engine/`,
`tests/extension/`, `tests/features/`, and `tests/shared/`. Group related
strategy suites by syntax family and feature suites by capability.
Cross-module lifecycle and playground snapshot tests live in
`tests/integration/`, with snapshots in its `__snapshots__/` directory.
Repository configuration, documentation, and release workflow checks live in
`tests/tooling/`. Reusable fixtures remain in `tests/fixtures/`.

Vitest covers parser, utility, cache, and snapshot behavior. Add focused unit
tests for new parsing rules or regression fixes, and update playground
snapshots only when behavior intentionally changes. Use `tests/e2e/` for
extension-host smoke coverage that needs real VS Code APIs. Run `pnpm test`
before submitting. CI runs desktop tests separately. Use `pnpm test:all` to
include desktop coverage locally. Run `pnpm test:package` before a release or
after changing the package contents. Benchmark measurements are informational, not CI
timing thresholds.

## Commit & Pull Request Guidelines

History uses Conventional Commits, such as `feat: support vscode web runtime`
and `fix: avoid highlighting css named-color identifiers`. Keep commits scoped
and imperative. Pull requests should describe the behavior change, list tests
run, link related issues, and include screenshots or short recordings when
decoration rendering changes.
