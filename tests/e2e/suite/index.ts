import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Uri, commands, extensions, window, workspace } from 'vscode'
import { runSuite } from '../run-suite.ts'
import { waitForHighlightState } from '../shared.ts'

const EXTENSION_ID = 'ntnyq.vscode-better-color-highlight'
const CONFIG_SECTION = 'color-highlight'
const CONFIG_WAIT_ATTEMPTS = 20
const CONFIG_WAIT_INTERVAL_MS = 50

/**
 * Wait for a configuration value to match within the retry limit.
 */
async function waitForConfigValue(key: string, expected: unknown) {
  for (let attempt = 0; attempt < CONFIG_WAIT_ATTEMPTS; attempt++) {
    const value = workspace.getConfiguration(CONFIG_SECTION).get<unknown>(key)

    if (value === expected) {
      return
    }

    await delay(CONFIG_WAIT_INTERVAL_MS)
  }

  assert.equal(workspace.getConfiguration(CONFIG_SECTION).get(key), expected)
}

export function run() {
  return runSuite('desktop', [
    ['Disable and enable highlighting', assertEnableCommands],
    ['Playground CSS highlighting', assertPlaygroundHighlighting],
  ])
}

async function assertEnableCommands() {
  const extension = extensions.getExtension(EXTENSION_ID)

  assert.ok(extension, `Expected ${EXTENSION_ID} to be installed`)

  await commands.executeCommand('color-highlight.disable')
  await waitForConfigValue('enable', false)

  await commands.executeCommand('color-highlight.enable')
  await waitForConfigValue('enable', true)
}

async function assertPlaygroundHighlighting() {
  const folder = workspace.workspaceFolders?.[0]

  assert.ok(folder, 'Expected the isolated playground workspace')
  const document = await workspace.openTextDocument(
    Uri.joinPath(folder.uri, 'simple.css'),
  )

  await window.showTextDocument(document)

  const state = await waitForHighlightState(document.uri.toString(), 30)

  assert.equal(state.colorCount, 16)
  assert.equal(state.languageId, 'css')
}
