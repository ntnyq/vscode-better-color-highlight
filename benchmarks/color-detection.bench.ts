import { describe, test } from 'vitest'
import { findAndroidColors } from '../src/engine/strategies/android-colors'
import { parseAndroidResourceDocument } from '../src/engine/strategies/android-resources/parser'
import { findColorFunctions } from '../src/engine/strategies/color-functions'
import { resolveCssVarMatches } from '../src/engine/strategies/css-vars/resolver'
import { findHexRGBA } from '../src/engine/strategies/hex'
import { findSwiftColors } from '../src/engine/strategies/swift-colors'
import { findTailwindThemeColors } from '../src/engine/strategies/tailwind-theme'
import { parseTailwindThemeSource } from '../src/engine/strategies/tailwind-theme/parser'
import { findUnityColors } from '../src/engine/strategies/unity-colors'
import {
  scientificMathColors,
  malformedScientificMath,
  unclosedScientificMath,
  signMathColors,
  malformedSignMath,
  unclosedSignMath,
  tailwindMarkupDecoys,
  steppedMathColors,
  malformedSteppedMath,
  unclosedSteppedMath,
  variableUsages,
  declarations,
  androidResources,
  malformedAndroidResource,
  nestedExpression,
  malformedExpression,
  comparisonColors,
  malformedComparisons,
  unclosedComparisons,
  absoluteMathColors,
  malformedAbsoluteMath,
  unclosedAbsoluteMath,
  excessAbsoluteArguments,
  longChain,
  chainDeclarations,
  nativeColors,
  composeSpaceColors,
  rejectedComposeSpaces,
  unityColors,
  malformedUnityColors,
  literalCss,
  tailwindMarkup,
  adversarialTailwind,
} from './detection-inputs'

describe('color detection', () => {
  registerMath()
  registerVariables()
  registerResources()
  registerComparisons()
  registerAbsoluteMath()
  registerNative()
  registerUtilities()
})

function registerMath() {
  for (const [name, source, fileName] of [
    ['scientific CSS math', scientificMathColors, 'scientific-css-math'],
    [
      'bounded malformed scientific CSS math',
      malformedScientificMath,
      'bounded-malformed-scientific-css-math',
    ],
    [
      'unclosed scientific CSS math',
      unclosedScientificMath,
      'unclosed-scientific-css-math',
    ],
  ]) {
    test(name, async ({ bench }) => {
      await bench(name, { writeResult: `.benchmarks/${fileName}.json` }, () =>
        findColorFunctions(source),
      ).run()
    })
  }

  test('sign-related CSS math and mix weights', async ({ bench }) => {
    await bench(
      'sign-related CSS math and mix weights',
      {
        writeResult: '.benchmarks/sign-related-css-math-and-mix-weights.json',
      },
      () => findColorFunctions(signMathColors),
    ).run()
  })

  test('bounded malformed sign-related CSS math', async ({ bench }) => {
    await bench(
      'bounded malformed sign-related CSS math',
      {
        writeResult: '.benchmarks/bounded-malformed-sign-related-css-math.json',
      },
      () => findColorFunctions(malformedSignMath),
    ).run()
  })

  test('unclosed sign-related CSS math', async ({ bench }) => {
    await bench(
      'unclosed sign-related CSS math',
      {
        writeResult: '.benchmarks/unclosed-sign-related-css-math.json',
      },
      () => findColorFunctions(unclosedSignMath),
    ).run()
  })
}

function registerVariables() {
  test('Tailwind markup decoys', async ({ bench }) => {
    await bench(
      'Tailwind markup decoys',
      { writeResult: '.benchmarks/tailwind-markup-decoys.json' },
      () => {
        parseTailwindThemeSource(tailwindMarkupDecoys, '/workspace/index.html')
      },
    ).run()
  })
  test('stepped CSS math and mix weights', async ({ bench }) => {
    await bench(
      'stepped CSS math and mix weights',
      { writeResult: '.benchmarks/stepped-css-math-and-mix-weights.json' },
      () => {
        findColorFunctions(steppedMathColors)
      },
    ).run()
  })

  test('bounded malformed stepped CSS math', async ({ bench }) => {
    await bench(
      'bounded malformed stepped CSS math',
      { writeResult: '.benchmarks/bounded-malformed-stepped-css-math.json' },
      () => {
        findColorFunctions(malformedSteppedMath)
      },
    ).run()
  })

  test('unclosed stepped CSS math', async ({ bench }) => {
    await bench(
      'unclosed stepped CSS math',
      { writeResult: '.benchmarks/unclosed-stepped-css-math.json' },
      () => {
        findColorFunctions(unclosedSteppedMath)
      },
    ).run()
  })
}

function registerResources() {
  test('external CSS custom property resolution', async ({ bench }) => {
    await bench(
      'external CSS custom property resolution',
      {
        writeResult: '.benchmarks/external-css-custom-property-resolution.json',
      },
      async () => {
        await resolveCssVarMatches(variableUsages, {
          currentDeclarations: [],
          externalDeclarations: declarations,
        })
      },
    ).run()
  })

  test('android resource declarations and aliases', async ({ bench }) => {
    await bench(
      'android resource declarations and aliases',
      {
        writeResult:
          '.benchmarks/android-resource-declarations-and-aliases.json',
      },
      () => {
        parseAndroidResourceDocument(androidResources, true)
      },
    ).run()
  })

  test('unclosed android resource tags', async ({ bench }) => {
    await bench(
      'unclosed android resource tags',
      { writeResult: '.benchmarks/unclosed-android-resource-tags.json' },
      () => {
        parseAndroidResourceDocument(malformedAndroidResource, true)
      },
    ).run()
  })
}

