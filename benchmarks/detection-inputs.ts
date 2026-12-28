import { collectCssVarDeclarations } from '../src/engine/strategies/css-vars/parser'

export const literalCss = Array.from(
  { length: 400 },
  (_, index) =>
    `.item-${index} { color: #ff0000; background: oklch(70% 0.2 40); }`,
).join('\n')

export const tailwindMarkup = Array.from(
  { length: 500 },
  () =>
    '<div class="tw:hover:bg-mauve-500! text-[oklch(70%_0.2_40)] fill-(--color-brand) border-[#50d71e]/50"></div>',
).join('\n')

export const adversarialTailwind = `${'variant:'.repeat(10_000)}${'['.repeat(10_000)}x`

export const tailwindMarkupDecoys =
  '<div data-template="<style>@theme { --color-x: red; }</style>"></div>'.repeat(
    5000,
  )

const variableCss = Array.from(
  { length: 100 },
  (_, index) =>
    `:root { --color-${index}: #${index.toString(16).padStart(6, '0')}; }`,
).join('\n')

export const variableUsages = Array.from(
  { length: 100 },
  (_, index) => `.item-${index} { color: var(--color-${index}); }`,
).join('\n')

export const declarations = collectCssVarDeclarations(variableCss, {
  trustedSelectors: [':root'],
})

export const nestedExpression = `${'rgb(from '.repeat(24)}color-mix(in srgb, red, blue)${' calc(r * .9) g b)'.repeat(24)}`

export const malformedExpression = `${'rgb(from '.repeat(10_000)}red`

export const comparisonColors = Array.from(
  { length: 400 },
  (_, index) =>
    `.math-${index} { color: oklch(from oklch(.65 .2 30 / .8) clamp(.2, l, .8) min(c * .9, .15) calc(h + max(15, 30))); background: alpha(from red / min(alpha, clamp(0, .5, 1))); }`,
).join('\n')

const oversizedComparison = `min(${'1,'.repeat(130)}1)`

const deepComparison = `${'min('.repeat(40)}r${', 1)'.repeat(40)}`

const longComparison = `max(${' '.repeat(4096)}r, 0)`

export const malformedComparisons = Array.from(
  { length: 100 },
  () =>
    `rgb(from red ${oversizedComparison} g b); rgb(from red ${deepComparison} g b); rgb(from red ${longComparison} g b);`,
).join('\n')

export const unclosedComparisons = `rgb(from red ${'min('.repeat(10_000)}r; alpha(from blue / max(.2, .5))`

export const absoluteMathColors = Array.from(
  { length: 400 },
  (_, index) =>
    `.absolute-${index} { color: rgb(min(255, 128) calc(32 * 2) 0 / clamp(0, .5, 1)); background: hsl(calc(60 + 60), min(100%, 80%), 50%, calc(1 / 2)); border-color: color-mix(in srgb, color(srgb max(.2, .5) 0 0), oklch(clamp(.2, .65, .8) .2 30)); }`,
).join('\n')

export const malformedAbsoluteMath = Array.from(
  { length: 100 },
  () =>
    `rgb(${oversizedComparison} 0 0); hsl(${'min('.repeat(40)}60${', 1)'.repeat(40)} 100% 50%); color(srgb max(${' '.repeat(4096)}.5, 0) 0 0);`,
).join('\n')

export const unclosedAbsoluteMath = `rgb(${'min('.repeat(10_000)}1; rgb(max(64, 128) 0 0 / .5)`

export const excessAbsoluteArguments = `rgb(${'1 '.repeat(10_000)}); hsl(${'1%,'.repeat(10_000)}); rgb(min(64, 128) 0 0)`

export const steppedMathColors = Array.from(
  { length: 400 },
  (_, index) =>
    `.stepped-${index} { color: rgb(round(127.5) mod(-10, 5) rem(21, 5)); background: color-mix(in srgb, red round(49%, 10%), blue calc(50%)); }`,
).join('\n')

