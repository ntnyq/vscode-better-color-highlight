import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'
import { runTests } from '@vscode/test-electron'

const version = process.env.VSCODE_VERSION ?? ''
const rootDir = resolve(import.meta.dirname, '../..')
const temporaryDir = await mkdtemp(resolve(tmpdir(), 'bch-e2e-'))

// Workspace-scoped picker settings must not leak into other test runs.
const playground = resolve(temporaryDir, 'playground')

try {
  await cp(resolve(rootDir, 'playground'), playground, { recursive: true })
  await runTests({
    version: version || 'stable',
    extensionDevelopmentPath: [
      rootDir,
      resolve(rootDir, 'tests/fixtures/native-languages'),
    ],
    extensionTestsPath: resolve(rootDir, 'tests/e2e/suite/index.ts'),
    launchArgs: [
      playground,
      // Keep editor operations responsive when the test window is in the background.
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-extensions',
      '--user-data-dir',
      resolve(temporaryDir, 'profile'),
    ],
  })
} finally {
  await rm(temporaryDir, { force: true, recursive: true })
}
