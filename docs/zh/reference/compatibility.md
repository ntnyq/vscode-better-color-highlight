# 兼容性与工作区信任

[English](../../reference/compatibility.md) · 简体中文

需要 VS Code 1.116.0 或更高版本。支持桌面版、[vscode.dev](https://vscode.dev)、[github.dev](https://github.dev) 和虚拟工作区。运行时使用 VS Code 的文件系统和文档 API。只要 VS Code 可以读取相关文件，网页版和虚拟工作区也能解析 SCSS 依赖。

## 工作区信任

调色板扫描和对比度诊断不会执行项目代码。未受信任的工作区仍可使用直接写出的颜色值。跨文件读取需要工作区信任，并受各功能开关、文件加载上限和调色板共享读取上限约束。

参阅[跨文件导航](../guide/color-navigation.md)和[调色板扫描限制](../guide/workspace-palette.md)。

[文档目录](../README.md)
