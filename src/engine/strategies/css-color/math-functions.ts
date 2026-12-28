/**
 * Numeric result of a CSS math expression before channel-specific scaling.
 */
export interface CalculatedComponent {
  /**
   * Magnitude with angles converted to degrees and percentages expressed on the
   * 0–100 scale.
   */
  readonly value: number

  /**
   * Dimension used to validate operations and interpret the final channel.
   */
  readonly unit: 'number' | 'percentage' | 'angle'
}

/**
 * Direction used by CSS round() when selecting a multiple of the step.
 */
export type ColorRoundingStrategy = 'nearest' | 'up' | 'down' | 'to-zero'

/**
 * Trigonometric, exponential, and related CSS functions accepted in color
 * calculations.
 */
export const SCIENTIFIC_FUNCTIONS = [
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'pow',
  'sqrt',
  'hypot',
  'log',
  'exp',
] as const

/**
 * Function name supported by the scientific expression evaluator.
 */
export type ColorScientificFunction = (typeof SCIENTIFIC_FUNCTIONS)[number]

/**
 * Reject overflow before a comparison or later operation can hide it.
 */
export function createCalculatedComponent(
  value: number,
  unit: CalculatedComponent['unit'],
): CalculatedComponent | null {
  return Number.isFinite(value) ? { value, unit } : null
}

/**
 * Round on the canonical decimal grid without a lossy floating-point quotient.
 * Finite numbers need at most 17 coefficient digits and 632 scale positions,
 * keeping the integer work bounded independently of the input expression.
 */
function roundColorValue(
  value: number,
  interval: number,
  strategy: ColorRoundingStrategy,
): number | null {
  if (!Number.isFinite(value / interval)) {
    return null
  }

  const decimalValue = toDecimalCoefficient(value)
  const decimalInterval = toDecimalCoefficient(interval)
  const exponent = Math.min(decimalValue.exponent, decimalInterval.exponent)
  const dividend =
    decimalValue.coefficient * 10n ** BigInt(decimalValue.exponent - exponent)
  const divisor =
    decimalInterval.coefficient *
    10n ** BigInt(decimalInterval.exponent - exponent)

  if (dividend % divisor === 0n) {
    return value
  }

  const truncated = dividend / divisor
  const lower = dividend < 0n ? truncated - 1n : truncated
  const upper = lower + 1n
  let multiple: bigint

  switch (strategy) {
    case 'up': {
      multiple = upper
      break
    }
    case 'down': {
      multiple = lower
      break
    }
    case 'to-zero': {
      multiple = truncated
      break
    }
    case 'nearest': {
      multiple = nearestMultiple(dividend, divisor, lower, upper)
      break
    }
  }

  if (multiple === 0n) {
    return value < 0 ? -0 : 0
  }

  const result = Number(`${multiple * divisor}e${exponent}`)

  return finiteResult(result)
}

function finiteResult(result: number): number | null {
  return Number.isFinite(result) ? result : null
}

/**
 * Decompose a finite number's shortest decimal representation into integers.
 */
function toDecimalCoefficient(value: number): {
  readonly coefficient: bigint
  readonly exponent: number
} {
  const [mantissa, exponent = '0'] = value.toString().split('e')
  const fractionalDigits = mantissa.split('.')[1]?.length ?? 0

  return {
    coefficient: BigInt(mantissa.replace('.', '')),
    exponent: Number(exponent) - fractionalDigits,
  }
}

export function evaluateScientific(
  name: ColorScientificFunction,
  args: CalculatedComponent[],
): CalculatedComponent | null {
  const first = args.at(0)
  const second = args.at(1)

  if (!first) {
    return null
  }

  if (name === 'hypot' || name === 'atan2') {
    if (args.some(value => value.unit !== first.unit)) {
      return null
    }

    if (name === 'hypot') {
      // Scaling inside Math.hypot avoids overflow from squaring finite
      // operands when their vector length is still representable.
      return createCalculatedComponent(
        Math.hypot(...args.map(value => value.value)),
        first.unit,
      )
    }

    return evaluateAtan2(args, second, first)
  }

  if (isTrigonometric(name)) {
    if (args.length !== 1 || first.unit === 'percentage') {
      return null
    }

    return evaluateTrig(name, first)
  }

  return evaluateScalar(name, args, first, second)
}

function evaluateAtan2(
  args: CalculatedComponent[],
  second: CalculatedComponent | undefined,
  first: CalculatedComponent,
): CalculatedComponent | null {
  return args.length === 2 && second
    ? createCalculatedComponent(
        Math.atan2(first.value, second.value) * (180 / Math.PI),
        'angle',
      )
    : null
}

function isTrigonometric(name: string) {
  return name === 'sin' || name === 'cos' || name === 'tan'
}

