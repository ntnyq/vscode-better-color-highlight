# 原生平台颜色

[English](../../reference/native-colors.md) · 简体中文

Kotlin 中的 Compose 支持 0–255 的整数 RGB(A) 通道和 0–1 的浮点 RGB(A) 通道，可用位置参数或命名参数。浮点字面量需统一使用 `f` 或 `F` 后缀。`Color.hsl(...)` 和 `Color.hsv(...)` 的色相以度为单位，饱和度、亮度和明度使用归一化数值。

Kotlin 和 Java 还支持 Android 的 `Color.rgb(...)`、`Color.argb(...)`、`Color.parseColor("#RRGGBB")` 和 `Color.parseColor("#AARRGGBB")`，可以使用已识别的框架全限定名。编辑整数颜色构造器时会保留原整数后缀。

Swift 支持 `Color(red:green:blue:opacity:)`、`Color(white:opacity:)`、`Color(hue:saturation:brightness:opacity:)` 和对应的静态 `UIColor` 写法，后者必须有 `alpha:`。支持 SwiftUI 显式指定的 `.sRGB`、`.sRGBLinear`、`.displayP3` RGB 或灰度空间，以及 UIKit 的 `displayP3Red:`。分量范围为 0–1，色相以一圈为单位。Compose 的 Alpha 和 SwiftUI 的 opacity 省略时均为 1。

颜色选取器和 Alpha 编辑尽量保留参数标签、浮点后缀和注释。为 Android `rgb` 添加透明度时会改写为 `argb`。Swift 灰度颜色改为非灰色后会转换为 RGB 构造器。检测依据语言 ID 和源码文本，不解析导入或类型。

## Compose 色彩空间

浮点形式的 `Color(...)`、`Color.hsl(...)` 和 `Color.hsv(...)` 支持 `ColorSpaces.Srgb`、`ColorSpaces.LinearSrgb` 和 `ColorSpaces.DisplayP3`。可通过 `colorSpace = ...` 指定，或作为 Alpha 后的第五个位置参数。支持全限定名 `androidx.compose.ui.graphics.colorspace.ColorSpaces`。所有数字必须带 `f` 或 `F` 后缀。除 HSL/HSV 色相为 0–360 度外，分量和 Alpha 均在 0–1 范围内。整数重载不接受色彩空间。

```kotlin
val linear = Color(.5f, .5f, .5f, colorSpace = ColorSpaces.LinearSrgb)
val wide = Color(.5f, .2f, .1f, colorSpace = ColorSpaces.DisplayP3)
val hue = Color.hsl(210f, .5f, .4f, colorSpace = ColorSpaces.DisplayP3)
```

预览会转换到 sRGB 并裁剪超出色域的通道。选取器将所选 sRGB 颜色转换回原空间，包括该 RGB 空间中的 HSL/HSV 坐标。Alpha 命令仅修改不透明度，保留原始分量文本，包括超出 sRGB 色域的值。

如果所选 RGB 与当前预览相同，只编辑 Alpha。预览完全不变时保留原文，避免损失广色域分量和源码精度。选择其他 RGB 值时才替换颜色。编辑保留空间参数、名称、注释（含 Kotlin 嵌套块注释）、后缀和尾逗号。`colorSpace` 使用命名参数且省略 Alpha 时，新增的 Alpha 也使用命名参数。

选取器转换使用浮点运算，最多保留 6 位小数，不模拟 Compose 的 FP16 和 Alpha 存储量化。跳过其他内置空间（包括扩展 sRGB、Lab/XYZ 和 HDR）、自定义空间和导入别名。参阅 [Compose 色彩空间设计记录](../../design/2026-10-25-compose-color-spaces.md)。

动态参数、资源颜色和系统颜色不支持此类编辑。XML 中的 `@color/name` 见[颜色导航](../guide/color-navigation.md)。每个原生调用最多 4,096 个字符。若编辑后的 Android 或 Compose 调用超限，扩展不会提供或执行该操作。

## Unity C# 颜色

C# 支持归一化通道为 0–1 的 `new UnityEngine.Color(r, g, b[, a])` 和整数通道为 0–255 的 `new UnityEngine.Color32(r, g, b, a)`，也支持 `global::UnityEngine` 限定名。`Color` 的 Alpha 默认为 1，`Color32` 要求四个通道齐全。

```csharp
var tint = new UnityEngine.Color(1f, .5f, 0, .75F);
var overlay = new UnityEngine.Color32(r: 255, g: 128, b: 0, a: 192);
```

`Color` 接受十进制整数或带 `f`、`F` 的浮点字面量，支持科学计数法和 `0.5_0f`、`2_55` 等数字分隔写法。无后缀的小数属于 C# 双精度值，会被跳过。`Color32` 仅接受十进制整数。可以使用位置参数、带冒号的 `r`、`g`、`b`、`a` 标签及参数内注释。

编辑保留构造器、限定名、标签、注释和浮点后缀大小写。`Color` 整数通道改为小数时会补上浮点后缀。三通道 `Color` 增加透明度时会补上 Alpha 参数。

仅识别不超过 4,096 个字符的完整限定构造表达式。即使存在 `using UnityEngine`，也跳过未限定的 `Color`、`Color32`、别名、其他命名空间、由目标类型推断的 `new`、动态表达式、强制转换、HDR 或越界分量、命名颜色和系统颜色。扩展不解析 C# 类型或推断 Unity 项目色彩空间设置。

[文档目录](../README.md)
