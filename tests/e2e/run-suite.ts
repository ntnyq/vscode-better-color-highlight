import { assertAndroidResourceNavigation } from './android-resource-navigation.ts'
import { assertNativeColorEditing } from './native-color-editing.ts'
import {
  activateExtension,
  assertAbsoluteColorHighlighting,
  assertAlphaMarkers,
  assertInMemoryAnsiHighlighting,
  assertInMemoryCssHighlighting,
  assertInMemoryContrastDiagnostic,
  assertRequiredCommands,
  assertRelativeColorHighlighting,
} from './shared.ts'
import type { ReportProgress } from './shared.ts'

type Step = [name: string, check: (report: ReportProgress) => Promise<void>]

export async function runSuite(
  host: 'web' | 'desktop',
  extraSteps: Step[] = [],
) {
  const start = performance.now()

  function report(message: string) {
    const seconds = ((performance.now() - start) / 1000).toFixed(1)

    console.log(`[${host}-e2e +${seconds}s] ${message}`)
  }

  const steps: Step[] = [
    ['Activate extension', activateExtension],
    ['Registered commands', assertRequiredCommands],
    ['CSS highlighting', assertInMemoryCssHighlighting],
    ['Alpha markers', assertAlphaMarkers],
    ['Relative colors', assertRelativeColorHighlighting],
    ['Absolute colors', assertAbsoluteColorHighlighting],
    ['ANSI highlighting', assertInMemoryAnsiHighlighting],
    ['Contrast diagnostics', assertInMemoryContrastDiagnostic],
    ['Native color editing', assertNativeColorEditing],
    ['Android resource navigation', assertAndroidResourceNavigation],
    ...extraSteps,
  ]

  for (const [index, [name, check]] of steps.entries()) {
    report(`[${index + 1}/${steps.length}] ${name}`)
    await check(report)
  }

  report('All checks passed')
}