function registerComparisons() {
  test('nested relative colors and interpolation', async ({ bench }) => {
    await bench(
      'nested relative colors and interpolation',
      {
        writeResult:
          '.benchmarks/nested-relative-colors-and-interpolation.json',
      },
      () => {
        findColorFunctions(nestedExpression)
      },
    ).run()
  })

  test('unclosed color expressions', async ({ bench }) => {
    await bench(
      'unclosed color expressions',
      { writeResult: '.benchmarks/unclosed-color-expressions.json' },
      () => {
        findColorFunctions(malformedExpression)
      },
    ).run()
  })

  test('CSS comparison math expressions', async ({ bench }) => {
    await bench(
      'CSS comparison math expressions',
      { writeResult: '.benchmarks/css-comparison-math-expressions.json' },
      () => {
        findColorFunctions(comparisonColors)
      },
    ).run()
  })

  test('bounded malformed CSS comparison math', async ({ bench }) => {
    await bench(
      'bounded malformed CSS comparison math',
      { writeResult: '.benchmarks/bounded-malformed-css-comparison-math.json' },
      () => {
        findColorFunctions(malformedComparisons)
      },
    ).run()
  })

  test('unclosed CSS comparison math', async ({ bench }) => {
    await bench(
      'unclosed CSS comparison math',
      { writeResult: '.benchmarks/unclosed-css-comparison-math.json' },
      () => {
        findColorFunctions(unclosedComparisons)
      },
    ).run()
  })
}

function registerAbsoluteMath() {
  test('absolute CSS math expressions', async ({ bench }) => {
    await bench(
      'absolute CSS math expressions',
      { writeResult: '.benchmarks/absolute-css-math-expressions.json' },
      () => {
        findColorFunctions(absoluteMathColors)
      },
    ).run()
  })

  test('bounded malformed absolute CSS math', async ({ bench }) => {
    await bench(
      'bounded malformed absolute CSS math',
      { writeResult: '.benchmarks/bounded-malformed-absolute-css-math.json' },
      () => {
        findColorFunctions(malformedAbsoluteMath)
      },
    ).run()
  })

  test('unclosed absolute CSS math', async ({ bench }) => {
    await bench(
      'unclosed absolute CSS math',
      { writeResult: '.benchmarks/unclosed-absolute-css-math.json' },
      () => {
        findColorFunctions(unclosedAbsoluteMath)
      },
    ).run()
  })

  test('excess absolute CSS math arguments', async ({ bench }) => {
    await bench(
      'excess absolute CSS math arguments',
      { writeResult: '.benchmarks/excess-absolute-css-math-arguments.json' },
      () => {
        findColorFunctions(excessAbsoluteArguments)
      },
    ).run()
  })
}

function registerNative() {
  test('bounded long variable chains', async ({ bench }) => {
    await bench(
      'bounded long variable chains',
      { writeResult: '.benchmarks/bounded-long-variable-chains.json' },
      async () => {
        await resolveCssVarMatches(longChain, {
          currentDeclarations: chainDeclarations,
          externalDeclarations: [],
        })
      },
    ).run()
  })

  test('native component constructors', async ({ bench }) => {
    await bench(
      'native component constructors',
      { writeResult: '.benchmarks/native-component-constructors.json' },
      () => {
        findAndroidColors(nativeColors)
        findSwiftColors(nativeColors)
      },
    ).run()
  })

  test('Compose explicit static color spaces', async ({ bench }) => {
    await bench(
      'Compose explicit static color spaces',
      { writeResult: '.benchmarks/compose-static-color-spaces.json' },
      () => findAndroidColors(composeSpaceColors, { languageId: 'kotlin' }),
    ).run()
  })

  test('Compose unsupported color-space overloads', async ({ bench }) => {
    await bench(
      'Compose unsupported color-space overloads',
      { writeResult: '.benchmarks/compose-unsupported-color-spaces.json' },
      () => findAndroidColors(rejectedComposeSpaces, { languageId: 'kotlin' }),
    ).run()
  })

  test('Unity component constructors', async ({ bench }) => {
    await bench(
      'Unity component constructors',
      { writeResult: '.benchmarks/unity-component-constructors.json' },
      () => {
        findUnityColors(unityColors)
      },
    ).run()
  })

  test('unclosed Unity constructors', async ({ bench }) => {
    await bench(
      'unclosed Unity constructors',
      { writeResult: '.benchmarks/unclosed-unity-constructors.json' },
      () => {
        findUnityColors(malformedUnityColors)
      },
    ).run()
  })
}

function registerUtilities() {
  test('direct CSS literals', async ({ bench }) => {
    await bench(
      'direct CSS literals',
      { writeResult: '.benchmarks/direct-css-literals.json' },
      () => {
        findHexRGBA(literalCss)
        findColorFunctions(literalCss)
      },
    ).run()
  })

  test('Tailwind utilities', async ({ bench }) => {
    await bench(
      'Tailwind utilities',
      { writeResult: '.benchmarks/tailwind-utilities.json' },
      () => {
        findTailwindThemeColors(tailwindMarkup)
      },
    ).run()
  })

  test('bounded Tailwind candidate scanning', async ({ bench }) => {
    await bench(
      'bounded Tailwind candidate scanning',
      { writeResult: '.benchmarks/bounded-tailwind-candidate-scanning.json' },
      () => {
        findTailwindThemeColors(adversarialTailwind)
      },
    ).run()
  })

  test('CSS custom property resolution', async ({ bench }) => {
    await bench(
      'CSS custom property resolution',
      { writeResult: '.benchmarks/css-custom-property-resolution.json' },
      async () => {
        await resolveCssVarMatches(variableUsages, {
          currentDeclarations: declarations,
          externalDeclarations: [],
        })
      },
    ).run()
  })
}
