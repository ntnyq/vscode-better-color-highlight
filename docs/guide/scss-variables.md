# SCSS variables

English · [简体中文](../zh/guide/scss-variables.md)

SCSS color variables follow lexical scope and declaration order. Aliases retain
their value at assignment; `!default` only assigns unset or `null` variables,
and `!global` targets the root scope. Highlighting and navigation use the same
bindings. Mixin/function execution and dynamic control flow are not evaluated;
bindings affected by uncertain control-flow assignments are skipped.

## Local modules

Create `_palette.scss` with `$brand: #1d4ed8;`. In a sibling stylesheet,
load the module and use its color.

```scss
@use './palette';

.button {
  background: palette.$brand;
}
```

Enable cross-file resolution in a trusted workspace.

```json
{
  "color-highlight.resolveScssVariablesAcrossFiles": true
}
```

The extension follows local `@use`, `@forward`, and `@import` dependencies,
including directory indexes. For non-relative modules it also checks the
nearest `node_modules` and `color-highlight.scssLoadPaths`. Load paths can be
absolute or relative to the current SCSS file. See [navigation limits](color-navigation.md).

[Documentation index](../README.md)
