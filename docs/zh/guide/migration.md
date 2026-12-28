# 从 Color Highlight 迁移

[English](../../guide/migration.md) · 简体中文

Better Color Highlight 沿用 `color-highlight.*` 命名空间。安装 `ntnyq.vscode-better-color-highlight`，禁用或卸载 `naumovs.color-highlight`，避免出现重复标记。

## 配置和命令对照

以下设置名称均省略 `color-highlight.` 前缀。完整类型和默认值见[配置项](../reference/configurations.md)。

| 原设置                                                 | 迁移方式                                                                                                                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `enable`、`markRuler`                                  | 保留原值。                                                                                                                 |
| `languages`                                            | 保留原值。支持 `*` 和 `!languageId` 排除规则。                                                                             |
| `matchWords`                                           | 非样式语言沿用原值。样式语言请同时检查 `namedColorMatchMode`。                                                             |
| `useARGB`                                              | 保留原值。控制八位十六进制颜色按 ARGB 还是 RGBA 解析。                                                                     |
| `matchRgbWithNoFunction`、`rgbWithNoFunctionLanguages` | 保留原值。                                                                                                                 |
| `matchHslWithNoFunction`、`hslWithNoFunctionLanguages` | 保留原值。                                                                                                                 |
| `markerType`                                           | 保留原值。支持 `background`、`outline`、`foreground`、`underline`、`dot-before` 和 `dot-after`。                           |
| `sass.includePaths`                                    | 改为 `scssLoadPaths`，并启用 `resolveScssVariablesAcrossFiles`。加载路径用于非相对路径的 `@use`、`@forward` 和 `@import`。 |

将旧命令 `extension.colorHighlight` 改为 `color-highlight.enable` 或 `color-highlight.disable`。如需排查检测和渲染问题，可开启 `color-highlight.debug`。

## 配置示例

默认的 `context` 模式会避开选择器、变量名及 `@layer red` 等上下文。悬停、原生颜色选取器和以下跨文件解析开关默认关闭。

```jsonc
{
  "color-highlight.languages": ["*", "!markdown"],
  "color-highlight.markerType": "background",
  "color-highlight.matchWords": false,
  "color-highlight.namedColorMatchMode": "context",
  "color-highlight.enableHover": false,
  "color-highlight.enableColorPicker": false,
  "color-highlight.resolveScssVariablesAcrossFiles": false,
  "color-highlight.scssLoadPaths": [],
  "color-highlight.resolveCssVariablesAcrossFiles": false,
  "color-highlight.resolveDesignTokensAcrossFiles": false,
  "color-highlight.cssVariablePaths": [],
  "color-highlight.cssVariableTrustedSelectors": [
    ":root",
    "html",
    "body",
    ":host",
  ],
  "color-highlight.maxFileSize": 1000000,
}
```

如需扩大非样式语言中的命名颜色匹配范围，可使用以下设置。选择 `never` 可关闭命名颜色匹配。

```jsonc
{
  "color-highlight.matchWords": true,
  "color-highlight.namedColorMatchMode": "always",
}
```

## 功能差异

- 支持更多 CSS Color 4 语法，包括空格分隔、斜杠 Alpha、`hwb()`、`lab()`、`lch()`、`oklab()`、`oklch()` 和 `color()`，并改进了 RGB、HSL 和简写表达式的透明度解析。
- 保留 `#RGB` 和 `#RGBA`，忽略易误判的 `0xabc` 和 `0xabcd`。增加 Flutter、Dart 和 Hyprland 等[颜色格式](../reference/color-formats.md)。
- 透明颜色仍有可见的标记。可开启[悬停预览](color-hover.md)查看 HEX、RGB、HSL、OKLCH 和不透明度，或使用原生选取器。
- 支持标记和类名字符串中的 [Tailwind 主题颜色](tailwind.md)、[SCSS 跨文件变量](scss-variables.md)、DTCG 结构化颜色和[设计令牌别名](design-tokens.md)。SCSS 加载路径可用绝对路径或相对于当前文件的路径。
- 默认通过 `maxFileSize` 跳过大文件。运行时使用 VS Code 文件系统 API 读取依赖。项目采用 TypeScript、ESM、reactive-vscode、tsdown、Vitest、oxlint 和 oxfmt，测试覆盖解析器回归和示例快照。

[文档目录](../README.md)
