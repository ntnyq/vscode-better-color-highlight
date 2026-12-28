# Better Color Highlight 中文文档

[English](../README.md) · 简体中文

## 使用指南

- [快速上手](guide/getting-started.md)
- [高亮样式与透明度](guide/highlighting.md)
- [悬停预览与原生颜色选取器](guide/color-hover.md)
- [颜色导航](guide/color-navigation.md)
- [工作区调色板](guide/workspace-palette.md)
- [颜色对比度](guide/contrast.md)
- [CSS 自定义属性](guide/css-variables.md)
- [SCSS 变量](guide/scss-variables.md)
- [Tailwind CSS 主题颜色](guide/tailwind.md)
- [设计令牌](guide/design-tokens.md)
- [从 Color Highlight 迁移](guide/migration.md)

## 参考文档

- [命令](reference/commands.md)
- [配置项和默认值](reference/configurations.md)
- [支持的颜色格式](reference/color-formats.md)
- [原生平台颜色](reference/native-colors.md)
- [静态 CSS 颜色表达式](reference/css-expressions.md)
- [ANSI SGR 转义序列](reference/ansi-colors.md)
- [兼容性与工作区信任](reference/compatibility.md)

## 开发资料（英文）

- [设计记录](../design/README.md)
- [颜色格式调研](../research/2026-08-12-color-format-roadmap-research.md)
- [性能基线](../performance-baseline.md)
- [功能审查](../repository-feature-audit.md)
- [发布流程](../releasing.md)和[版本说明](../releases/)

修改 `package.json` 中的命令或配置后，请同步维护 `scripts/docs-zh.ts` 的中文说明，运行 `pnpm generate:meta` 更新 `src/meta.ts` 和中英文命令、配置参考。

[返回扩展介绍](../../README.zh-CN.md)
