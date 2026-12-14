import type { WorkspaceReadBudget } from '../../shared/workspace/read-budget'

/**
 * A detected color match in document text.
 * Pure data — no VS Code dependency.
 */
export interface ColorMatch {
  /**
   * Start offset in the document text (inclusive).
   */
  readonly start: number

  /**
   * End offset in the document text (exclusive).
   */
  readonly end: number

  /**
   * The resolved color as a CSS rgb()/rgba() string, e.g. "rgb(255, 0, 0)".
   * Used as the decoration key and for contrast calculation.
   */
  readonly color: string

  /**
   * Resolved inputs in source order, collected only for color hovers.
   */
  readonly references?: readonly ColorReference[]

  /**
   * Source syntax used to resolve and safely edit the color.
   */
  readonly sourceKind?: ColorSourceKind

  /**
   * Whether generic color-editing actions can safely replace the source.
   * Omitted values use the generic editing behavior.
   * @default 'generic'
   */
  readonly editMode?: ColorEditMode
}

/**
 * One step in a color reference chain.
 */
export interface ColorReference {
  /**
   * CSS custom property name, token path, or JSON Pointer.
   */
  readonly name: string

  /**
   * Selected declaration, when the source provides a definition.
   */
  readonly location?: ColorReferenceLocation

  /**
   * The caller's CSS fallback supplied this value.
   */
  readonly fallback?: boolean

  /**
   * An alias has one input, while color functions can have several.
   */
  readonly children?: readonly ColorReference[]
}

/**
 * One-based coordinates of a declaration in its source snapshot.
 */
export interface ColorReferenceLocation {
  /**
   * Workspace path or document URI.
   */
  readonly filePath: string

  /**
   * Line containing the declaration name.
   */
  readonly line: number

  /**
   * UTF-16 column at the start of the declaration name.
   */
  readonly column: number
}

/**
 * Map a declaration offset to its location without retaining source text.
 *
 * @param offset - Zero-based UTF-16 offset in the declaration source.
 * @param filePath - Path or URI of the source containing the declaration.
 * @param sourceText - Source snapshot for an external declaration.
 * @returns One-based coordinates, or undefined for an unavailable snapshot or
 *   an offset outside it.
 */
export type ReferenceLocator = (
  offset: number,
  filePath?: string,
  sourceText?: string,
) => ColorReferenceLocation | undefined

/**
 * Source-editing behavior supported by a detected color match.
 */
export type ColorEditMode = 'generic' | 'source' | 'read-only'

/**
 * Source syntaxes that require language-aware presentation behavior.
 */
export type ColorSourceKind =
  | 'android-xml-hex'
  | 'compose-argb-hex'
  | 'dart'
  | 'android-color'
  | 'swift-color'
  | 'unity-color'

/**
 * Optional concrete RGB overrides for the base ANSI color palette.
 */
export interface AnsiPaletteOverrides {
  /**
   * Six-digit HEX override for ANSI index 0 (SGR 30 foreground, 40 background).
   * @default '#000000'
   */
  readonly black?: string

  /**
   * Six-digit HEX override for ANSI index 4 (SGR 34 foreground, 44 background).
   * @default '#0000ee'
   */
  readonly blue?: string

  /**
   * Six-digit HEX override for ANSI index 8 (SGR 90 foreground, 100
   * background).
   * @default '#7f7f7f'
   */
  readonly brightBlack?: string

  /**
   * Six-digit HEX override for ANSI index 12 (SGR 94 foreground, 104
   * background).
   * @default '#5c5cff'
   */
  readonly brightBlue?: string

  /**
   * Six-digit HEX override for ANSI index 14 (SGR 96 foreground, 106
   * background).
   * @default '#00ffff'
   */
  readonly brightCyan?: string

  /**
   * Six-digit HEX override for ANSI index 10 (SGR 92 foreground, 102
   * background).
   * @default '#00ff00'
   */
  readonly brightGreen?: string

  /**
   * Six-digit HEX override for ANSI index 13 (SGR 95 foreground, 105
   * background).
   * @default '#ff00ff'
   */
  readonly brightMagenta?: string

  /**
   * Six-digit HEX override for ANSI index 9 (SGR 91 foreground, 101
   * background).
   * @default '#ff0000'
   */
  readonly brightRed?: string

  /**
   * Six-digit HEX override for ANSI index 15 (SGR 97 foreground, 107
   * background).
   * @default '#ffffff'
   */
  readonly brightWhite?: string

  /**
   * Six-digit HEX override for ANSI index 11 (SGR 93 foreground, 103
   * background).
   * @default '#ffff00'
   */
  readonly brightYellow?: string

