import type { NestedScopedConfigs } from '../../meta'
import { STYLE_LANGUAGES } from '../../shared/constants'
import { isNonEmptyString } from '../../shared/guards'
import {
  findHexRGBA,
  findHexARGB,
  findAnsiSgrColors,
  findColorFunctions,
  findComposeArgbHexColors,
  findAndroidColors,
  findSwiftColors,
  findUnityColors,
  findJsonDesignTokens,
  findNamedColors,
  findRgbNoFunction,
  findHslNoFunction,
  findCssVars,
  findDartColors,
  findLessVars,
  findScssVars,
  findStylusVars,
  findTailwindThemeColors,
  findYamlDesignTokens,
} from '../strategies'
import type { ColorDetector } from './'

/**
 * Settings that select detectors for a document and its language.
 */
export type StrategyRegistryConfig = Omit<
  Pick<
    NestedScopedConfigs,
    | 'designTokenJsonMode'
    | 'hslWithNoFunctionLanguages'
    | 'matchAnsiEscapeCodes'
    | 'matchHslWithNoFunction'
    | 'matchRgbWithNoFunction'
    | 'matchWords'
    | 'namedColorMatchMode'
    | 'rgbWithNoFunctionLanguages'
    | 'useARGB'
  >,
  'hslWithNoFunctionLanguages' | 'rgbWithNoFunctionLanguages'
> & {
  readonly hslWithNoFunctionLanguages: readonly string[]
  readonly rgbWithNoFunctionLanguages: readonly string[]
}

/**
 * Check if a language ID matches a pattern list.
 * Supports '*' (match all) and '!' prefix (exclude).
 * @param languageId - The document's language ID to check
 * @param patterns - Array of language patterns (e.g. ["*", "!css"])
 * @returns Whether the language matches the pattern list
 */
function isLanguageMatch(
  languageId: string,
  patterns: readonly string[],
): boolean {
  let matched = false

  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      if (pattern.slice(1) === languageId) {
        return false
      }
    } else if (pattern === '*' || pattern === languageId) {
      matched = true
    }
  }

  return matched
}

/**
 * Check whether to apply JSON-specific detection to a document.
 *
 * @param languageId - VS Code language identifier.
 * @param filePath - Optional path or URI used to recognize a .tokens file.
 * @returns Whether the document is JSON, JSONC, or a .tokens file.
 */
