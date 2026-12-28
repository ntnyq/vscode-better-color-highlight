# ANSI SGR 转义序列

[English](../../reference/ansi-colors.md) · 简体中文

ANSI SGR 颜色高亮默认关闭。要在源码字符串、脚本、测试样例或捕获的输出中启用高亮，添加以下设置。

```jsonc
{
  "color-highlight.matchAnsiEscapeCodes": true,
}
```

支持标准前景色、背景色及其亮色版本，索引色 `38;5;N` 和 `48;5;N`，真彩色 `38;2;R;G;B` 和 `48;2;R;G;B`。扩展颜色支持分号和标准冒号分隔格式。序列可以用实际 ESC 字符起始，也可使用 `\x1b`、`\u001b`、`\u{1b}`、`\033` 和 `\e` 等源码写法。

基础颜色使用固定的 xterm 兼容调色板。可以单独覆盖 16 个命名颜色中的任意几项。

```jsonc
{
  "color-highlight.ansiPalette": {
    "red": "#ff3344",
    "brightRed": "#ff6677",
    "brightBlack": "#666666",
  },
}
```

同一序列同时设置前景色和背景色时，优先高亮背景色。其他文字属性会被忽略。只有重置或恢复默认颜色的序列不显示标记。为保留转义语法，悬停操作仅支持复制，禁用通用替换、透明度调整和原生颜色选取器。

[文档目录](../README.md)
