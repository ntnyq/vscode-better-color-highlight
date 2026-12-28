import {
  type CalculatedComponent,
  createCalculatedComponent,
  type ColorScientificFunction,
  evaluateScientific,
  type ColorRoundingStrategy,
  evaluateStep,
  evaluateComparison,
  SCIENTIFIC_FUNCTIONS,
} from './math-functions'

export { type CalculatedComponent } from './math-functions'

/**
 * Evaluate bounded arithmetic with typed values, without executing source code.
 * Unsupported functions, inconsistent units, and non-finite values are
 * rejected.
 *
 * @param source - A single CSS channel expression or literal.
 * @param channels - Origin color keywords mapped to their numeric values.
 * @returns A finite result with its unit, or null for invalid or over-limit
 *   input.
 */
export function evaluateColorCalc(
  source: string,
  channels: ReadonlyMap<string, number>,
): CalculatedComponent | null {
  // Limit UTF-16 input length before allocating the token array.
  if (source.length > 4096) {
    return null
  }

  if (
    !/^(?:calc|min|max|clamp|round|mod|rem|abs|sign|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp)\(/iu.test(
      source,
    ) &&
    !/^(?:[a-z]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?(?:%|deg|grad|rad|turn)?)$/iu.test(
      source,
    )
  ) {
    return null
  }

  const tokenMatches = [
    ...source.matchAll(
      /(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?(?:%|deg|grad|rad|turn)?|[a-z][a-z0-9]*(?:-[a-z0-9]+)*|[^\s]/giu,
    ),
  ]
  const tokens = tokenMatches.map(match => match[0])

  // Dense expressions can contain many operations even within the text limit.
  if (tokens.length > 256) {
    return null
  }

  return new Calculation(source, channels, tokenMatches, tokens).evaluate()
}

class Calculation {
  private index = 0
  private readonly tokens: string[]
  private readonly source: string
  private readonly channels: ReadonlyMap<string, number>
  private readonly tokenMatches: RegExpExecArray[]
  private signedAtom(depth: number, token: string): CalculatedComponent | null {
    if (
      !/^[\d.]/u.test(this.tokens[this.index] ?? '') ||
      this.tokenMatches[this.index].index !==
        this.tokenMatches[this.index - 1].index + 1
    ) {
      return null
    }

    // A sign belongs to the numeric token; it does not add parentheses.
    const value = this.atom(depth)

    return signedValue(value, token)
  }
  private unary(
    token: 'abs' | 'sign',
    depth: number,
  ): CalculatedComponent | null {
    const value = this.sum(depth + 1)

    if (!value || this.tokens[this.index++] !== ')') {
      return null
    }

    return createCalculatedComponent(
      Math[token](value.value),
      token === 'sign' ? 'number' : value.unit,
    )
  }
  private roundingStrategy(name: string): ColorRoundingStrategy | null {
    const candidate = this.tokens[this.index]?.toLowerCase()

    if (!isRoundingStrategy(name, candidate)) {
      return 'nearest'
    }

    this.index++

    return this.tokens[this.index++] === ',' ? candidate : null
  }
  constructor(
    source: string,
    channels: ReadonlyMap<string, number>,
    tokenMatches: RegExpExecArray[],
    tokens: string[],
  ) {
    this.source = source
    this.channels = channels
    this.tokens = tokens
    this.tokenMatches = tokenMatches
  }

  private atom(depth: number): CalculatedComponent | null {
    // Bound recursive descent through nested functions and parentheses.
    if (depth > 32) {
      return null
    }

    const token = this.tokens[this.index++]?.toLowerCase()

    if (token === '+' || token === '-') {
      return this.signedAtom(depth, token)
    }

    if (token === '(') {
      const value = this.sum(depth + 1)

      return this.tokens[this.index++] === ')' ? value : null
    }

    if (isMathFunction(token)) {
      return this.callFunction(token, depth)
    }

    if (!token) {
      return null
    }

    return parseOperand(token, depth, this.channels)
  }

  private callFunction(
    token: MathFunction,
    depth: number,
  ): CalculatedComponent | null {
    if (
      this.tokenMatches[this.index]?.index !==
        this.tokenMatches[this.index - 1].index + token.length ||
      this.tokens[this.index++] !== '('
    ) {
      return null
    }

    if (isStepFunction(token)) {
      return this.stepped(token, depth + 1)
    }

    if (isUnary(token)) {
      return this.unary(token, depth)
    }

    if (isComparison(token)) {
      return this.comparison(token, depth + 1)
    }

    if (token !== 'calc') {
      return this.numericFunction(token, depth + 1)
    }

    const value = this.sum(depth + 1)

    return this.tokens[this.index++] === ')' ? value : null
  }
  private numericFunction(
    name: ColorScientificFunction,
    depth: number,
  ): CalculatedComponent | null {
    const args: CalculatedComponent[] = []

    do {
      const value = this.sum(depth)

      if (!value) {
        return null
      }

      args.push(value)

      if (this.tokens[this.index] !== ',') {
        break
      }

      this.index++
    } while (this.index < this.tokens.length)

    if (this.tokens[this.index++] !== ')') {
      return null
    }

    return evaluateScientific(name, args)
  }

  private stepped(
    name: 'round' | 'mod' | 'rem',
    depth: number,
  ): CalculatedComponent | null {
    const strategy = this.roundingStrategy(name)

    if (!strategy) {
      return null
    }

    const value = this.sum(depth)

    if (!value) {
      return null
    }

    let step: CalculatedComponent | null = { value: 1, unit: 'number' }

    if (this.tokens[this.index] === ',') {
      this.index++
      step = this.sum(depth)
    } else if (requiresStep(name, value)) {
      return null
    }

    if (
      this.tokens[this.index++] !== ')' ||
      !step ||
      step.unit !== value.unit ||
      step.value === 0
    ) {
      return null
    }

    return evaluateStep(name, value, step, strategy)
  }

  private comparison(
    name: 'min' | 'max' | 'clamp',
    depth: number,
  ): CalculatedComponent | null {
    // Null represents an unbounded clamp side, never an invalid calculation.
    const args: (CalculatedComponent | null)[] = []

    do {
      if (
        name === 'clamp' &&
        (args.length === 0 || args.length === 2) &&
        this.tokens[this.index]?.toLowerCase() === 'none'
      ) {
        args.push(null)
        this.index++
      } else {
        const value = this.sum(depth)

        if (!value) {
          return null
        }

        args.push(value)
      }

      if (this.tokens[this.index] !== ',') {
        break
      }

      this.index++
    } while (this.index < this.tokens.length)

    if (this.tokens[this.index++] !== ')') {
      return null
    }

    return evaluateComparison(name, args)
  }

  private product(depth: number): CalculatedComponent | null {
    let left = this.atom(depth)

    while (
      left &&
      (this.tokens[this.index] === '*' || this.tokens[this.index] === '/')
    ) {
      const operator = this.tokens[this.index++]
      const right = this.atom(depth)

      if (!right) {
        return null
      }

      if (operator === '*') {
        if (left.unit !== 'number' && right.unit !== 'number') {
          return null
        }

        left = createCalculatedComponent(
          left.value * right.value,
          left.unit === 'number' ? right.unit : left.unit,
        )
      } else {
        if (invalidDivisor(right)) {
          return null
        }

        left = createCalculatedComponent(left.value / right.value, left.unit)
      }
    }

    return left
  }

  private sum(depth: number): CalculatedComponent | null {
    let left = this.product(depth)

    while (
      left &&
      (this.tokens[this.index] === '+' || this.tokens[this.index] === '-')
    ) {
      const offset = this.tokenMatches[this.index].index

      if (
        !/\s/u.test(this.source[offset - 1] ?? '') ||
        !/\s/u.test(this.source[offset + 1] ?? '')
      ) {
        return null
      }

      const operator = this.tokens[this.index++]
      const right = this.product(depth)

      if (!right || left.unit !== right.unit) {
        return null
      }

      left = createCalculatedComponent(
        left.value + right.value * operatorSign(operator),
        left.unit,
      )
    }

    return left
  }

  evaluate() {
    const result = this.atom(0)

    return this.index === this.tokens.length &&
      result &&
      Number.isFinite(result.value)
      ? result
      : null
  }
}

function requiresStep(name: string, value: CalculatedComponent) {
  return name !== 'round' || value.unit !== 'number'
}

function isUnary(token: string) {
  return token === 'abs' || token === 'sign'
}

function isComparison(token: string) {
  return token === 'min' || token === 'max' || token === 'clamp'
}

function isStepFunction(token: string) {
  return token === 'round' || token === 'mod' || token === 'rem'
}

function signedValue(
  value: CalculatedComponent | null,
  token: string,
): CalculatedComponent | null {
  return value
    ? createCalculatedComponent(
        value.value * (token === '-' ? -1 : 1),
        value.unit,
      )
    : null
}

function isRoundingStrategy(
  name: string,
  candidate: string,
): candidate is ColorRoundingStrategy {
  return (
    name === 'round' &&
    (candidate === 'nearest' ||
      candidate === 'up' ||
      candidate === 'down' ||
      candidate === 'to-zero')
  )
}

function invalidDivisor(right: CalculatedComponent) {
  return right.value === 0 || right.unit !== 'number'
}

function operatorSign(operator: string) {
  return operator === '-' ? -1 : 1
}

function parseOperand(
  token: string,
  depth: number,
  channels: ReadonlyMap<string, number>,
): CalculatedComponent | null {
  if (token === 'pi' || token === 'e') {
    // CSS constants are only keywords within a calculation, never bare
    // color components (including in relative colors).
    return parseConstant(depth, token)
  }

  const channel = channels.get(token)

  if (channel !== undefined) {
    return createCalculatedComponent(channel, 'number')
  }

  const match = token.match(
    /^(?<value>(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(?<unit>%|deg|grad|rad|turn)?$/u,
  )

  if (!match?.groups) {
    return null
  }

  const value = Number(match.groups.value)
  const unit = match.groups.unit

  if (unit === '%') {
    return createCalculatedComponent(value, 'percentage')
  }

  if (unit) {
    return createCalculatedComponent(
      value * ({ turn: 360, grad: 0.9, rad: 180 / Math.PI, deg: 1 }[unit] ?? 1),
      'angle',
    )
  }

  return createCalculatedComponent(value, 'number')
}

const MATH_FUNCTIONS = [
  'calc',
  'min',
  'max',
  'clamp',
  'round',
  'mod',
  'rem',
  'abs',
  'sign',
  ...SCIENTIFIC_FUNCTIONS,
] as const

type MathFunction = (typeof MATH_FUNCTIONS)[number]

function parseConstant(
  depth: number,
  token: string,
): CalculatedComponent | null {
  return depth > 0
    ? createCalculatedComponent(token === 'pi' ? Math.PI : Math.E, 'number')
    : null
}

function isMathFunction(token: string): token is MathFunction {
  return MATH_FUNCTIONS.some(name => name === token)
}
