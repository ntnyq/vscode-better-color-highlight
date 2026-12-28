import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import process from 'node:process'

// vscode-test-web builds the browser URL from the supplied port, so passing
// port 0 directly would send Chromium to localhost:0.
async function availablePort() {
  const server = createServer()

  server.listen(0, 'localhost')
  await once(server, 'listening')
  const address = server.address()

  server.close()
  await once(server, 'close')

  if (address === null || typeof address === 'string') {
    throw new Error('Expected a TCP address for the Web test server')
  }

  return address.port
}

const args = process.argv.slice(2)

if (!args.some(arg => arg === '--port' || arg.startsWith('--port='))) {
  args.push(`--port=${await availablePort()}`)
}

const cli = createRequire(import.meta.url).resolve('@vscode/test-web')
const child = spawn(process.execPath, [cli, ...args], { stdio: 'inherit' })

await once(child, 'close')

process.exitCode = child.exitCode ?? 1
