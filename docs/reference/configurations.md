# Configuration settings

English · [简体中文](../zh/reference/configurations.md)

Add these keys to your user or workspace `settings.json`. See [Getting started](../guide/getting-started.md) for an example.

<!-- configs-list -->

#### `color-highlight.enable`

Description: Enable or disable color highlighting.  
Type: `boolean`  
Default: `true`

#### `color-highlight.languages`

Description: Language IDs where colors are highlighted. Use '\*' for all languages, prefix with '!' to exclude.  
Type: `array`  
Default: `["*"]`

#### `color-highlight.matchWords`

Description: Highlight named CSS colors (e.g., 'red', 'blue') in non-style languages.  
Type: `boolean`  
Default: `false`

#### `color-highlight.namedColorMatchMode`

Description: Controls named CSS color matching. 'context' matches style-language declaration values, 'always' matches standalone values and non-style language words, and 'never' disables named color matching.  
Type: `string`  
Default: `"context"`

#### `color-highlight.enableHover`

Description: Show hover details and copy actions for highlighted colors.  
Type: `boolean`  
Default: `false`

#### `color-highlight.enableColorPicker`

Description: Use VS Code's native color picker and replacement presentations for detected colors.  
Type: `boolean`  
Default: `false`

#### `color-highlight.enableContrastDiagnostics`

Description: Report low contrast only for deterministic foreground/background pairs in open documents.  
Type: `boolean`  
Default: `false`

#### `color-highlight.enableColorNavigation`

Description: Enable Go to Definition and Peek Definition for supported color variables and design-token aliases.  
Type: `boolean`  
Default: `true`

#### `color-highlight.tailwindColorMode`

Description: Select the Tailwind color palette: auto detects CSS-first v4 signals, while v3 and v4 force that palette version.  
Type: `string`  
Default: `"auto"`

#### `color-highlight.tailwindStylesheetPaths`

Description: File, directory, or glob paths used as Tailwind CSS theme sources in trusted workspaces.  
Type: `array`  
Default: `[]`

#### `color-highlight.resolveScssVariablesAcrossFiles`

Description: Resolve SCSS variables through local @use, @forward, and @import dependencies. Disabled by default to avoid extra file-system work.  
Type: `boolean`  
Default: `false`

#### `color-highlight.scssLoadPaths`

Description: Additional Sass load paths for resolving non-relative SCSS @use, @forward, and @import modules.  
Type: `array`  
Default: `[]`

#### `color-highlight.resolveCssVariablesAcrossFiles`

Description: Resolve CSS custom properties from configured CSS variable source paths. Disabled by default to avoid extra file-system work and ambiguous cascade guesses.  
Type: `boolean`  
Default: `false`

#### `color-highlight.cssVariablePaths`

Description: File, directory, or glob paths used as external CSS custom property sources when CSS variable resolution is enabled.  
Type: `array`  
Default: `[]`

#### `color-highlight.cssVariableTrustedSelectors`

Description: Selectors whose custom property declarations are trusted for cross-file CSS variable color resolution.  
Type: `array`  
Default: `[":root","html","body",":host"]`

#### `color-highlight.maxFileSize`

Description: Maximum document text length, in characters, to scan for color highlighting. Set to 0 to disable this size limit.  
Type: `number`  
Default: `1000000`

#### `color-highlight.workspacePaletteInclude`

Description: Glob pattern that includes files in explicit workspace palette scans.  
Type: `string`  
Default: `"**/*"`

#### `color-highlight.workspacePaletteExclude`

Description: Glob pattern that excludes files from explicit workspace palette scans.  
Type: `string`  
Default: `"{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}"`

#### `color-highlight.designTokenJsonMode`

Description: Controls design token color matching. For JSON, JSONC, and .tokens files, 'token-values' matches value and $value fields, 'strings' matches any color string value, and 'all' enables both modes. 'off' disables JSON, JSONC, .tokens, and YAML token matching.  
Type: `string`  
Default: `"token-values"`

#### `color-highlight.resolveDesignTokensAcrossFiles`

Description: Resolve relative JSON, JSONC, JSON-formatted .tokens, and YAML design-token $ref references across files in trusted workspaces.  
Type: `boolean`  
Default: `false`

#### `color-highlight.useARGB`

Description: Interpret 8-digit hex colors as ARGB instead of RGBA.  
Type: `boolean`  
Default: `false`

#### `color-highlight.matchAnsiEscapeCodes`

Description: Highlight ANSI SGR foreground and background color escape sequences.  
Type: `boolean`  
Default: `false`

#### `color-highlight.ansiPalette`

Description: Optional #RRGGBB overrides for the base ANSI palette indexes 0-15. Unspecified colors use the built-in xterm-compatible palette.  
Type: `object`  
Default: `{}`

#### `color-highlight.matchRgbWithNoFunction`

Description: Highlight RGB values not wrapped in rgb() function.  
Type: `boolean`  
Default: `false`

#### `color-highlight.rgbWithNoFunctionLanguages`

Description: Language IDs for rgb-without-function matching. Use '\*' / '!' syntax.  
Type: `array`  
Default: `["*"]`

#### `color-highlight.matchHslWithNoFunction`

Description: Highlight HSL values not wrapped in hsl() function.  
Type: `boolean`  
Default: `false`

#### `color-highlight.hslWithNoFunctionLanguages`

Description: Language IDs for hsl-without-function matching. Use '\*' / '!' syntax.  
Type: `array`  
Default: `["*"]`

#### `color-highlight.markerType`

Description: Style of the color highlight marker.  
Type: `string`  
Default: `"background"`

#### `color-highlight.markRuler`

Description: Show color indicators on the scrollbar ruler.  
Type: `boolean`  
Default: `true`

#### `color-highlight.debug`

Description: Enable debug logging for color detection and decoration.  
Type: `boolean`  
Default: `false`

<!-- configs-list -->

[Documentation index](../README.md)
