# CSS 自定义属性

[English](../../guide/css-variables.md) · 简体中文

用 `var(--brand)` 引用当前文件中声明的颜色。[转到定义](color-navigation.md)会根据上下文定位声明。

```css
:root {
  --brand: #1d4ed8;
}

.button {
  background: var(--brand);
}
```

## 外部来源

要在多个文件间共享声明，将 `:root` 规则移到同目录的 `theme.css`，在受信任的工作区中加入以下配置。

```json
{
  "color-highlight.resolveCssVariablesAcrossFiles": true,
  "color-highlight.cssVariablePaths": ["./theme.css"],
  "color-highlight.cssVariableTrustedSelectors": [":root"]
}
```

跨文件解析默认关闭。启用 `color-highlight.resolveCssVariablesAcrossFiles` 后，扩展从 `color-highlight.cssVariablePaths` 读取文件，只采纳 `color-highlight.cssVariableTrustedSelectors` 中的选择器所声明的属性。运行时层叠结果不明确时，扩展会跳过该引用。

[文档目录](../README.md)
