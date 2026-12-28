# SCSS 变量

[English](../../guide/scss-variables.md) · 简体中文

SCSS 变量遵循词法作用域和声明顺序。别名保留赋值时的值。`!default` 仅在变量未设置或为 `null` 时赋值，`!global` 在根作用域赋值。高亮与导航使用相同的绑定规则。扩展不执行混入、函数和动态控制流，会跳过受不确定分支赋值影响的变量。

## 本地模块

创建 `_palette.scss`，写入 `$brand: #1d4ed8;`。在同目录的样式表中加载模块并使用该颜色。

```scss
@use './palette';

.button {
  background: palette.$brand;
}
```

在受信任的工作区中开启跨文件解析。

```json
{
  "color-highlight.resolveScssVariablesAcrossFiles": true
}
```

扩展会沿本地 `@use`、`@forward` 和 `@import` 查找依赖，支持目录索引文件。对于非相对路径的模块，还会检查最近的 `node_modules` 和 `color-highlight.scssLoadPaths`。加载路径可使用绝对路径或相对于当前 SCSS 文件的路径。详见[导航限制](color-navigation.md)。

[文档目录](../README.md)