export function evaluateStep(
  name: 'round' | 'mod' | 'rem',
  value: CalculatedComponent,
  step: CalculatedComponent,
  strategy: ColorRoundingStrategy,
): CalculatedComponent | null {
  const remainder = value.value % step.value

  if (name === 'rem') {
    return createCalculatedComponent(remainder, value.unit)
  }

  if (name === 'mod') {
    if (remainder === 0) {
      return createCalculatedComponent(step.value < 0 ? -0 : 0, value.unit)
    }

    const result =
      Math.sign(remainder) === Math.sign(step.value)
        ? remainder
        : remainder + step.value

    // Absorption can round an opposite-sign remainder to the excluded B
    // endpoint. Skip a result whose required open interval is unrepresentable.
    return Math.abs(result) < Math.abs(step.value)
      ? createCalculatedComponent(result, value.unit)
      : null
  }

  const rounded = roundColorValue(value.value, Math.abs(step.value), strategy)

  return rounded === null
    ? null
    : createCalculatedComponent(rounded, value.unit)
}

export function evaluateComparison(
  name: 'min' | 'max' | 'clamp',
  args: (CalculatedComponent | null)[],
): CalculatedComponent | null {
  const values = args.filter(value => value !== null)
  const first = values.at(0)

  if (!first || values.some(value => value.unit !== first.unit)) {
    return null
  }

  if (name === 'clamp') {
    if (args.length !== 3) {
      return null
    }

    const [minimum, preferred, maximum] = args

    if (!preferred) {
      return null
    }

    let value = preferred.value

    if (maximum) {
      value = Math.min(value, maximum.value)
    }

    if (minimum) {
      value = Math.max(value, minimum.value)
    }

    return {
      value,
      unit: preferred.unit,
    }
  }

  return {
    value: Math[name](...values.map(value => value.value)),
    unit: first.unit,
  }
}

function evaluateTrig(
  name: 'sin' | 'cos' | 'tan',
  first: CalculatedComponent,
): CalculatedComponent | null {
  const halfTurn = halfTurnFor(first)
  const phase = first.value % (2 * halfTurn)

  // Resolve exact quadrants in the input unit. A tiny Math.sin/cos
  // residual would otherwise become +/-1 under sign(). No epsilon is
  // used, so neighboring finite angles retain their sign and magnitude.
  if (phase % halfTurn === 0) {
    if (name === 'cos') {
      return createCalculatedComponent(phase === 0 ? 1 : -1, 'number')
    }

    return zeroAtTurn(first)
  }

  if (Math.abs(phase) === halfTurn / 2 || Math.abs(phase) === halfTurn * 1.5) {
    // Exact tangent poles have no portable finite preview.
    if (name === 'tan') {
      return null
    }

    const sine = Math.sign(phase) * (Math.abs(phase) === halfTurn / 2 ? 1 : -1)

    return createCalculatedComponent(name === 'cos' ? 0 : sine, 'number')
  }

  const radians = first.unit === 'angle' ? phase * (Math.PI / 180) : first.value

  return createCalculatedComponent(Math[name](radians), 'number')
}

function zeroAtTurn(first: CalculatedComponent): CalculatedComponent | null {
  return createCalculatedComponent(
    first.value === 0 ? first.value : 0,
    'number',
  )
}

function halfTurnFor(first: CalculatedComponent) {
  return first.unit === 'angle' ? 180 : Math.PI
}

function evaluateScalar(
  name: Exclude<
    ColorScientificFunction,
    'sin' | 'cos' | 'tan' | 'hypot' | 'atan2'
  >,
  args: CalculatedComponent[],
  first: CalculatedComponent,
  second: CalculatedComponent | undefined,
): CalculatedComponent | null {
  if (args.some(value => value.unit !== 'number')) {
    return null
  }

  if (name === 'pow') {
    return evaluatePower(args, second, first)
  }

  if (name === 'log') {
    if (invalidLogarithm(args, first, second) === true) {
      return null
    }

    return evaluateLog(first, second)
  }

  if (args.length !== 1) {
    return null
  }

  if (name === 'asin' || name === 'acos' || name === 'atan') {
    return createCalculatedComponent(
      Math[name](first.value) * (180 / Math.PI),
      'angle',
    )
  }

  return createCalculatedComponent(Math[name](first.value), 'number')
}

function evaluatePower(
  args: CalculatedComponent[],
  second: CalculatedComponent | undefined,
  first: CalculatedComponent,
): CalculatedComponent | null {
  return args.length === 2 && second
    ? createCalculatedComponent(first.value ** second.value, 'number')
    : null
}

function evaluateLog(
  first: CalculatedComponent,
  second: CalculatedComponent | undefined,
): CalculatedComponent | null {
  return createCalculatedComponent(
    first.value === 1
      ? 0
      : Math.log(first.value) / (second ? Math.log(second.value) : 1),
    'number',
  )
}

function invalidLogarithm(
  args: CalculatedComponent[],
  first: CalculatedComponent,
  second: CalculatedComponent | undefined,
) {
  return (
    args.length > 2 ||
    first.value <= 0 ||
    (second && (second.value <= 0 || second.value === 1))
  )
}

function nearestMultiple(
  dividend: bigint,
  divisor: bigint,
  lower: bigint,
  upper: bigint,
) {
  return dividend - lower * divisor < upper * divisor - dividend ? lower : upper
}