export const malformedSteppedMath = Array.from(
  { length: 100 },
  () =>
    `rgb(round(1, 0) 0 0); color-mix(in srgb, red ${oversizedComparison}, blue); rgb(${'round('.repeat(40)}1${', 2)'.repeat(40)} 0 0);`,
).join('\n')

export const unclosedSteppedMath = `color-mix(in srgb, red ${'round('.repeat(10_000)}1; rgb(round(127.5) 0 0)`

export const signMathColors = Array.from(
  { length: 400 },
  (_, index) =>
    `.sign-${index} { color: rgb(abs(-128) calc(sign(-1%) * -64) 0 / abs(-.5)); background: color-mix(in srgb, red abs(-25%), blue calc(sign(1deg) * 75%)); }`,
).join('\n')

export const malformedSignMath = Array.from(
  { length: 100 },
  () =>
    `rgb(abs(1, 2) 0 0); rgb(sign(${oversizedComparison}) 0 0); rgb(${'abs(sign('.repeat(17)}1${'))'.repeat(17)} 0 0);`,
).join('\n')

export const unclosedSignMath = `rgb(${'abs(sign('.repeat(10_000)}1; rgb(abs(-128) 0 0)`

export const scientificMathColors = Array.from(
  { length: 400 },
  (_, index) =>
    `.scientific-${index} { color: rgb(calc(sin(pi / 2) * 128) pow(2, 6) sqrt(256) / exp(log(.5))); background: hsl(atan2(1, -1) 100% 50%); border-color: color-mix(in srgb, red hypot(30%, 40%), blue); }`,
).join('\n')

export const malformedScientificMath = Array.from(
  { length: 100 },
  () =>
    `rgb(pow(-1, .5) 0 0); rgb(hypot(${oversizedComparison}) 0 0); rgb(${'sqrt(pow('.repeat(17)}1${', 2))'.repeat(17)} 0 0);`,
).join('\n')

export const unclosedScientificMath = `rgb(${'sqrt(pow('.repeat(10_000)}1; rgb(pow(2, 7) 0 0)`

export const longChain = `:root { ${Array.from({ length: 200 }, (_, index) => `--v${index}: var(--v${index + 1});`).join(' ')} --v200: red; } .x { color: rgb(from var(--v0) r g b); }`

export const chainDeclarations = collectCssVarDeclarations(longChain, {
  trustedSelectors: [':root'],
})

export const nativeColors =
  'Color(1f, 0f, 0f, .5f); Color(red: 1, green: 0, blue: 0);'.repeat(400)

export const composeSpaceColors = (
  'Color(.5f, .2f, .1f, colorSpace = ColorSpaces.DisplayP3);' +
  'Color.hsl(210f, .5f, .4f, colorSpace = ColorSpaces.LinearSrgb);' +
  'Color.hsv(210f, .5f, .6f, .75f, ColorSpaces.Srgb);'
).repeat(400)

export const rejectedComposeSpaces = (
  'Color(255, 0, 0, colorSpace = ColorSpaces.Srgb);' +
  'Color(1f, 0f, 0f, colorSpace = customSpace);' +
  'Color.hsl(0f, 1f, .5f, colorSpace = ColorSpaces.CieLab);'
).repeat(400)

export const unityColors = Array.from(
  { length: 400 },
  (_, index) =>
    `var tint${index} = new UnityEngine.Color(.15f, .4f, .9f, .75F);\nvar overlay${index} = new UnityEngine.Color32(r: ${index % 256}, g: 128, b: 224, a: 192);`,
).join('\n')

export const malformedUnityColors = `${'new UnityEngine.Color('.repeat(10_000)}0f`

export const androidResources = `<resources>${Array.from({ length: 500 }, (_, index) => `<color name="brand_${index}">#80ff0000</color><item type="color" name="alias_${index}">@color/brand_${index}</item>`).join('\n')}</resources>`

export const malformedAndroidResource = `<resources><${'color'.repeat(20_000)}`
