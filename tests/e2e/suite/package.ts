import {
  activateExtension,
  assertAbsoluteColorHighlighting,
  assertInMemoryCssHighlighting,
  assertRelativeColorHighlighting,
  assertRequiredCommands,
} from '../shared.ts'

/**
 * Exercise only shipped runtime files after an isolated VSIX installation.
 */
export async function run() {
  await activateExtension()
  await assertRequiredCommands()
  await assertInMemoryCssHighlighting()
  await assertRelativeColorHighlighting()
  await assertAbsoluteColorHighlighting()
}
