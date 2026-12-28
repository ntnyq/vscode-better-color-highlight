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

/**
 * Run browser extension smoke checks for activation, highlighting, and
 * contrast.
 */
export async function run() {
  await activateExtension()
  await assertRequiredCommands()
  await assertInMemoryCssHighlighting()
  await assertAlphaMarkers()
  await assertRelativeColorHighlighting()
  await assertAbsoluteColorHighlighting()
  await assertInMemoryAnsiHighlighting()
  await assertInMemoryContrastDiagnostic()
  await assertNativeColorEditing()
  await assertAndroidResourceNavigation()
}
