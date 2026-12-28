import { hexARGBToRgb, rgbString } from '../../shared/color'
import {
  parseResolvedColor,
  type RgbaColor,
} from '../../shared/color/presentation'
import { isNonEmptyString } from '../../shared/guards'
import type { ColorMatch, StrategyContext } from '../detection'
import {
  androidComponents,
  pickerValues,
  resolveComposeColorSpace,
} from './android-color-spaces'
import {
  bindStaticArguments,
  formatNativeNumber,
  parseNativeNumber,
  parseStaticCall,
  rewriteStaticArguments,
  scanStaticCalls,
  type NativeColor,
  type StaticArgument,
  type StaticCall,
} from './shared/static-call'

/**
 * Candidate Android and Compose Color calls, including qualified names.
 */
const ANDROID_CALL =
  /(?:androidx\.compose\.ui\.graphics\.|android\.graphics\.)?Color(?:\.(?:hsl|hsv|rgb|argb|parseColor))?\s*\(/gu

/**
 * Floating-point tolerance on the byte scale for detecting alpha-only picker
 * edits.
 */
const PICKER_CHANNEL_EPSILON = Number.EPSILON * 255

/**
 * Detect literal Compose constructors and Android framework color factories.
 *
 * @param text - Kotlin or Java source to scan.
 * @param context - Language settings used to select comment syntax.
 * @returns Editable native color calls with fully resolved arguments.
 */
export function findAndroidColors(
  text: string,
  context?: StrategyContext,
): ColorMatch[] {
  if (
    context &&
    context.languageId !== 'kotlin' &&
    context.languageId !== 'java'
  ) {
    return []
  }

  return scanStaticCalls(text, ANDROID_CALL, {
    nestedBlockComments: context?.languageId !== 'java',
  }).flatMap(candidate => {
    const parsed = parseAndroidColor(
      candidate.source,
      context?.languageId ?? 'kotlin',
    )

    if (!parsed) {
      return []
    }

    const { r, g, b, a } = parsed.color

    return [
      {
        start: candidate.start,
        end: candidate.end,
        color: rgbString(r, g, b, a),
        editMode: 'source',
        sourceKind: 'android-color',
      },
    ]
  })
}

/**
 * Parse only explicit numeric overloads; never execute project expressions.
 *
 * @param source - Complete color constructor or factory call.
 * @param languageId - Kotlin by default, with nested block comments disabled
 *   for Java.
 * @returns Channels and source formatters, or null for an unsupported call.
 */
export function parseAndroidColor(
  source: string,
  languageId = 'kotlin',
): NativeColor | null {
  const call = parseStaticCall(source, {
    nestedBlockComments: languageId === 'kotlin',
  })

  if (
    !call ||
    !/^(?:(?:androidx\.compose\.ui\.graphics|android\.graphics)\.)?Color(?:\.(?:hsl|hsv|rgb|argb|parseColor))?$/u.test(
      call.name,
    ) ||
    call.args.some(arg => arg.separator === ':')
  ) {
    return null
  }

  const syntax = androidMethod(call, languageId)

  if (!syntax) {
    return null
  }

  const { method, isCompose } = syntax

  if (method === 'parseColor') {
    return parseAndroidHexCall(call, languageId)
  }

  const options = parseAndroidComponents(call, method, isCompose)

  if (!options) {
    return null
  }

  return createAndroidColor(call, languageId, options)
}

/**
 * Keep generated edits within the same literal-call bounds as detected input.
 */
function rewriteAndroidArguments(
  call: StaticCall,
  values: ReadonlyMap<StaticArgument, string>,
  languageId: string,
  append?: string,
): string | null {
  const result = rewriteStaticArguments(call, values, append)

  return parseStaticCall(result, {
    nestedBlockComments: languageId === 'kotlin',
  })
    ? result
    : null
}

/**
 * Validate numeric overloads independently of optional color-space arguments.
 */
function parseAndroidNumbers(
  args: ReadonlyMap<string, StaticArgument>,
  isHue: boolean,
  hasExplicitSpace: boolean,
) {
  const values = new Map<string, number>()
  const floatArguments = [...args.values()].map(arg => /[fF]$/u.test(arg.value))
  const isFloat = isHue || floatArguments.some(Boolean)

  if (invalidAndroidArguments(isFloat, floatArguments, hasExplicitSpace)) {
    return null
  }

  if (!isFloat && [...args.values()].some(arg => !/^\d+$/u.test(arg.value))) {
    return null
  }

  for (const [name, arg] of args) {
    const value = parseNativeNumber(arg.value)
    const max = androidMaximum(name, isFloat, isHue)

    if (value === null || value < 0 || value > max) {
      return null
    }

    values.set(name, value)
  }

  return {
    isFloat,
    values,
  }
}

function invalidAndroidArguments(
  isFloat: boolean,
  floatArguments: boolean[],
  hasExplicitSpace: boolean,
) {
  return (
    (isFloat && !floatArguments.every(Boolean)) ||
    (hasExplicitSpace && !isFloat)
  )
}

/**
 * Keep Android parseColor strings in their documented alpha-first byte order.
 */
function parseAndroidHexCall(
  call: StaticCall,
  languageId: string,
): NativeColor | null {
  const arg = call.args[0]

  if (
    call.args.length !== 1 ||
    !/^"#[\da-f]{6}(?:[\da-f]{2})?"$/iu.test(arg.value)
  ) {
    return null
  }

  const value = hexARGBToRgb(arg.value.slice(1, -1))

  if (!value) {
    return null
  }

  return {
    color: { ...value, a: value.a ?? 1 },
    format(color) {
      const channels = [color.r, color.g, color.b]

      if (color.a < 1 || arg.value.length === 11) {
        channels.unshift(color.a * 255)
      }

      let hex = channels
        .map(channel => Math.round(channel).toString(16).padStart(2, '0'))
        .join('')

      if (/[A-F]/u.test(arg.value) && !/[a-f]/u.test(arg.value)) {
        hex = hex.toUpperCase()
      }

      return rewriteAndroidArguments(
        call,
        new Map([[arg, `"#${hex}"`]]),
        languageId,
      )
    },
  }
}

function androidParameters(method: string | undefined, isCompose: boolean) {
  const isHue = method === 'hsl' || method === 'hsv'
  let names = ['red', 'green', 'blue', 'alpha']

  if (method === 'argb') {
    names = ['alpha', 'red', 'green', 'blue']
  }

  if (isHue) {
    names = [
      'hue',
      'saturation',
      method === 'hsl' ? 'lightness' : 'value',
      'alpha',
    ]
  }

  if (isCompose) {
    names.push('colorSpace')
  }

  return {
    isHue,
    names,
  }
}

function androidMethod(call: StaticCall, languageId: string) {
  const method = call.name.split('.').at(-1)
  const isCompose = method === 'Color' || method === 'hsl' || method === 'hsv'

  if (
    (isCompose &&
      (languageId !== 'kotlin' || call.name.startsWith('android.graphics.'))) ||
    (!isCompose && call.name.startsWith('androidx.'))
  ) {
    return null
  }

  if (!isCompose && call.args.some(arg => isNonEmptyString(arg.name))) {
    return null
  }

  return {
    method,
    isCompose,
  }
}

function bindColorArguments(
  call: StaticCall,
  names: string[],
  method: string | undefined,
) {
  const args = bindStaticArguments(call, names)

  if (!args || (method === 'rgb' && args.has('alpha'))) {
    return null
  }

  const required = method === 'argb' ? names : names.slice(0, 3)

  if (required.some(name => !args.has(name))) {
    return null
  }

  return args
}

function matchesPreview(next: RgbaColor, preview: RgbaColor) {
  return (['r', 'g', 'b'] as const).every(
    channel =>
      Math.abs(next[channel] - preview[channel]) <= PICKER_CHANNEL_EPSILON,
  )
}

function createAndroidColor(
  call: StaticCall,
  languageId: string,
  options: NonNullable<ReturnType<typeof parseAndroidComponents>>,
): NativeColor {
  const { isFloat, spaceArg, color, space, scale, method, numericArgs } =
    options
  const { appendAlpha, formatAlpha, preview } = alphaFormatters(
    call,
    languageId,
    options,
  )

  return {
    color,
    formatAlpha: spaceArg ? formatAlpha : undefined,
    format(next) {
      // Compare the actual picker preview, including clipping/rounding. Only
      // tolerate normalization round-trip noise, not a visible color change.
      if (preview && matchesPreview(next, preview)) {
        return next.a === preview.a ? call.source : formatAlpha(next.a)
      }

      const nextValues = pickerValues(next, space, scale, method)
      const replacements = new Map<StaticArgument, string>()

      for (const [name, arg] of numericArgs) {
        replacements.set(
          arg,
          formatNativeNumber(
            isFloat ? nextValues[name] : Math.round(nextValues[name]),
            arg.value,
          ),
        )
      }

      if (method === 'rgb' && next.a < 1) {
        const alphaArgument = formatNativeNumber(
          isFloat ? next.a : Math.round(next.a * scale),
          call.args[0].value,
        )
        // Insert alpha before the original argument text so comments stay
        // attached to their channels and existing numeric suffixes survive.
        const replacement = rewriteStaticArguments(call, replacements).replace(
          /\.rgb(?<opening>\s*\()/u,
          `.argb$<opening>${alphaArgument}, `,
        )

        return parseStaticCall(replacement, {
          nestedBlockComments: languageId === 'kotlin',
        })
          ? replacement
          : null
      }

      return rewriteAndroidArguments(
        call,
        replacements,
        languageId,
        appendAlpha(next.a),
      )
    },
  }
}

function parseAndroidComponents(
  call: StaticCall,
  method: string | undefined,
  isCompose: boolean,
) {
  const { isHue, names } = androidParameters(method, isCompose)
  const args = bindColorArguments(call, names, method)

  if (!args) {
    return null
  }

  const spaceArg = args.get('colorSpace')
  const space = spaceArg ? resolveComposeColorSpace(spaceArg.value) : 'srgb'

  if (!space) {
    return null
  }

  const numericArgs = new Map(
    [...args].filter(([name]) => name !== 'colorSpace'),
  )
  const numbers = parseAndroidNumbers(numericArgs, isHue, Boolean(spaceArg))

  if (!numbers) {
    return null
  }

  const { isFloat, values } = numbers
  const scale = isFloat ? 1 : 255
  const alpha = (values.get('alpha') ?? scale) / scale
  const color = androidComponents(values, space, {
    isHue,
    method,
    alpha,
    scale,
  })

  return {
    args,
    isFloat,
    alpha,
    spaceArg,
    color,
    space,
    scale,
    method,
    numericArgs,
  }
}

function androidMaximum(name: string, isFloat: boolean, isHue: boolean) {
  if (isHue && name === 'hue') {
    return 360
  }

  return isFloat ? 1 : 255
}

function alphaFormatters(
  call: StaticCall,
  languageId: string,
  options: NonNullable<ReturnType<typeof parseAndroidComponents>>,
) {
  const { args, isFloat, alpha, spaceArg, color } = options
  const appendAlpha = (nextAlpha: number) =>
    !args.has('alpha') && nextAlpha < 1
      ? `${call.args.some(arg => isNonEmptyString(arg.name)) ? 'alpha = ' : ''}${formatNativeNumber(isFloat ? nextAlpha : Math.round(nextAlpha * 255), isFloat ? 'f' : '')}`
      : undefined
  const alphaArg = args.get('alpha')
  const formatAlpha = (nextAlpha: number) =>
    nextAlpha === alpha
      ? call.source
      : rewriteAndroidArguments(
          call,
          alphaArg
            ? new Map([
                [alphaArg, formatNativeNumber(nextAlpha, alphaArg.value)],
              ])
            : new Map(),
          languageId,
          appendAlpha(nextAlpha),
        )
  const preview = spaceArg
    ? parseResolvedColor(rgbString(color.r, color.g, color.b, color.a))
    : null

  return {
    appendAlpha,
    formatAlpha,
    preview,
  }
}
