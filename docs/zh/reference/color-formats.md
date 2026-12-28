# 支持的颜色格式

[English](../../reference/color-formats.md) · 简体中文

## CSS 和样式表

- 十六进制支持 `#RGB`、`#RRGGBB`、`#RGBA`、`#RRGGBBAA`、`0xRRGGBB` 和 `0xRRGGBBAA`。命名颜色包括 `red`、`rebeccapurple` 等。
- `rgb()`、`rgba()`、`hsl()` 和 `hsla()` 支持现代空格与斜杠语法，也兼容旧式逗号语法。
- `hwb()`、`lab()`、`lch()`、`oklab()` 和 `oklch()` 使用空格与斜杠语法。
- `color()` 支持 `srgb`、`srgb-linear`、`display-p3`、`display-p3-linear`、`a98-rgb`、`prophoto-rgb`、`rec2020` 和 `xyz`。
- [静态 CSS 表达式](css-expressions.md)支持 `color-mix()` 的插值空间、权重、预乘 Alpha、色相路径和嵌套颜色。相对颜色包括 `rgb(from red r g b / .5)`、`oklch(from var(--brand) l calc(c * .9) h)` 和 `alpha(from red / .5)`。通道、Alpha 和混合权重可以使用数学函数、`pi` 和 `e`。
- 支持 CSS、SCSS、Less 和 Stylus 变量，以及裸 RGB、HSL 三元组和 `--color-rgb: 255 0 0` 等简写。裸三元组支持预览和复制，保留通道列表语法，以便用于 `rgb(var(--color-rgb))`。
- [Tailwind 工具类](../guide/tailwind.md)包括 `bg-red-500`、`text-sky-300` 和 `hover:border-white/75`。

## 平台和数据格式

- [原生平台颜色](native-colors.md)包括 Android 资源、Compose 的 `Color(0xAARRGGBB)`、`Color(...)`、`Color.hsl(...)`、`Color.hsv(...)`，以及 Android 的 `Color.rgb(...)`、`Color.argb(...)` 和十六进制 `Color.parseColor(...)`。
- SwiftUI 和 UIKit 支持静态 RGB、灰度、HSB 及显式 sRGB、线性 sRGB 和 Display P3 构造器。Unity C# 支持 `new UnityEngine.Color(r, g, b[, a])` 和 `new UnityEngine.Color32(r, g, b, a)`。
- Flutter/Dart 支持 `Color(0xffRRGGBB)`、`Color.fromARGB(a, r, g, b)`、`Color.fromRGBO(r, g, b, o)`、`Color.from(...)` 和 `Colors.deepPurple` 等常量。
- Hyprland 支持 `rgba(rrggbb)` 和 `rgba(rrggbbaa)`。[ANSI SGR](ansi-colors.md) 支持基础色、亮色、索引色和真彩色。
- [设计令牌](../guide/design-tokens.md)支持 JSON、JSONC、`.tokens` 中的传统颜色字符串和 DTCG 结构化颜色，以及 YAML 中的 DTCG 结构化颜色。

## 通道顺序与编辑

仅在源码上下文明确时推断 Alpha 的位置。CSS 和通用十六进制颜色默认将 Alpha 放在末尾。Android 资源 XML 使用 `#ARGB` 或 `#AARRGGBB`，Jetpack Compose 和 Dart 的整数颜色也将 Alpha 放在开头。Android XML 识别范围限于 `res/color`、`res/drawable`、`res/mipmap` 和 `res/values`。Compose 整数颜色需要完整的 Kotlin `Color(0xAARRGGBB)` 表达式。

选取器和 Alpha 命令保留原语言语法。完整构造器占用整个编辑范围，内部十六进制值不会重复高亮或编辑。通用十六进制值仍可通过 `color-highlight.useARGB` 覆盖默认顺序。

[文档目录](../README.md)
