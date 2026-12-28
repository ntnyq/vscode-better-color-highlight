# Static CSS color expressions

English · [简体中文](../zh/reference/css-expressions.md)

Modern CSS color functions accept the Color 4 `none` component. A missing
component resolves to zero for a standalone preview and is carried through
supported `color-mix()` interpolation. Comma syntax remains available only for
the legacy `rgb()` / `rgba()` and `hsl()` / `hsla()` forms; `hwb()`, Lab, LCH,
OKLab, OKLCH, and `color()` use their standards-defined space and slash syntax.

The balanced expression parser resolves static `color-mix()` operands made
from supported functions, named colors, HEX colors, `transparent`, and nested
mixtures. It supports all predefined Color 4 interpolation spaces, the
`shorter`, `longer`, `increasing`, and `decreasing` hue methods, normalized
percentages, and premultiplied alpha. Intermediate wide-gamut channels retain
floating-point precision until the final editor preview is produced.

## Relative colors

Relative `rgb`, `hsl`, `hwb`, Lab/LCH, OKLab/OKLCH, and `color()` expressions
convert their origin into the target space before reading channel identifiers.
Omitted alpha inherits the origin's alpha. `alpha(from <color> / <alpha>)`
changes transparency while retaining the origin space. These forms support
`calc()`, `min()`, `max()`, `clamp()`, `round()`, `mod()`, `rem()`, `abs()`,
`sign()`, and the trigonometric/exponential functions described below with
channel identifiers, finite numeric/percentage/angle literals, parentheses,
and `+`, `-`, `*`, `/` with compatible units. The functions can nest, and arguments can contain
arithmetic directly: `min(c * .9, .2)` or `calc(max(r, 20) / 2)`.

## Comparison functions

