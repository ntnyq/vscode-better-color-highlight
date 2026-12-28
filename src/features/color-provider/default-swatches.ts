import { Color, ColorInformation, Range, type TextDocument } from 'vscode'
import { hexToRgb, hslToRgb } from '../../shared/color/convert'
import { MAX_DOCUMENT_COLOR_COUNT } from './native-matches'

type Mode = 'auto' | 'always' | 'never'

/** The built-in worker handles simple CSS literals, not all extension syntax. */
function functionalColor(source: string) {
  const open = source.indexOf('(')
  const name = source.slice(0, open)
  const body = source
    .slice(open + 1, -1)
    .trim()
    .replaceAll(/\s+/gu, ' ')
  const alpha = name.endsWith('a')
  const parts = body.split(/ ?[,/] ?| /u, 5)

  if (parts.length !== (alpha ? 4 : 3) || parts.includes('')) {
    return null
  }

  // Slash is a separator for the final alpha channel only.
  if (body.includes('/') && !(alpha && /^[^/]+\/ ?[\d.]+$/u.test(body))) {
    return null
  }

  const a = alpha ? parseAlpha(name, parts[3]) : 1

  if (!Number.isFinite(a)) {
    return null
  }

  const channels = parts.slice(0, 3)

  return name.startsWith('rgb')
    ? rgbChannels(channels, a)
    : hslChannels(channels, a)
}

// The editor worker accepts 1.0 for HSLA but not RGBA.
function parseAlpha(name: string, value: string) {
  if (
    /^(?:0?\.\d+|[01]\.?)$/u.test(value) ||
    (name === 'hsla' && /^1\.0+$/u.test(value))
  ) {
    return Number(value)
  }

  return Number.NaN
}

function rgbChannels(channels: string[], a: number) {
  if (
    !channels.every(
      value => /^(?:0|[1-9]\d{0,2})$/u.test(value) && Number(value) <= 255,
    )
  ) {
    return null
  }

  const [r, g, b] = channels.map(Number)

  return {
    r,
    g,
    b,
    a,
  }
}

function hslChannels(channels: string[], a: number) {
  const [h, s, l] = channels.map(value => Number(value.replace(/%$/u, '')))

  if (
    !/^(?:[1-9]?\d|[1-3]\d{2})(?:\.\d+)?$/u.test(channels[0]) ||
    !channels
      .slice(1)
      .every(value => /^(?:100(?:\.0+)?|\d{1,2}(?:\.\d*)?)%$/u.test(value)) ||
    !(Math.trunc(h) <= 360 && s <= 100 && l <= 100)
  ) {
    return null
  }

  // VS Code quantizes hue to degrees and saturation/lightness to thousandths.
  const [r, g, b] = hslToRgb(
    Math.trunc(h),
    Math.round((s / 100) * 1000) / 1000,
    Math.round((l / 100) * 1000) / 1000,
  )

  return {
    r,
    g,
    b,
    a,
  }
}

