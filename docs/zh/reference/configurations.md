# 配置项和默认值

[English](../../reference/configurations.md) · 简体中文

在用户或工作区的 `settings.json` 中使用以下配置项。示例见[快速上手](../guide/getting-started.md)。

<!-- configs-list -->

## `color-highlight.enable`

启用颜色高亮。

类型为 `boolean`，默认值为 `true`。

## `color-highlight.languages`

启用高亮的语言 ID。用 `*` 匹配所有语言，用前缀 `!` 排除指定语言。

类型为 `array`，默认值为 `["*"]`。

## `color-highlight.matchWords`

在非样式语言中高亮 `red`、`blue` 等 CSS 命名颜色。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.namedColorMatchMode`

`context` 按样式语言的声明上下文匹配，`always` 匹配独立颜色值和非样式语言中的单词，`never` 关闭命名颜色匹配。

类型为 `string`，默认值为 `"context"`。

## `color-highlight.enableHover`

悬停时显示颜色详情和复制操作。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.enableColorPicker`

为检测到的颜色启用 VS Code 原生颜色选取器和格式替换。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.enableContrastDiagnostics`

在打开的文档中报告可明确配对的前景色与背景色之间的低对比度问题。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.enableColorNavigation`

为颜色变量和设计令牌别名启用转到定义和速览定义。

类型为 `boolean`，默认值为 `true`。

## `color-highlight.tailwindColorMode`

`auto` 自动检测以 CSS 为主的 v4 主题语法，`v3` 或 `v4` 固定使用对应版本的调色板。

类型为 `string`，默认值为 `"auto"`。

## `color-highlight.tailwindStylesheetPaths`

受信任工作区中的 Tailwind 主题来源，支持文件、目录或 glob 模式。

类型为 `array`，默认值为 `[]`。

## `color-highlight.resolveScssVariablesAcrossFiles`

沿本地 `@use`、`@forward` 和 `@import` 依赖解析 SCSS 变量。关闭时可减少文件读取。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.scssLoadPaths`

解析非相对路径的 SCSS 模块时额外搜索的 Sass 加载路径。

类型为 `array`，默认值为 `[]`。

## `color-highlight.resolveCssVariablesAcrossFiles`

从配置的外部来源解析 CSS 自定义属性，跳过层叠结果不明确的声明。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.cssVariablePaths`

跨文件解析 CSS 自定义属性时读取的文件、目录或 glob 模式。

类型为 `array`，默认值为 `[]`。

## `color-highlight.cssVariableTrustedSelectors`

跨文件解析 CSS 颜色变量时采纳哪些选择器下的自定义属性声明。

类型为 `array`，默认值为 `[":root","html","body",":host"]`。

## `color-highlight.maxFileSize`

扫描文档的最大字符数。设为 `0` 可取消此限制。

类型为 `number`，默认值为 `1000000`。

## `color-highlight.workspacePaletteInclude`

工作区调色板扫描要包含的文件，使用 glob 模式。

类型为 `string`，默认值为 `"**/*"`。

## `color-highlight.workspacePaletteExclude`

工作区调色板扫描要排除的文件，使用 glob 模式。

类型为 `string`，默认值为 `"{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}"`。

## `color-highlight.designTokenJsonMode`

在 JSON、JSONC 和 `.tokens` 中，`token-values` 匹配 `value` 和 `$value` 字段，`strings` 匹配任意颜色字符串，`all` 同时启用两种方式。`off` 关闭这些格式及 YAML 的令牌匹配。

类型为 `string`，默认值为 `"token-values"`。

## `color-highlight.resolveDesignTokensAcrossFiles`

在受信任的工作区中解析 JSON、JSONC、JSON 格式的 `.tokens` 和 YAML 中相对路径的跨文件 `$ref` 引用。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.useARGB`

将八位十六进制颜色从默认的 RGBA 顺序改为 ARGB 顺序。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.matchAnsiEscapeCodes`

高亮 ANSI SGR 前景色和背景色转义序列。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.ansiPalette`

用 `#RRGGBB` 覆盖 ANSI 基础调色板中索引 0–15 的颜色。未指定的颜色沿用内置的 xterm 兼容调色板。

类型为 `object`，默认值为 `{}`。

## `color-highlight.matchRgbWithNoFunction`

高亮省略 `rgb()` 的 RGB 通道值。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.rgbWithNoFunctionLanguages`

匹配裸 RGB 值的语言 ID，支持 `*` 和 `!` 语法。

类型为 `array`，默认值为 `["*"]`。

## `color-highlight.matchHslWithNoFunction`

高亮省略 `hsl()` 的 HSL 通道值。

类型为 `boolean`，默认值为 `false`。

## `color-highlight.hslWithNoFunctionLanguages`

匹配裸 HSL 值的语言 ID，支持 `*` 和 `!` 语法。

类型为 `array`，默认值为 `["*"]`。

## `color-highlight.markerType`

颜色高亮的标记样式。

类型为 `string`，默认值为 `"background"`。

## `color-highlight.markRuler`

在编辑器概览标尺上显示颜色指示。

类型为 `boolean`，默认值为 `true`。

## `color-highlight.debug`

记录颜色检测和标记渲染的调试日志。

类型为 `boolean`，默认值为 `false`。

<!-- configs-list -->

[文档目录](../README.md)
