# 设计令牌

[English](../../guide/design-tokens.md) · 简体中文

对于 JSON、JSONC 和使用 JSON 格式的 `.tokens` 文件，默认只匹配 `value` 和 `$value` 字段中的字符串。要匹配完整内容为颜色值的任意字符串，可使用以下设置。

```jsonc
{
  "color-highlight.designTokenJsonMode": "strings",
}
```

`"all"` 同时启用字段匹配和字符串匹配。`"off"` 关闭 JSON、JSONC、`.tokens` 和 YAML 中的设计令牌匹配。

## 结构化颜色

上述格式均支持 DTCG 颜色令牌。结构化 `$value` 支持全部 14 种 DTCG 色彩空间、继承的 `$type: "color"`、`{palette.brand}` 形式的别名、本地 JSON Pointer `$ref` 引用和分组的 `$root` 令牌。

```yaml
palette:
  $type: color
  brand:
    $value:
      colorSpace: display-p3
      components: [0.2, 0.45, 0.9]
      alpha: 0.9
  accent:
    $value: '{palette.brand}'
```

## 跨文件引用

在受信任工作区的 `settings.json` 中加入以下设置。

```json
{
  "color-highlight.resolveDesignTokensAcrossFiles": true
}
```

将上面的 YAML 保存为 `tokens/palette.yaml`。在与 `tokens` 目录同级的令牌文件中引用品牌色。

```json
{
  "brand": {
    "$type": "color",
    "$ref": "./tokens/palette.yaml#/palette/brand/$value"
  }
}
```

扩展只加载相对路径。每次解析最多读取 64 个不同的依赖文件，每个文件最多 512 KiB。未受信任的工作区禁用外部读取。

[文档目录](../README.md)