  /**
   * Six-digit HEX override for ANSI index 6 (SGR 36 foreground, 46 background).
   * @default '#00cdcd'
   */
  readonly cyan?: string

  /**
   * Six-digit HEX override for ANSI index 2 (SGR 32 foreground, 42 background).
   * @default '#00cd00'
   */
  readonly green?: string

  /**
   * Six-digit HEX override for ANSI index 5 (SGR 35 foreground, 45 background).
   * @default '#cd00cd'
   */
  readonly magenta?: string

  /**
   * Six-digit HEX override for ANSI index 1 (SGR 31 foreground, 41 background).
   * @default '#cd0000'
   */
  readonly red?: string

  /**
   * Six-digit HEX override for ANSI index 7 (SGR 37 foreground, 47 background).
   * @default '#e5e5e5'
   */
  readonly white?: string

  /**
   * Six-digit HEX override for ANSI index 3 (SGR 33 foreground, 43 background).
   * @default '#cdcd00'
   */
  readonly yellow?: string
}

/**
 * A color detection strategy. Pure function — no VS Code API coupling.
 *
 * @param text - The full document text
 * @param context - Optional strategy-specific context
 * @returns Array of color matches found in the text
 */
export type ColorDetector = (
  text: string,
  context?: StrategyContext,
) => ColorMatch[] | Promise<ColorMatch[]>

/**
 * Platform-neutral cancellation state; VS Code tokens satisfy this shape.
 */
export interface CancellationSignal {
  /**
   * Whether the caller has requested that detection and dependency reads stop.
   */
  readonly isCancellationRequested: boolean
}

/**
 * Context passed to strategies that may need additional info.
 */
export interface StrategyContext {
  /**
   * Opt into reference tracing using the current scan's source snapshots.
   */
  locateReference?: ReferenceLocator

  /**
   * Optional cancellation shared by detector and dependency-loader work.
   */
  signal?: CancellationSignal

  /**
   * Optional concrete RGB overrides for ANSI palette indexes 0-15.
   * @default {}
   */
  ansiPalette?: AnsiPaletteOverrides

  /**
   * The document's language ID, e.g. "css" or "scss".
   */
  languageId: string

  /**
   * Tailwind palette compatibility mode.
   * @default 'auto'
   */
  tailwindColorMode?: 'auto' | 'v3' | 'v4'

  /**
   * File, directory, or glob paths used as Tailwind CSS theme sources.
   * @default []
   */
  tailwindStylesheetPaths?: readonly string[]

  /**
   * The document URI string or local file path for variable resolution strategies.
   */
  filePath?: string

  /**
   * How named CSS colors should be matched.
   * @default 'context'
   */
  namedColorMatchMode?: NamedColorMatchMode

  /**
   * Whether to load dependencies from `@use`, `@forward`, or `@import`.
   * @default false
   */
  resolveScssVariablesAcrossFiles?: boolean

  /**
   * Additional Sass load paths for resolving non-relative SCSS modules.
   * @default []
   */
  scssLoadPaths?: readonly string[]

  /**
   * Whether CSS custom properties may be resolved from configured files.
   * @default false
   */
  resolveCssVariablesAcrossFiles?: boolean

  /**
   * File, directory, or glob paths used as CSS custom property sources.
   * @default []
   */
  cssVariablePaths?: readonly string[]

  /**
   * Selectors trusted for cross-file CSS custom property resolution.
   * @default [':root', 'html', 'body', ':host']
   */
  cssVariableTrustedSelectors?: readonly string[]

  /**
   * How JSON and JSONC design token colors should be matched.
   * @default 'token-values'
   */
  designTokenJsonMode?: DesignTokenJsonMode

  /**
   * Whether relative design-token references may be resolved across files.
   * @default false
   */
  resolveDesignTokensAcrossFiles?: boolean

  /**
   * Whether 8-digit hex colors should be interpreted as ARGB.
   * @default false
   */
  useARGB?: boolean

  /**
   * Whether the current workspace is trusted for cross-file reads.
   */
  workspaceIsTrusted?: boolean

  /**
   * Shared bound for unique workspace dependency reads.
   */
  workspaceReadBudget?: WorkspaceReadBudget
}

/**
 * Supported named-color matching modes.
 */
export type NamedColorMatchMode = 'context' | 'always' | 'never'

/**
 * JSON design token color matching modes.
 */
export type DesignTokenJsonMode = 'token-values' | 'strings' | 'all' | 'off'

/**
 * Grouped color matches keyed by their resolved color string.
 */
export type ColorMatchGroup = Record<string, ColorMatch[]>
