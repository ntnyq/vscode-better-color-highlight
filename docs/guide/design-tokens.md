# Design tokens

English · [简体中文](../zh/guide/design-tokens.md)

JSON, JSONC, and JSON-formatted `.tokens` design token matching is conservative
by default. It highlights only `value` and `$value` string fields. To highlight
any string whose complete value is a supported color, configure:

```jsonc
{
  "color-highlight.designTokenJsonMode": "strings",
}
```

Use `"all"` to allow both token fields and broad string matching. `"off"`
disables JSON, JSONC, JSON-formatted `.tokens`, and YAML design token matching.

## Structured colors

DTCG color tokens are supported in JSON, JSONC, JSON-formatted `.tokens`, and
YAML. The structured
`$value` format accepts all 14 DTCG color spaces, inherited `$type: "color"`,
curly aliases such as `{palette.brand}`, local JSON Pointer `$ref` values, and
group `$root` tokens. For example:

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

## Cross-file references

In a trusted workspace, add this setting to `settings.json`.

```json
{
  "color-highlight.resolveDesignTokensAcrossFiles": true
}
```

Save the YAML example as `tokens/palette.yaml`. In a token file next to
the `tokens` directory, reference the brand value.

```json
{
  "brand": {
    "$type": "color",
    "$ref": "./tokens/palette.yaml#/palette/brand/$value"
  }
}
```

Only relative references are loaded, each resolution reads at most 64 unique
dependency files of up to 512 KiB, and external reads remain disabled in
untrusted workspaces.

[Documentation index](../README.md)
