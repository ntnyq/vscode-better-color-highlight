# Native component colors

English · [简体中文](../zh/reference/native-colors.md)

Kotlin documents support Compose integer RGB(A) channels in 0–255 and
floating-point RGB(A) channels in 0–1, with positional or named arguments.
Float literals must use `f`/`F` consistently. `Color.hsl(...)` and
`Color.hsv(...)` take hue in degrees and normalized saturation/lightness/value.
Kotlin and Java also support Android `Color.rgb(...)`, `Color.argb(...)`, and
`Color.parseColor("#RRGGBB")` / `Color.parseColor("#AARRGGBB")`. Recognized
fully qualified framework names are accepted. Packed constructors retain
their original integer suffix when edited.

Swift documents support `Color(red:green:blue:opacity:)`,
`Color(white:opacity:)`, `Color(hue:saturation:brightness:opacity:)`, and their
static `UIColor` counterparts with required `alpha:`. Explicit SwiftUI
`.sRGB`, `.sRGBLinear`, and `.displayP3` RGB/grayscale spaces and UIKit
`displayP3Red:` are supported. Components are limited to 0–1; Swift hue is a
fraction of a turn. Omitted Compose alpha and SwiftUI opacity default to 1.

Picker and alpha edits retain argument labels, float suffixes, and comments
where possible. Android `rgb` becomes `argb` when adding alpha; grayscale
Swift initializers become RGB if the selected color is no longer gray.
Detection is textual and scoped to language IDs, not import/type resolution.

## Compose color spaces

Compose float `Color(...)`, `Color.hsl(...)`, and `Color.hsv(...)` also accept
literal `ColorSpaces.Srgb`, `ColorSpaces.LinearSrgb`, or `ColorSpaces.DisplayP3`
as `colorSpace = ...`, or as the fifth positional argument after alpha. The
full `androidx.compose.ui.graphics.colorspace.ColorSpaces` qualifier is accepted.
All numeric arguments must have `f`/`F` suffixes; components and alpha are
limited to `[0, 1]`, with HSL/HSV hue in `[0, 360]`. Integer overloads do not
accept a color space.

```kotlin
val linear = Color(.5f, .5f, .5f, colorSpace = ColorSpaces.LinearSrgb)
val wide = Color(.5f, .2f, .1f, colorSpace = ColorSpaces.DisplayP3)
val hue = Color.hsl(210f, .5f, .4f, colorSpace = ColorSpaces.DisplayP3)
```

These previews convert to sRGB and clip channels outside its gamut. Picker
edits convert the selected sRGB color back into the original space, including
HSL/HSV coordinates in that RGB space; alpha commands change only alpha,
retaining original component text even for colors outside the sRGB gamut.
When picker RGB channels equal the current sRGB preview, only alpha is edited;
an unchanged preview returns the exact original source, preserving wide-gamut
components and source precision. A distinct RGB selection replaces the color.
Space arguments, names, comments (including nested Kotlin block comments),
suffixes, and trailing commas are retained.
An omitted alpha is appended as a named argument when `colorSpace` is named.
Conversion uses floating-point math and up to six decimal places on picker
edits; it does not emulate Compose's packed FP16/alpha storage quantization.
Other built-in spaces (including extended sRGB, Lab/XYZ, and HDR), custom
spaces, and imported aliases are skipped. See [the scope and editing design](../design/2026-10-25-compose-color-spaces.md).

Dynamic arguments, custom Compose color spaces, import aliases, asset colors,
system colors are outside this editing subset. XML `@color/name` navigation is
described in [Color navigation](../guide/color-navigation.md).
Each native call is bounded to 4,096 characters. Android/Compose edits that would
produce a call beyond that limit are not offered or applied.

## Unity C# colors

C# documents support `new UnityEngine.Color(r, g, b[, a])` with normalized
0–1 channels and `new UnityEngine.Color32(r, g, b, a)` with integer 0–255
channels. `global::UnityEngine` qualification is also accepted. Omitted
`Color` alpha defaults to 1; `Color32` requires all four channels.

```csharp
var tint = new UnityEngine.Color(1f, .5f, 0, .75F);
var overlay = new UnityEngine.Color32(r: 255, g: 128, b: 0, a: 192);
```

`Color` accepts decimal integer literals or `f`/`F` float literals, including
scientific notation. Internal digit separators such as `0.5_0f` and `2_55`
are supported. Unsuffixed fractional literals are C# doubles and are skipped.
`Color32` accepts decimal integer literals only. Positional arguments,
colon labels `r`/`g`/`b`/`a`, and comments within arguments are supported.
Picker and alpha edits retain the constructor, qualifier, labels, comments,
and float suffix case; editing an integer `Color` channel into a fraction adds
the required float suffix. Adding transparency to a three-channel `Color`
adds its alpha argument.

Only complete, qualified constructor expressions of at most 4,096 characters
are recognized. Bare `Color` / `Color32`, even with `using UnityEngine`,
aliases, other namespaces, target-typed `new`, dynamic expressions, casts,
HDR/out-of-range components, and named or system colors are skipped. Detection
does not resolve C# types or infer Unity project color-space settings.

[Documentation index](../README.md)