function isJsonLanguage(languageId: string, filePath?: string): boolean {
  return (
    languageId === 'json' ||
    languageId === 'jsonc' ||
    (isNonEmptyString(filePath) && /\.tokens(?:$|[?#])/iu.test(filePath))
  )
}

/**
 * Check whether a language ID is YAML-like.
 */
function isYamlLanguage(languageId: string): boolean {
  return languageId === 'yaml' || languageId === 'yml'
}

/**
 * Get direct literal color strategies for a language mode.
 *
 * @param config - Current nested extension configuration
 * @param isJsonLang - Whether the current document is JSON-like
 * @returns Color detectors that scan literal colors directly
 */
function getDirectColorStrategies(
  config: StrategyRegistryConfig,
  isJsonLang: boolean,
): ColorDetector[] {
  if (isJsonLang) {
    return config.designTokenJsonMode === 'off' ? [] : [findJsonDesignTokens]
  }

  return [
    config.useARGB ? findHexARGB : findHexRGBA,
    findColorFunctions,
    findTailwindThemeColors,
  ]
}

/**
 * Get the list of color detection strategies for a given document context.
 *
 * Strategy selection is based on:
 * - Document language ID
 * - User configuration (matchWords, useARGB, etc.)
 *
 * Default non-JSON strategies:
 * - hex detection (RGBA or ARGB mode based on config)
 * - color functions (rgb, hsl, hwb, lch, oklch, lab, oklab)
 *
 * JSON/JSONC strategies:
 * - JSON design-token detection when designTokenJsonMode is not off
 *
 * Conditional strategies:
 * - named colors: controlled by namedColorMatchMode for style languages,
 *   or when matchWords is true
 * - rgb-no-fn: for non-JSON documents when enabled AND language matches
 * - hsl-no-fn: for non-JSON documents when enabled AND language matches
 * - css-vars: only for css/scss/less languages
 * - less-vars: only for less
 * - scss-vars: only for scss
 * - stylus-vars: only for stylus/styl
 *
 * @param languageId - The document's language ID
 * @param config - The current highlight configuration
 * @param filePath - Optional document path used to recognize .tokens files
 * @returns Array of color detection strategies to apply
 */
export function getStrategies(
  languageId: string,
  config: StrategyRegistryConfig,
  filePath?: string,
): ColorDetector[] {
  const isJsonLang = isJsonLanguage(languageId, filePath)

  if (isYamlLanguage(languageId)) {
    const strategies =
      config.designTokenJsonMode === 'off' ? [] : [findYamlDesignTokens]

    if (config.matchAnsiEscapeCodes) {
      strategies.push(findAnsiSgrColors)
    }

    return strategies
  }

  const strategies = selectStrategies(config, isJsonLang, languageId)

  if (languageId === 'kotlin' || languageId === 'java') {
    strategies.push(findAndroidColors)
  }

  if (languageId === 'swift') {
    strategies.push(findSwiftColors)
  }

  if (languageId === 'csharp') {
    strategies.push(findUnityColors)
  }

  if (config.matchAnsiEscapeCodes) {
    strategies.push(findAnsiSgrColors)
  }

  return strategies
}

function selectStrategies(
  config: StrategyRegistryConfig,
  isJsonLang: boolean,
  languageId: string,
) {
  const strategies = getDirectColorStrategies(config, isJsonLang)

  // Named colors: for style languages or when explicitly enabled
  const isStyleLang = STYLE_LANGUAGES.has(languageId)

  if (enableNamedColors(config, isStyleLang, isJsonLang)) {
    strategies.push(findNamedColors)
  }

  // Bare RGB triplets
  if (enableBareRgb(isJsonLang, config, languageId)) {
    strategies.push(findRgbNoFunction)
  }

  // Bare HSL triplets
  if (enableBareHsl(isJsonLang, config, languageId)) {
    strategies.push(findHslNoFunction)
  }

  // Variable strategies: language-specific
  if (['css', 'scss'].includes(languageId)) {
    strategies.push(findCssVars)
  }

  if (languageId === 'less') {
    strategies.push(findCssVars, findLessVars)
  }

  if (languageId === 'scss') {
    strategies.push(findScssVars)
  }

  if (isStylus(languageId)) {
    strategies.push(findStylusVars)
  }

  if (languageId === 'dart') {
    strategies.push(findDartColors)
  }

  if (languageId === 'kotlin') {
    strategies.push(findComposeArgbHexColors)
  }

  return strategies
}

function isStylus(languageId: string) {
  return languageId === 'stylus' || languageId === 'styl'
}

function enableNamedColors(
  config: StrategyRegistryConfig,
  isStyleLang: boolean,
  isJsonLang: boolean,
) {
  return (
    !isJsonLang &&
    config.namedColorMatchMode !== 'never' &&
    (isStyleLang || config.matchWords)
  )
}

function enableBareHsl(
  isJsonLang: boolean,
  config: StrategyRegistryConfig,
  languageId: string,
) {
  return (
    !isJsonLang &&
    config.matchHslWithNoFunction &&
    isLanguageMatch(languageId, config.hslWithNoFunctionLanguages)
  )
}

function enableBareRgb(
  isJsonLang: boolean,
  config: StrategyRegistryConfig,
  languageId: string,
) {
  return (
    !isJsonLang &&
    config.matchRgbWithNoFunction &&
    isLanguageMatch(languageId, config.rgbWithNoFunctionLanguages)
  )
}

/**
 * Check if a language should be processed based on the languages config.
 * @param languageId - The document's language ID
 * @param languages - Array of language patterns from configuration
 * @returns Whether the language should be processed
 */
export function shouldProcessLanguage(
  languageId: string,
  languages: readonly string[],
): boolean {
  return isLanguageMatch(languageId, languages)
}
