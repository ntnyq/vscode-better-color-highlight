# Color navigation

English · [简体中文](../zh/guide/color-navigation.md)

Go to Definition and Peek Definition are enabled by default for color-valued
references in CSS custom properties, SCSS variables, Less variables, Stylus
variables, and DTCG aliases or `$ref` values in JSON, JSONC, `.tokens`, YAML,
and YML. Android resource XML also supports `@color/name` navigation in trusted
workspaces.
References that are missing, cyclic, malformed, or do not ultimately resolve to
a supported color do not produce a definition.

CSS custom property navigation uses the reference's selector and at-rule
context. It prefers the latest declaration in the same context, and uses a
declaration from another context only when there is one conservative choice.
When multiple selector or at-rule contexts could win at runtime, navigation is
omitted instead of guessing.

All cross-file reads are disabled in untrusted workspaces. To turn off Go to
Definition and Peek Definition while keeping color highlighting enabled, use:

```jsonc
{
  "color-highlight.enableColorNavigation": false,
}
```

## Cross-file navigation

Stylesheet and design-token navigation follow the same opt-in and
workspace-trust gates as cross-file highlighting:

- CSS sources require `color-highlight.resolveCssVariablesAcrossFiles`, are
  read from `color-highlight.cssVariablePaths`, and must use a selector in
  `color-highlight.cssVariableTrustedSelectors`. Navigation reads at most 64
  source files of up to 512 KiB each.
- SCSS modules require `color-highlight.resolveScssVariablesAcrossFiles`;
  `color-highlight.scssLoadPaths` applies to non-relative modules. Resolution
  follows dependencies to a maximum depth of 5, reads at most 32 files, and
  limits each dependency to 512 KiB. Each request also probes at most 1,024
  unique module candidate paths, including missing files.
- DTCG `$ref` navigation requires
  `color-highlight.resolveDesignTokensAcrossFiles`, accepts only relative JSON,
  JSONC, JSON-formatted `.tokens`, YAML, or YML dependencies, reads at most 64
  unique dependency files, resolves at most 32 reference steps, and limits each
  external dependency to 512 KiB.

See [CSS custom properties](css-variables.md), [SCSS variables](scss-variables.md), and [design tokens](design-tokens.md) for setup.

## Android resources

Android navigation derives its scope from the current XML file's enclosing
`res` directory. Complete `@color/name` attribute and text values follow
`<color>` and `<item type="color">` aliases in `res/values/*.xml` to the
terminal static hexadecimal declaration. It does not merge modules, Gradle
source sets, or package resources. Names with duplicate declarations,
`values-*` alternatives, or `color`/`color-*` state-list files are skipped,
including when they occur in the middle of an alias chain. Cycles, theme
attributes, data-binding expressions, comments, and tooling attributes do not
produce a target. Java/Kotlin `R.color` references and reference highlighting
are outside this navigation feature.

Each Android navigation request enumerates at most 64 resource directories and
64 XML files, checks at most 4,096 entries per directory, limits source files to
512 KiB, and follows at most 64 declarations. It uses open editor contents and
rebuilds the index on each request, so edits and resource-file changes take
effect immediately on the next navigation. Unsupported or incomplete indexes
return no result. See [the Android navigation design](../design/2026-10-05-android-resource-navigation.md)
for the parsing and resource-selection boundaries.

[Documentation index](../README.md)
