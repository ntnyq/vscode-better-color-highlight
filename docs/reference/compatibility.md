# Compatibility and workspace trust

English · [简体中文](../zh/reference/compatibility.md)

Requires VS Code 1.116.0 or later.

This extension supports browser-based VS Code environments, including [vscode.dev](https://vscode.dev) and [github.dev](https://github.dev).
Runtime file access uses the VS Code Workspace FS API, so SCSS dependency resolution can work with web and virtual workspace file systems when those files are readable by VS Code.

## Workspace trust

Palette scans and diagnostics do not execute project code. Direct colors remain
available in untrusted workspaces, while trusted cross-file dependency reads
keep their existing opt-in settings, trust gates, loader limits, and the shared
palette budget. Runtime access uses VS Code Workspace FS and document APIs, so
the commands and diagnostics work in desktop VS Code, vscode.dev, github.dev,
and virtual workspaces when their files are readable by VS Code.

See [cross-file navigation](../guide/color-navigation.md) for file and dependency limits.

[Documentation index](../README.md)