`min()` and `max()` accept one or more comma-separated arguments; `clamp()`
accepts exactly three and favors the lower bound when bounds conflict. Either
bound can be `none` to leave that side unlimited. Comparison arguments must
have the same type; angle units are converted to degrees. Channel identifiers
are numbers, so use `min(alpha, .5)`, not `min(alpha, 50%)`. Binary `+` and `-`
require surrounding whitespace. Division by zero, non-finite literals or
intermediate results, mixed-unit sums/comparisons, and unsupported math functions
are skipped. This follows the supported finite subset of
[CSS comparison functions](https://www.w3.org/TR/css-values-4/#comp-func).

`round()` accepts `nearest` (default), `up`, `down`, and `to-zero` strategies;
ties round toward positive infinity. Its step may be omitted only for numbers,
where it defaults to 1. `mod()` and `rem()` require two arguments of the same
type: non-zero results follow the divisor's sign for `mod()` and the dividend's
sign for `rem()`. Zero steps and non-finite calculations are skipped. These
functions follow the finite subset of [CSS stepped-value functions](https://www.w3.org/TR/css-values-4/#round-func).

`round()` selects multiples using the evaluated values' canonical decimal
representations, so decimal grid points and ties are preserved without a lossy
floating-point quotient. Earlier arithmetic and angle conversion retain normal
floating-point precision. If an opposite-sign `mod()` result rounds to its
excluded divisor endpoint, the expression is skipped rather than previewed
outside the required interval.

`abs()` and `sign()` each accept one calculation, including nested arithmetic.
`abs()` preserves its argument's number, percentage, or angle type and changes
negative zero to positive zero. `sign()` returns the number -1, +1, or the
argument's signed zero; it always removes the input unit. Angles convert to
degrees before evaluation. For example, `abs(-25%)` is 25%, while `sign(-25%)`
is the number -1. To use a sign in a mix weight, multiply it by a percentage,
such as `calc(sign(1deg) * 25%)`. The color contexts supported here have fixed
positive percentage scales; layout-dependent percentages are outside this
evaluator. Operands and intermediates must remain finite even if `sign()`
could otherwise produce a finite result. See the
[sign-related math design](../design/2026-10-25-css-sign-math.md) and
[CSS sign-related functions](https://drafts.csswg.org/css-values-4/#sign-funcs).

## Trigonometric and exponential functions

`sin()`, `cos()`, and `tan()` take a number in radians or an angle and return a
number. `asin()`, `acos()`, and `atan()` take numbers and return angles.
`atan2(y, x)` accepts two arguments of the same type and returns an angle;
`hypot()` accepts one or more arguments of the same type and preserves that
type. For example, `hypot(30%, 40%)` is a 50% mix weight. Relative hue keywords
are numbers: combine `h` with an angle using `calc(h * 1deg + acos(-1))`.

`pow(base, exponent)`, `sqrt(value)`, `log(value[, base])`, and `exp(value)`
accept numbers and return numbers. The constants `pi` and `e` are available
inside calculations, such as `sin(pi / 2)` or `log(e)`, but cannot be bare color
components. Logarithm bases must be positive and different from 1. Invalid
domains, non-finite operands/results, and exactly represented tangent poles
are skipped. Exact quadrant zeros remain zero under nested `sign()` calls;
nearby inputs use floating-point precision without an epsilon cutoff. See the
[trigonometric and exponential math design](../design/2026-11-06-css-scientific-math.md).

## Absolute channels and mix weights

Absolute RGB, HSL, HWB, Lab/LCH, OKLab/OKLCH, and `color()` channels and alpha
also accept this math subset, including legal legacy RGB/HSL comma forms:

```css
rgb(min(255, 128) 0 0 / calc(1 / 2))
hsl(calc(60 + 60), min(100%, 80%), 50%)
oklch(clamp(.2, .65, .8) .2 30)
color-mix(in srgb, rgb(max(128, 64) 0 0), blue)
rgb(abs(-128) calc(sign(-10%) * -64) 0 / abs(-.5))
color-mix(in srgb, red abs(-25%), blue calc(sign(1deg) * 75%))
rgb(calc(sin(pi / 2) * 128) pow(2, 6) sqrt(256) / exp(log(.5)))
hsl(atan2(1, -1) 100% 50%)
color-mix(in srgb, red hypot(30%, 40%), blue)
```

Separators inside nested math stay within their channel. Each result must match
the channel's numeric, percentage, or angle type; percentage scales and missing
components follow the color function. Legacy RGB channels must all resolve to
numbers or all to percentages, and legacy HSL saturation/lightness require
percentages. `none` color components are available only in modern syntax;
`none` clamp bounds remain available in either syntax. Channel identifiers such
as `r`, `l`, and `alpha` require a relative origin. Picker and alpha edits replace
the complete resolved expression with a static color.

`color-mix()` weights accept the same math subset and must resolve to
percentages, for example `color-mix(in srgb, red calc(25% + 25%), blue)`.
Weights may precede or follow their color. Finite calculated weights clamp to
0–100% after the complete calculation; literal weights outside that range are
invalid. Omitted weights, normalization, and alpha scaling retain their usual
behavior. See [the stepped math design](../design/2026-10-25-css-stepped-math.md).

Absolute RGB and Lab-family channels apply their specified bounds before
mixing or deriving relative colors; `color()` retains out-of-gamut values.
See [the absolute math design](../design/2026-10-05-css-absolute-math.md) for
channel scales and evaluation boundaries.

## Variables and runtime values

In CSS, SCSS, and Less, deterministic custom properties can supply origins,
channels, and arithmetic operands. Existing selector/at-rule ambiguity rules,
cross-file opt-in settings, and workspace trust gates apply. Variable expansion
retains source precision, with limits of 16 dependency levels, 1,024 expansion
steps, and 65,536 expanded characters. Color expressions retain their 32-level
nesting limit; each math component additionally allows at most 32 nested
levels, 256 tokens, and 4,096 characters. Complete resolved expressions take
priority over inner matches.

Runtime-dependent values such as `currentColor`, ambiguous or cyclic variables,
custom color profiles, and environment-dependent color functions remain
unresolved. Their statically detectable nested colors may still be highlighted
independently. This is a bounded subset of
[CSS Color 5](https://www.w3.org/TR/css-color-5/#relative-colors), including the
draft `alpha()` syntax; it does not imply browser support for every form.

[Documentation index](../README.md)
