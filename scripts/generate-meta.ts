import { readFile, writeFile } from 'node:fs/promises'
import { generate, type Manifest } from 'vscode-ext-gen'
import packageManifest from '../package.json' with { type: 'json' }
import { generateChineseReferences } from './docs-zh.ts'

export async function generateMeta() {
  // JSON imports widen configuration schema types like 'boolean' to string.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const { dts, markdown } = await generate(packageManifest as Manifest, {
    extensionScope: 'color-highlight',
  })
  const zh = generateChineseReferences()

  return {
    dts,
    references: [
      ['reference/commands', 'commands', markdown.commandsTable],
      ['reference/configurations', 'configs-list', markdown.configsList],
      ['zh/reference/commands', 'commands', zh.commandsList],
      ['zh/reference/configurations', 'configs-list', zh.configsList],
    ] as const,
  }
}

async function updateReference(name: string, marker: string, content: string) {
  const path = `docs/${name}.md`
  const delimiter = `<!-- ${marker} -->`
  const parts = (await readFile(path, 'utf8')).split(delimiter)

  if (parts.length !== 3) {
    throw new Error(`Expected two ${delimiter} markers in ${path}`)
  }

  parts[1] = `\n\n${content}\n\n`
  await writeFile(path, parts.join(delimiter))
}

if (import.meta.main) {
  const { dts, references } = await generateMeta()

  await Promise.all(
    references.map(([name, marker, content]) =>
      updateReference(name, marker, content),
    ),
  )

  await writeFile('src/meta.ts', dts)
}
