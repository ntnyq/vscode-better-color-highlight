# 颜色导航

[English](../../guide/color-navigation.md) · 简体中文

默认开启“转到定义”和“速览定义”。支持 CSS 自定义属性、SCSS、Less 和 Stylus 变量，以及 JSON、JSONC、`.tokens`、YAML 和 YML 中的 DTCG 别名与 `$ref`。受信任的工作区还支持 Android 资源 XML 中的 `@color/name`。引用缺失、循环、格式错误或最终无法解析为支持的颜色时，不提供跳转。

CSS 自定义属性优先采用同一选择器和 at 规则上下文中的最后一条声明。只有其他上下文中的候选项唯一且明确时，才会跨上下文跳转。多个上下文都可能在运行时生效时，扩展会跳过导航。

未受信任的工作区禁用所有跨文件读取。如需保留高亮并关闭定义导航，使用以下配置。

```jsonc
{
  "color-highlight.enableColorNavigation": false,
}
```

## 跨文件导航

导航与高亮共用跨文件开关和工作区信任要求。

- [CSS 自定义属性](css-variables.md)需要启用 `color-highlight.resolveCssVariablesAcrossFiles`。文件来自 `color-highlight.cssVariablePaths`，选择器必须列在 `color-highlight.cssVariableTrustedSelectors` 中。最多读取 64 个源文件，每个文件最多 512 KiB。
- [SCSS 模块](scss-variables.md)需要启用 `color-highlight.resolveScssVariablesAcrossFiles`。非相对路径的模块可使用 `color-highlight.scssLoadPaths`。依赖深度最多 5 层，最多读取 32 个文件，每个文件最多 512 KiB。每次请求最多探测 1,024 个不同的候选路径，包含不存在的文件。
- [设计令牌](design-tokens.md)的 DTCG `$ref` 需要启用 `color-highlight.resolveDesignTokensAcrossFiles`。仅支持相对路径的 JSON、JSONC、JSON 格式的 `.tokens`、YAML 或 YML。最多读取 64 个不同的依赖文件，解析 32 步引用，每个外部依赖最多 512 KiB。

## Android 资源

导航范围限定在当前 XML 所属的 `res` 目录。完整的 `@color/name` 属性值或文本值会沿 `res/values/*.xml` 中的 `<color>` 和 `<item type="color">` 别名追踪到静态十六进制声明。扩展不合并模块、Gradle 源集或包资源。

链上任意名称有重复声明、`values-*` 变体或 `color`、`color-*` 状态列表文件时，整条链都会跳过。循环、主题属性、数据绑定表达式、注释和工具属性没有跳转目标。此功能不处理 Java/Kotlin 的 `R.color` 和引用高亮。

每次请求最多枚举 64 个资源目录、64 个 XML 文件，每个目录检查 4,096 个条目，每个源文件最多 512 KiB，最多追踪 64 条声明。每次导航都使用编辑器中的最新内容重建索引，文件变化在下次导航时生效。索引不完整或格式不受支持时不返回结果。详见 [Android 导航设计记录](../../design/2026-10-05-android-resource-navigation.md)。

[文档目录](../README.md)
