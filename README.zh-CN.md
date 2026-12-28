# 🎨 vscode-better-color-highlight

[English](README.md) · 简体中文

[![GitHub release](https://img.shields.io/github/v/release/ntnyq/vscode-better-color-highlight?include_prereleases)](https://github.com/ntnyq/vscode-better-color-highlight/releases/latest)
[![Visual Studio Marketplace](https://img.shields.io/badge/Visual%20Studio%20Marketplace-install-blue)](https://marketplace.visualstudio.com/items?itemName=ntnyq.vscode-better-color-highlight)
[![GitHub Workflow Status](https://img.shields.io/github/actions/workflow/status/ntnyq/vscode-better-color-highlight/ci.yml?branch=main)](https://github.com/ntnyq/vscode-better-color-highlight/actions/workflows/ci.yml)
[![GitHub top language](https://img.shields.io/github/languages/top/ntnyq/vscode-better-color-highlight)](https://github.com/ntnyq/vscode-better-color-highlight)
[![GitHub](https://img.shields.io/github/license/ntnyq/vscode-better-color-highlight)](https://github.com/ntnyq/vscode-better-color-highlight/blob/main/LICENSE)

在代码、注释和字符串中高亮并预览颜色。支持 VS Code 1.116.0 及以上版本。

从 [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=ntnyq.vscode-better-color-highlight) 安装 Better Color Highlight，也可以按 `Ctrl+P`（macOS 上按 `⌘P`），输入以下命令并回车。

```text
ext install ntnyq.vscode-better-color-highlight
```

[快速上手](docs/zh/guide/getting-started.md) · [文档目录](docs/zh/README.md) · [配置项](docs/zh/reference/configurations.md) · [命令](docs/zh/reference/commands.md)

## 效果预览

编辑器可以高亮 CSS 变量、颜色函数和 Tailwind 工具类中的颜色。

![CSS 和 Tailwind 颜色高亮](docs/screenshots/highlight.png)

<details>
<summary>悬停预览与编辑</summary>

启用 `color-highlight.enableHover` 后，悬停即可预览颜色、复制或替换颜色值、调整不透明度和查看变量引用链。

![悬停查看半透明颜色、格式表、操作按钮和 CSS 变量引用链](docs/screenshots/hover.png)

</details>

<details>
<summary>工作区调色板与对比度检查</summary>

运行 **Color Highlight: Show Workspace Palette**，按出现频率查看颜色。选择某个颜色可查看使用位置，选择 **Check contrast** 可比较两种颜色的对比度。棋盘格背景表示颜色带有透明度。

![工作区调色板中的色块、出现次数和对比度检查入口](docs/screenshots/palette.png)

</details>

## 主要功能

- 自定义[高亮样式](docs/zh/guide/highlighting.md)，可选背景、边框、下划线、前景色或圆点。虚线和点线分别表示半透明和完全透明。
- [悬停查看颜色](docs/zh/guide/color-hover.md)，复制 HEX、RGB、HSL 或 OKLCH 值，转换可编辑的颜色格式，调整不透明度，或启用 VS Code 原生颜色选取器。
- 使用[转到定义](docs/zh/guide/color-navigation.md)追踪变量、设计令牌别名和 Android 颜色资源。
- 在[工作区调色板](docs/zh/guide/workspace-palette.md)中查找重复使用的颜色并跳转到源码。
- [检查 WCAG 对比度](docs/zh/guide/contrast.md)，或为 CSS、内联样式和 Tailwind 类启用低对比度警告。

## 常用配置

安装后默认启用颜色高亮。在 `settings.json` 中加入以下设置，即可使用边框、开启悬停预览并排除 Markdown 文件。

```json
{
  "color-highlight.markerType": "outline",
  "color-highlight.enableHover": true,
  "color-highlight.languages": ["*", "!markdown"]
}
```

如需精简悬停内容，参阅[隐藏 MDN 链接和属性文档](docs/zh/guide/color-hover.md#隐藏-mdn-链接和属性文档)。

## 支持的颜色

| 来源                                                    | 示例                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 十六进制和命名颜色                                      | `#fa0`、`#ff880080`、`rebeccapurple`                                                                    |
| CSS 函数                                                | `rgb(255 0 0 / 50%)`、`hsl()`、`hwb()`、`lab()`、`lch()`、`oklab()`、`oklch()`、`color()`               |
| [静态 CSS 表达式](docs/zh/reference/css-expressions.md) | `color-mix(in srgb, red, blue)`、`rgb(from red r g b / .5)`                                             |
| 样式表变量                                              | [CSS 自定义属性](docs/zh/guide/css-variables.md)、[SCSS](docs/zh/guide/scss-variables.md)、Less、Stylus |
| [Tailwind CSS](docs/zh/guide/tailwind.md)               | `bg-red-500`、`hover:border-white/75`、v4 `@theme`                                                      |
| [设计令牌](docs/zh/guide/design-tokens.md)              | JSON、JSONC、`.tokens`、YAML、DTCG 别名                                                                 |
| [原生平台颜色](docs/zh/reference/native-colors.md)      | Android、Compose、SwiftUI、UIKit、Unity                                                                 |
| 其他格式                                                | Flutter、Hyprland、[ANSI SGR 转义序列](docs/zh/reference/ansi-colors.md)                                |

完整列表和不同语言的 Alpha 通道顺序见[颜色格式](docs/zh/reference/color-formats.md)。

## 从 Color Highlight 迁移

Better Color Highlight 沿用 `color-highlight.*` 配置命名空间，并支持现代 CSS 表达式、Tailwind 主题、设计令牌和工作区工具。请禁用原扩展以免重复高亮。[迁移指南](docs/zh/guide/migration.md)列出了配置项和命令的对应关系。

## VS Code 网页版

支持 [vscode.dev](https://vscode.dev) 和 [github.dev](https://github.dev)。扩展通过 VS Code 文件系统 API 读取文件。在网页和虚拟工作区中，只要 VS Code 能读取依赖文件，就可以解析 SCSS 依赖。详见[兼容性与工作区信任](docs/zh/reference/compatibility.md)。

## 致谢

本扩展基于 [naumovs/vscode-ext-color-highlight](https://github.com/naumovs/vscode-ext-color-highlight) 开发，感谢原项目作者和贡献者。

## 许可证

[MIT](./LICENSE) © 2026 至今 [ntnyq](https://github.com/ntnyq)
