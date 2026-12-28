import { isNonEmptyString } from '../../../shared/guards'
import type { AnsiPaletteOverrides } from '../../detection'
import { resolveAnsiPaletteColor } from './palette'
import type { RgbChannels } from './palette'

/**
 * Terminal color channel affected by an SGR operation.
 */
type ColorRole = 'background' | 'foreground'

/**
 * One decoded color change in a list of SGR parameters.
 */
interface ColorOperation {
  /**
   * Resolved RGB bytes after applying any palette override.
   */
  readonly color: RgbChannels

  /**
   * Semicolon-delimited fields to advance past, including the operation code.
   */
  readonly consumedParameterCount: number

  /**
   * Whether this change sets the foreground or background.
   */
  readonly role: ColorRole
}

/**
 * Resolve the preview color represented by one SGR parameter list.
 *
 * @param parameters - Text between the opening bracket and the final m.
 * @param palette - Optional overrides for the base ANSI colors.
 * @returns The active background, then foreground, or null if both are unset.
 */
export function resolveAnsiSgrColor(
  parameters: string,
  palette?: AnsiPaletteOverrides,
): RgbChannels | null {
  const {
    background,
    foreground,
  }: { background: RgbChannels | null; foreground: RgbChannels | null } =
    resolveParameters(parameters, palette)

  return background ?? foreground
}

function resolveParameters(
  parameters: string,
  palette: AnsiPaletteOverrides | undefined,
) {
  const parameterValues = parameters.split(';')
  const colors: Record<ColorRole, RgbChannels | null> = {
    foreground: null,
    background: null,
  }

  for (let index = 0; index < parameterValues.length; index++) {
    const parameter = parameterValues[index]

    if (parameter.includes(':')) {
      const operation = parseColonColorOperation(parameter, palette)

      if (!operation) {
        continue
      }

      colors[operation.role] = operation.color

      continue
    }

    if (Number(parameter) === 0) {
      colors.foreground = null
      colors.background = null
      continue
    }

    if (Number(parameter) === 39) {
      colors.foreground = null
      continue
    }

    if (Number(parameter) === 49) {
      colors.background = null
      continue
    }

    const operation = parseSemicolonColorOperation(
      parameterValues,
      index,
      palette,
    )

    if (!operation) {
      // Skip the entire malformed color so its channels cannot become SGR codes.
      index += getExtendedParameterCount(parameterValues, index) - 1
      continue
    }

    colors[operation.role] = operation.color

    index += operation.consumedParameterCount - 1
  }

  return colors
}

/**
 * Count parameters consumed by an extended SGR color operation.
 */
function getExtendedParameterCount(
  parameters: readonly string[],
  index: number,
): number {
  if (!getExtendedColorRole(Number(parameters[index]))) {
    return 1
  }

  const mode = parseRequiredParameter(parameters[index + 1])

  if (mode === 5) {
    return 3
  }

  if (mode === 2) {
    return 5
  }

  return 1
}

/**
 * Parse a colon-separated indexed or true-color SGR operation.
 */
function parseColonColorOperation(
  parameter: string,
  palette?: AnsiPaletteOverrides,
): ColorOperation | null {
  const values = parameter.split(':')
  const role = getExtendedColorRole(parseRequiredParameter(values[0]))
  const mode = parseRequiredParameter(values[1])

  if (!role) {
    return null
  }

  if (mode === 5 && values.length === 3) {
    const color = resolveAnsiPaletteColor(
      parseRequiredParameter(values[2]),
      palette,
    )

    return color ? { color, consumedParameterCount: 1, role } : null
  }

  if (mode !== 2 || values.length !== 6) {
    return null
  }

  const color = toRgbChannels(values.slice(3).map(parseRequiredParameter))

  return color ? { color, consumedParameterCount: 1, role } : null
}

/**
 * Parse a semicolon-separated basic, indexed, or true-color SGR operation.
 */
function parseSemicolonColorOperation(
  parameters: readonly string[],
  index: number,
  palette?: AnsiPaletteOverrides,
): ColorOperation | null {
  const value = Number(parameters[index])
  const basicOperation = parseBasicColorOperation(value, palette)

  if (basicOperation) {
    return basicOperation
  }

  const role = getExtendedColorRole(value)

  if (!role) {
    return null
  }

  const mode = parseRequiredParameter(parameters[index + 1])

  if (mode === 5) {
    const color = resolveAnsiPaletteColor(
      parseRequiredParameter(parameters[index + 2]),
      palette,
    )

    return color ? { color, consumedParameterCount: 3, role } : null
  }

  if (mode !== 2) {
    return null
  }

  const color = toRgbChannels(
    parameters.slice(index + 2, index + 5).map(parseRequiredParameter),
  )

  return color ? { color, consumedParameterCount: 5, role } : null
}

/**
 * Resolve a basic SGR color code through the configured palette.
 */
function parseBasicColorOperation(
  value: number,
  palette?: AnsiPaletteOverrides,
): ColorOperation | null {
  const resolved = resolveBasicColor(value)

  if (!resolved) {
    return null
  }

  const color = resolveAnsiPaletteColor(resolved.paletteIndex, palette)

  return color
    ? {
        color,
        consumedParameterCount: 1,
        role: resolved.role,
      }
    : null
}

/**
 * Map a basic SGR code to its palette index and foreground/background role.
 */
function resolveBasicColor(
  value: number,
): { readonly paletteIndex: number; readonly role: ColorRole } | null {
  if (value >= 30 && value <= 37) {
    return {
      paletteIndex: value - 30,
      role: 'foreground',
    }
  }

  if (value >= 40 && value <= 47) {
    return {
      paletteIndex: value - 40,
      role: 'background',
    }
  }

  // Bright foregrounds start at 90 and backgrounds at 100, both at index 8.
  if (value >= 90 && value <= 97) {
    return {
      paletteIndex: value - 82,
      role: 'foreground',
    }
  }

  if (value >= 100 && value <= 107) {
    return {
      paletteIndex: value - 92,
      role: 'background',
    }
  }

  return null
}

/**
 * Identify the foreground or background role of an extended SGR code.
 */
function getExtendedColorRole(value: number): ColorRole | null {
  if (value === 38) {
    return 'foreground'
  }

  if (value === 48) {
    return 'background'
  }

  return null
}

/**
 * Validate and return exactly three RGB byte channels.
 */
function toRgbChannels(values: readonly number[]): RgbChannels | null {
  if (values.length !== 3 || !values.every(isByte)) {
    return null
  }

  return [values[0], values[1], values[2]]
}

/**
 * Check whether a number is an integer in the byte range.
 */
function isByte(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 255
}

/**
 * Parse a required unsigned integer parameter, returning NaN if invalid.
 */
function parseRequiredParameter(value: string | undefined): number {
  return isNonEmptyString(value) && /^\d+$/u.test(value)
    ? Number(value)
    : Number.NaN
}
