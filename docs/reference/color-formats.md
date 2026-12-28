# Supported color formats

English · [简体中文](../zh/reference/color-formats.md)

<!-- cSpell: disable-next-line -->

- [x] Hex: `#RGB` `#RRGGBB` `#RGBA` `#RRGGBBAA` `0xRRGGBB` `0xRRGGBBAA`
- [x] `rgb()` / `rgba()` (modern whitespace/slash and legacy comma syntax)
- [x] `hsl()` / `hsla()` (modern whitespace/slash and legacy comma syntax)
- [x] `hwb()` (modern whitespace/slash syntax)
- [x] `lab()` / `lch()` (modern whitespace/slash syntax)
- [x] `oklab()` / `oklch()` (modern whitespace/slash syntax)
- [x] `color()`: `srgb` `srgb-linear` `display-p3` `display-p3-linear` `a98-rgb` `prophoto-rgb` `rec2020` `xyz`
- [x] Static `color-mix()`: predefined interpolation spaces, percentages, premultiplied alpha, hue methods, and nested colors
- [x] Static relative CSS colors: `rgb(from red r g b / .5)`, `oklch(from var(--brand) l calc(c * .9) h)`, and `alpha(from red / .5)`
- [x] Static CSS math in absolute/relative color channels, alpha, and mix weights: arithmetic, comparison, stepped, sign, trigonometric and exponential functions, plus `pi` / `e`
- [x] Named color (`red` `rebeccapurple`)
- [x] CSS / SCSS / Less / Stylus variables
- [x] Extra expressions: bare RGB / HSL triplets, `--color-rgb: 255 0 0` shorthands
- [x] Tailwind theme color utilities: `bg-red-500` `text-sky-300` `hover:border-white/75`
- [x] Android / Jetpack Compose: resource `#ARGB` / `#AARRGGBB`, `Color(0xAARRGGBB)`
- [x] Kotlin/Java static components: Compose `Color(...)`, `Color.hsl(...)`, `Color.hsv(...)`; Android `Color.rgb(...)`, `Color.argb(...)`, and HEX `Color.parseColor(...)`
- [x] SwiftUI/UIKit: static RGB, grayscale, HSB, and explicit sRGB/linear sRGB/Display P3 constructors
- [x] Unity C#: static `new UnityEngine.Color(r, g, b[, a])` and `new UnityEngine.Color32(r, g, b, a)` constructors
- [x] Flutter/Dart: `Color(0xffRRGGBB)`, `Color.fromARGB(a, r, g, b)`, `Color.fromRGBO(r, g, b, o)`, `Color.from(...)`, `Colors.deepPurple`
- [x] Hyprland: `rgba(rrggbb)`, `rgba(rrggbbaa)`
- [x] ANSI SGR escape colors: basic, bright, indexed, and truecolor forms
- [x] JSON / JSONC / `.tokens` Design Tokens: legacy color strings and DTCG structured colors
- [x] YAML Design Tokens: DTCG structured colors

Bare RGB and HSL triplets support previews and copying. They keep their original
channel-list syntax for use in expressions such as `rgb(var(--color-rgb))`.

## Language-aware packed colors

Hex alpha order is inferred only from unambiguous source context. CSS and
generic hex values keep alpha last, while Android resource XML, Jetpack
Compose, and Dart packed colors use alpha first. Android XML detection is limited
to XML files under Android `res/color`, `res/drawable`, `res/mipmap`, and
`res/values` directories; Compose packed detection is limited to complete Kotlin
`Color(0xAARRGGBB)` expressions.

The color picker and alpha commands preserve the original language syntax.
Complete constructor expressions own their editor range, so their nested hex
literals are not highlighted or edited a second time. The global `useARGB`
setting remains available as a compatibility override for generic hex input.

See [native colors](native-colors.md), [CSS expressions](css-expressions.md), and [ANSI escape colors](ansi-colors.md) for syntax and editing limits.

[Documentation index](../README.md)
