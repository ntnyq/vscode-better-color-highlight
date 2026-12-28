# CSS custom properties

English · [简体中文](../zh/guide/css-variables.md)

Use `var(--brand)` to reference a color declared in the current file.
[Go to Definition](color-navigation.md) follows the declaration in context.

```css
:root {
  --brand: #1d4ed8;
}

.button {
  background: var(--brand);
}
```

## External sources

To share the declaration, move the `:root` rule to `theme.css` beside the
stylesheet and add these settings in a trusted workspace.

```json
{
  "color-highlight.resolveCssVariablesAcrossFiles": true,
  "color-highlight.cssVariablePaths": ["./theme.css"],
  "color-highlight.cssVariableTrustedSelectors": [":root"]
}
```

Cross-file CSS custom property resolution is conservative. It only runs when
`color-highlight.resolveCssVariablesAcrossFiles` is enabled, reads sources from
`color-highlight.cssVariablePaths`, and trusts declarations only from selectors
listed in `color-highlight.cssVariableTrustedSelectors`. Ambiguous runtime
cascade cases are skipped instead of guessed.

[Documentation index](../README.md)
