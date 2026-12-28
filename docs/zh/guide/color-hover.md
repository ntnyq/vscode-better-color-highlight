# 悬停预览与原生颜色选取器

[English](../../guide/color-hover.md) · 简体中文

启用 `color-highlight.enableHover` 后，将鼠标悬停在高亮的值上，即可查看解析后的颜色、HEX 值和不透明度。棋盘格背景表示颜色带有透明度。

预览下方的表格列出 HEX、RGB、HSL 和 OKLCH。点击操作列的蓝色复制按钮即可复制完整值，包括换行显示的内容。对于可编辑的格式，点击紫色箭头可就地转换，点击减号或加号可将不透明度降低或提高 10 个百分点。开启 `color-highlight.enableColorPicker` 可使用原生颜色选取器。

## 隐藏 MDN 链接和属性文档

将鼠标悬停在 `color: var(--brand)` 的 `var(--brand)` 上时，VS Code 可能在颜色预览上方显示 CSS 属性文档。

只需隐藏 **MDN Reference** 链接时，将 `css.hover.references` 设为 `false`。如需同时隐藏说明、浏览器支持情况和语法，在用户或工作区 `settings.json` 中为所用语言添加以下设置。

```json
{
  "color-highlight.enableHover": true,
  "css.hover.documentation": false,
  "css.hover.references": false,
  "scss.hover.documentation": false,
  "scss.hover.references": false,
  "less.hover.documentation": false,
  "less.hover.references": false
}
```

这些设置影响相应语言中的所有属性，包括不含颜色的属性。请保持编辑器悬停功能开启，以便使用颜色预览和操作。移除对应设置即可恢复默认行为。

## 引用链

启用 `color-highlight.enableHover` 后，悬停可查看 CSS 自定义属性或 DTCG 别名的解析过程。例如，悬停在下面的 `var(--button-bg)` 上，可以看到 `--button-bg → --primary → --blue-500 → #3b82f6`。

```css
:root {
  --blue-500: #3b82f6;
  --primary: var(--blue-500);
  --button-bg: var(--primary);
}

.button {
  background: var(--button-bg);
}
```

**Reference chain** 列出每条声明的文件名和行号。在支持导航的工作区中，开启颜色导航后点击位置即可打开定义。预览会标明实际使用的 CSS 回退值，并分别列出 `color-mix()` 等函数的输入。

在[设计令牌的 YAML 示例](design-tokens.md)中，悬停在 `{palette.brand}` 上会依次显示 `palette.accent` 和 `palette.brand`。DTCG `$ref` 与高亮共用跨文件设置和工作区信任要求。DTCG 别名只支持复制。

## 原生颜色选取器

`color-highlight.enableColorPicker` 默认关闭，由 VS Code 内置提供程序及其他扩展决定色块和替换格式。开启后，本扩展也会向选取器提供检测到的颜色，支持替换为 HEX、RGB、HSL 和 OKLCH。

在所有标记样式下，扩展都会检查 VS Code 汇总的颜色范围。仅当文本范围和 8 位 RGBA 值一致时，才交由其他提供程序显示原生色块。更改 `color-highlight.matchWords` 等设置导致检测结果变化时，选取器会自动刷新，无须编辑文本。

在 `dot-before` 和 `dot-after` 模式下，只有位于 `editor.colorDecoratorsLimit` 限额内、范围和颜色均匹配的原生色块才会隐藏圆点。RGB 各通道允许相差一个舍入单位，Alpha 字节必须相同。例如，开启 `color-highlight.useARGB` 后，若唯一的原生色块将 `#80ff0000` 按 RGBA 解读为全透明，扩展仍保留红点。冲突的色块和圆点可并排显示。只读引用也保留圆点，除非其他提供程序覆盖该位置。关闭 `editor.colorDecorators` 可恢复全部圆点。其他标记样式和 `color-highlight.markRuler` 独立于选取器。

工作区将 `editor.defaultColorDecorators` 设为 `always` 或 `never`，而语言设置覆盖为 `auto` 时，提供程序返回空结果与没有提供程序可能得到相同的范围。扩展在这种情况下保留圆点。第三方提供程序若返回与内置列表完全相同的颜色和范围，扩展也无法区分来源。

查询期间编辑文档会暂时显示圆点，并只排队处理最新版本。耗时达到 5 秒的结果会被丢弃，扩展会再查询一次。如果首次查询到第 8 秒仍未完成，此时就启动复查。复查也有 5 秒时限，超时后保留圆点，直到下次刷新才重试。VS Code 无法取消这些命令，若两次查询都未完成，新查询必须等待其中一次结束。

[文档目录](../README.md)
