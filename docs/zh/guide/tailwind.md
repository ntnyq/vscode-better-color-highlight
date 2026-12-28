# Tailwind CSS 主题颜色

[English](../../guide/tailwind.md) · 简体中文

扩展内置两套调色板。旧版调色板兼容 Tailwind CSS v3 项目，v4 调色板来自官方 `tailwindcss/colors` 导出，包含官方发布的 OKLCH 值和色系。

## 选择调色板

使用 `color-highlight.tailwindColorMode` 指定版本。

- `auto`（默认）检测当前文档或已加载主题中的顶层 `@theme`、`@reference` 或 `@import "tailwindcss"`。检测到这些特征时使用 v4，否则使用 v3。
- `v3` 始终使用旧版 v3 调色板，再应用自定义主题声明。
- `v4` 始终使用官方 v4 调色板，再应用自定义主题声明。

## 自定义主题

扩展按源码顺序读取顶层 `@theme`、`@theme inline` 和 `@theme static`。直接指定的 `--color-*` 值和完整的 `var(--color-other)` 别名可以创建或替换工具类颜色。`--color-*: initial` 和 `--*: initial` 会重置颜色命名空间，`--color-name: initial` 仅移除一种颜色。

普通自定义属性的选择器和 at 规则上下文唯一时，内联主题别名也可以引用它。嵌套或格式错误的主题块、循环、缺失的别名、有歧义的属性、不支持的颜色及复合值会被跳过。

在标记语言和脚本中，可用文件、目录或 glob 模式指定主题来源。

```jsonc
{
  "color-highlight.tailwindColorMode": "auto",
  "color-highlight.tailwindStylesheetPaths": [
    "./src/theme.css",
    "./src/styles",
    "./packages/*/theme.css",
  ],
}
```

`tailwindStylesheetPaths` 默认是空数组，此时关闭跨文件主题加载。加载主题需要工作区信任。每次高亮或导航仅跟随相对路径的 CSS `@import` 和 `@reference`，最多读取 32 个主题文件，依赖深度最多 5 层，每个文件最多 512 KiB。跳过包引用、HTTP、data、绝对路径、非 CSS、不可读或超限的依赖。导入 `tailwindcss` 会让 `auto` 选择 v4，扩展不会读取包内部文件。

## 工具类语法

支持自定义主题名、变体、渐变、SVG 颜色、边框、轮廓环、阴影、斜杠不透明度、v3 前置和 v4 后置的重要性修饰符。还支持任意颜色值 `bg-[#50d71e]`、`text-[oklch(...)]`，自定义属性简写 `bg-(--color-brand)`，带前缀的变体 `tw:hover:bg-red-600` 和 `bg-red-500!`。

斜杠后的普通数字按百分比解释，`/0.5` 表示 0.5% 不透明度，`/[0.5]` 表示 50%。不完整的动态模板片段、无法完整解析为颜色的任意表达式、格式错误和负值颜色工具类会被忽略。

## 导航

在已启用的标记语言、组件、脚本和样式表中，“转到定义”和“速览定义”定位到最终生效的 `--color-*` 声明或唯一确定的内联自定义属性。内置调色板和任意颜色字面量没有工作区定义。导航与高亮共用版本、来源顺序、重置、别名、信任要求、路径和加载限制。

扩展不包含或运行 Tailwind 编译器，也不执行 JavaScript 配置、插件或项目代码。读取范围限于配置的主题路径及其相对依赖。文件访问使用 VS Code API，桌面、网页和虚拟工作区中均可读取 VS Code 能访问的文件。

[文档目录](../README.md)
