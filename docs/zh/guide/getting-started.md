# 快速上手

[English](../../guide/getting-started.md) · 简体中文

在 VS Code 1.116.0 及以上版本中安装 [Better Color Highlight](https://marketplace.visualstudio.com/items?itemName=ntnyq.vscode-better-color-highlight)。已安装 naumovs 的 Color Highlight 时，请先阅读[迁移指南](migration.md)，避免重复高亮。

## 试用颜色高亮

打开 CSS 文件，粘贴以下规则。

```css
.button {
  color: #fff;
  background-color: #1d4ed8;
}
```

两个颜色值都会显示背景标记。将光标移到 `#1d4ed8` 上，打开命令面板，运行 **Color Highlight: Copy Color as RGB**。

## 自定义预览

打开用户设置文件 `settings.json`，加入以下设置。

```json
{
  "color-highlight.markerType": "outline",
  "color-highlight.enableHover": true
}
```

将鼠标悬停在 `#1d4ed8` 上即可[复制或编辑颜色](color-hover.md)。把文件保存到工作区后，还可以[检查文字与背景的对比度](contrast.md)。

## 排查高亮问题

运行 **Color Highlight: Enable Better Color Highlight**。确认 `color-highlight.languages` 包含当前语言，文件大小符合 `color-highlight.maxFileSize` 的限制。详见[配置项和默认值](../reference/configurations.md)。

[文档目录](../README.md)