/** @yields {object} Worker-compatible literals in source order, without a picker cap. */
function* literals(text: string, offset = 0) {
  const literal =
    /(?<![^\s'"])#[\da-fA-F]{3,8}(?=[\s'";,)]|$)|\b(?:rgba?|hsla?)\((?:[\d,.%/]|[^\S\r\n])*\)/gu

  literal.lastIndex = offset

  for (const match of text.matchAll(literal)) {
    const [source] = match
    const rgb = source.startsWith('#')
      ? hexToRgb(source)
      : functionalColor(source)

    yield { start: match.index, end: match.index + source.length, rgb }
  }
}

function defaultRanges(doc: TextDocument, limit: number) {
  const colors: ColorInformation[] = []

  for (const { start, end, rgb } of literals(doc.getText())) {
    if (!rgb) {
      continue
    }

    const range = new Range(doc.positionAt(start), doc.positionAt(end))

    colors.push(
      new ColorInformation(
        range,
        new Color(rgb.r / 255, rgb.g / 255, rgb.b / 255, rgb.a ?? 1),
      ),
    )

    if (colors.length >= limit) {
      break
    }
  }

  return colors
}

interface ExpectedColor {
  line: number
  column: number
  length: number
  rgb: ReturnType<typeof hexToRgb>
}

// Cache the prefix in editor coordinates. Restart the uncached tail at the
// original offset so lookbehind still sees the preceding text.
function expectedColors(doc: TextDocument) {
  let version = -1
  let offset = 0
  let complete = false
  const cached: ExpectedColor[] = []

  /** @yields {object} Built-in colors in source order for the current version. */
  return function* read() {
    if (version !== doc.version) {
      version = doc.version
      cached.length = 0
      offset = 0
      complete = false
    }

    yield* cached

    if (complete) {
      return
    }

    let overflow = false

    for (const { start, end, rgb } of literals(doc.getText(), offset)) {
      const { line, character } = doc.positionAt(start)
      const item = { line, column: character, length: end - start, rgb }

      if (cached.length < MAX_DOCUMENT_COLOR_COUNT) {
        cached.push(item)
        offset = end
      } else {
        overflow = true
      }

      yield item
    }

    complete = !overflow
  }
}

function samePosition(item: ColorInformation, expected: ExpectedColor) {
  const { start, end } = item.range

  return (
    start.line === expected.line &&
    end.line === expected.line &&
    start.character === expected.column &&
    end.character === expected.column + expected.length
  )
}

// In auto, a strict subset is evidence of a third-party provider. Keep it.
// A channel mismatch at an otherwise complete set of positions affects only
// that position. In always, preserve the independent providers after the prefix.
function withoutDefaults(
  read: ReturnType<typeof expectedColors>,
  host: ColorInformation[],
  auto: boolean,
) {
  if (host.length === 0) {
    return host
  }

  let index = 0
  const external: ColorInformation[] = []

  for (const expected of read()) {
    const item = host.at(index)

    // A host version may recognize a function whose channels we cannot
    // reproduce. Preserve that entry alone, without shifting later ranges.
    if (!item || !samePosition(item, expected)) {
      if (!expected.rgb) {
        continue
      }

      if (auto) {
        return host
      }

      break
    }

    if (!sameColor(item.color, expected.rgb)) {
      external.push(item)
    }

    index++
  }

  if (auto && index !== host.length) {
    return host
  }

  return [...external, ...host.slice(index)]
}

function sameColor(color: Color, rgb: ExpectedColor['rgb']) {
  return (
    rgb !== null &&
    color.red === rgb.r / 255 &&
    color.green === rgb.g / 255 &&
    color.blue === rgb.b / 255 &&
    Math.abs(color.alpha - (rgb.a ?? 1)) < 0.001
  )
}

/** Only the editor honors language overrides. Never infer fallback coverage
 * from an empty response: even an empty third-party provider suppresses auto.
 */
export function createSwatchAdjustment(
  doc: TextDocument,
  resource: Mode,
  language: Mode,
  limit: number,
) {
  if (resource === language || (resource === 'never' && language === 'auto')) {
    return null
  }

  const read = expectedColors(doc)

  if (language === 'always') {
    return includeDefaults(doc, resource, limit, read)
  }

  return (host: ColorInformation[], picker: boolean) => {
    if (resource === 'auto' && picker) {
      return host
    }

    // With always -> auto an empty provider and no provider produce
    // identical host results. Keep dots when fallback coverage is uncertain.
    return withoutDefaults(read, host, resource === 'auto')
  }
}

function includeDefaults(
  doc: TextDocument,
  resource: Mode,
  limit: number,
  read: ReturnType<typeof expectedColors>,
) {
  let version = -1
  let size = 0
  let defaults: ColorInformation[] = []

  return (host: ColorInformation[], picker: boolean) => {
    // Only visible slots are needed for dots. The picker also reconciles
    // off-screen entries, up to its own contribution limit.
    const count = picker ? Math.max(limit, MAX_DOCUMENT_COLOR_COUNT) : limit

    if (version !== doc.version || size !== count) {
      defaults = defaultRanges(doc, count)
      version = doc.version
      size = count
    }

    if (!picker && defaults.length >= limit) {
      return defaults
    }

    const external =
      resource === 'auto' && !picker ? withoutDefaults(read, host, true) : host

    return [...defaults, ...external]
  }
}
