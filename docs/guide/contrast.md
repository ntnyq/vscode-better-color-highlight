# Color contrast

English · [简体中文](../zh/guide/contrast.md)

Run `color-highlight.checkColorContrast` to select a background and foreground
from one bounded palette scan. It reports WCAG 2.2 contrast using 4.5:1 for AA
normal text, 3:1 for AA large text, 7:1 for AAA normal text, and 4.5:1 for AAA
large text. Displayed ratios are rounded to two decimals, while pass/fail uses
the unrounded value. A translucent foreground is composited over the selected
opaque background in sRGB. A translucent background is indeterminate because
its canvas color is unknown.

See [workspace palette](workspace-palette.md) for scan settings and limits.

## Contrast diagnostics

`color-highlight.enableContrastDiagnostics` reports deterministic low-contrast
pairs in open documents; the default is `false`. Diagnostics are warnings only
below the WCAG AA normal-text threshold of 4.5:1. They support the final `color`
and `background-color` declarations in one CSS rule, the final pair in one
inline `style` attribute, and resolved `text-*`/`bg-*` utilities with the same
complete Tailwind variant chain in one static `class` or `className` attribute.
The foreground range is the diagnostic location and the background range is
related information.

Tailwind important modifiers take precedence. Conflicting utilities with equal
priority are skipped because their order in the class attribute does not
determine the CSS cascade. Classes with filters, opacity, or blending utilities
are also skipped, including when those effects have variants.

Extension-owned diagnostics offer these Quick Fixes: `Check these colors`,
`Go to foreground color`, `Go to background color`, and
`Disable contrast diagnostics`. Actions revalidate the document and exact
source ranges before they run, so stale actions only show a warning.

Diagnostics intentionally do not infer cascade or inheritance across selectors,
dynamic class expressions, rendered font size, runtime state, gradients,
images, blend modes, filters, ancestor opacity, ambiguous expressions, or an
unknown canvas. Translucent foreground colors are supported; pairs with a
translucent background are skipped. The extension uses WCAG 2.2 relative
luminance and does not calculate APCA.

See [workspace trust and compatibility](../reference/compatibility.md).

[Documentation index](../README.md)
