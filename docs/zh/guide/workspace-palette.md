# 工作区调色板

[English](../../guide/workspace-palette.md) · 简体中文

运行 **Color Highlight: Show Workspace Palette**（`color-highlight.showWorkspacePalette`），按需扫描工作区并将相同颜色归组。扫描范围由两个 glob 模式控制。

- `color-highlight.workspacePaletteInclude` 默认为 `"**/*"`。
- `color-highlight.workspacePaletteExclude` 默认为 `"{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}"`。

模式为空或无效时会报错，不返回部分结果。

在调色板中可直接复制 HEX 值，或选择 **Check contrast** [比较两种颜色](contrast.md)。打开某种颜色可查看所有保留的位置，复制 HEX、RGB、HSL 或 OKLCH。选择位置会打开文件并选中对应的源码。若文件已删除或内容发生变化，扩展会提示位置已失效。关闭调色板后，扩展不保留工作区索引。

## 扫描限制

可随时取消扫描，取消后不会显示旧结果。每次扫描有以下固定上限。

| 项目                       | 上限                                               |
| -------------------------- | -------------------------------------------------- |
| 工作区文件                 | 256 个                                             |
| 每个文件的 UTF-8 文本      | 512 KiB，同时受 `color-highlight.maxFileSize` 限制 |
| 整次扫描读取的不同依赖文件 | 512 个                                             |
| 每个文件保留的位置         | 2,000 处                                           |
| 整次扫描保留的位置         | 20,000 处                                          |
| 不同颜色                   | 1,024 组                                           |

命中的文件优先使用编辑器中未保存的内容。查询范围外的新文件和无标题文档不参与扫描。二进制、不可读、超限或不支持的文件会单独跳过。文件按 URI 排序，超过 256 个时，进度和最终结果都会提示文件截断。若因单文件、总数或分组上限而省略位置，调色板会另行提示。

参阅[兼容性与工作区信任](../reference/compatibility.md)。

[文档目录](../README.md)
