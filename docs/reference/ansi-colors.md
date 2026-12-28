# ANSI SGR escape colors

English · [简体中文](../zh/reference/ansi-colors.md)

ANSI SGR color highlighting is opt-in. Enable it for source strings, scripts,
fixtures, and captured output with:

```jsonc
{
  "color-highlight.matchAnsiEscapeCodes": true,
}
```

The detector recognizes standard foreground and background colors, their bright
variants, indexed colors such as `38;5;N` and `48;5;N`, and truecolor forms such
as `38;2;R;G;B` and `48;2;R;G;B`. Both semicolon-delimited and standard
colon-delimited extended colors are supported. Escape introducers may be an
actual ESC character or source spellings such as `\x1b`, `\u001b`, `\u{1b}`,
`\033`, and `\e`.

Base colors use a fixed xterm-compatible palette. Override any of its 16 named
entries without redefining the rest:

```jsonc
{
  "color-highlight.ansiPalette": {
    "red": "#ff3344",
    "brightRed": "#ff6677",
    "brightBlack": "#666666",
  },
}
```

When one SGR sequence sets both foreground and background colors, the
background color is highlighted. Other text attributes are ignored, and reset
or default-color-only sequences do not produce a marker. ANSI matches are
copy-only in hover details: generic replacement, alpha adjustment, and VS Code's
native color picker are disabled because replacing the escape sequence with a
CSS color would corrupt its source syntax.

[Documentation index](../README.md)
