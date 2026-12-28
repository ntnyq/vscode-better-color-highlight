# 颜色对比度

[English](../../guide/contrast.md) · 简体中文

运行 **Color Highlight: Check Color Contrast**（`color-highlight.checkColorContrast`），从同一次[工作区调色板扫描](workspace-palette.md)中依次选择背景色和前景色。

| WCAG 2.2 等级 | 普通文本 | 大号文本 |
| ------------- | -------- | -------- |
| AA            | 4.5:1    | 3:1      |
| AAA           | 7:1      | 4.5:1    |

显示值保留两位小数，判定使用未舍入的比值。半透明前景会在 sRGB 空间与不透明背景合成。背景半透明时，底层画布颜色未知，无法确定对比度。

## 对比度诊断

`color-highlight.enableContrastDiagnostics` 默认为 `false`。开启后，仅在已打开文档中对能够确定的前景和背景组合进行检查。低于 AA 普通文本阈值 4.5:1 时，前景位置显示警告，背景位置列入相关信息。

- 同一个 CSS 规则或内联 `style` 属性中，取最后的 `color` 和 `background-color` 声明。
- 同一个静态 `class` 或 `className` 属性中，匹配完整变体链相同的 `text-*` 与 `bg-*` 工具类。带重要性修饰符的类优先。同优先级冲突时，类名顺序无法决定层叠结果，因此跳过。含滤镜、整体不透明度或混合工具类及其变体时也会跳过。

快速修复包括 `Check these colors`、`Go to foreground color`、`Go to background color` 和 `Disable contrast diagnostics`。执行前会重新核对文档和源码范围，失效时只显示警告。

诊断不推断跨选择器的层叠或继承、动态类名、渲染字号、运行时状态、渐变、图像、混合模式、滤镜、祖先元素不透明度、歧义表达式或未知画布。允许半透明前景，跳过半透明背景。计算采用 WCAG 2.2 相对亮度，未采用 APCA。

参阅[兼容性与工作区信任](../reference/compatibility.md)。

[文档目录](../README.md)
