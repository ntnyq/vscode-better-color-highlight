import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import packageManifest from '../../package.json' with { type: 'json' }
import { generateMeta } from '../../scripts/generate-meta'
import { scopedConfigs } from '../../src/meta'

describe('Extension manifest and reference', () => {
  it('keeps hover-only editing commands out of the Command Palette', () => {
    const manifest = packageManifest
    const hoverCommands = [
      'color-highlight.replaceColorAsHex',
      'color-highlight.replaceColorAsRgb',
      'color-highlight.replaceColorAsHsl',
      'color-highlight.replaceColorAsOklch',
      'color-highlight.adjustColorAlpha',
    ]

    expect(manifest.contributes.menus.commandPalette).toHaveLength(5)

    for (const command of hoverCommands) {
      expect(manifest.contributes.commands).toContainEqual(
        expect.objectContaining({ command }),
      )
      expect(manifest.contributes.menus.commandPalette).toContainEqual({
        command,
        when: 'false',
      })
    }
  })

  it('contributes the workspace palette and contrast commands', () => {
    const packageJson = packageManifest

    expect(packageJson.contributes.commands).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'color-highlight.showWorkspacePalette',
          title: 'Show Workspace Palette',
        }),
        expect.objectContaining({
          command: 'color-highlight.checkColorContrast',
          title: 'Check Color Contrast',
        }),
      ]),
    )
  })

  it('preserves wildcard asterisks in language configuration defaults', async () => {
    const doc = await readFile('docs/reference/configurations.md', 'utf8')

    expect(doc).toContain('`["*"]`')
    expect(doc).not.toContain('`["_"]`')
  })

  it('documents the opt-in native color picker setting', async () => {
    const packageJson = packageManifest
    const doc = await readFile('docs/reference/configurations.md', 'utf8')

    expect(
      packageJson.contributes.configuration.properties[
        'color-highlight.enableColorPicker'
      ],
    ).toStrictEqual(
      expect.objectContaining({
        default: false,
        type: 'boolean',
      }),
    )
    expect(doc).toContain('#### `color-highlight.enableColorPicker`')
  })

  it('documents opt-in ANSI SGR highlighting and palette overrides', async () => {
    const packageJson = packageManifest
    const properties = packageJson.contributes.configuration.properties
    const doc = await readFile('docs/reference/ansi-colors.md', 'utf8')

    expect(properties['color-highlight.matchAnsiEscapeCodes']).toStrictEqual(
      expect.objectContaining({ default: false, type: 'boolean' }),
    )
    expect(properties['color-highlight.ansiPalette']).toStrictEqual(
      expect.objectContaining({
        additionalProperties: false,
        default: {},
        type: 'object',
      }),
    )
    expect(
      properties['color-highlight.ansiPalette'].properties.red,
    ).toStrictEqual(
      expect.objectContaining({
        pattern: '^#[0-9a-fA-F]{6}$',
        type: 'string',
      }),
    )
    expect(scopedConfigs.defaults.matchAnsiEscapeCodes).toBe(false)
    expect(scopedConfigs.defaults.ansiPalette).toStrictEqual({})
    expect(doc).toContain('# ANSI SGR escape colors')
    expect(doc).toContain('`38;5;N`')
    expect(doc).toContain('`38;2;R;G;B`')
    expect(doc).toContain('copy-only')
  })

  it('exposes bounded workspace palette glob settings', () => {
    const packageJson = packageManifest
    const properties = packageJson.contributes.configuration.properties

    expect(properties['color-highlight.workspacePaletteInclude']).toStrictEqual(
      expect.objectContaining({ default: '**/*', type: 'string' }),
    )
    expect(properties['color-highlight.workspacePaletteExclude']).toStrictEqual(
      expect.objectContaining({
        default:
          '{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}',
        type: 'string',
      }),
    )
    expect(scopedConfigs.defaults.workspacePaletteInclude).toBe('**/*')
    expect(scopedConfigs.defaults.workspacePaletteExclude).toBe(
      '{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}',
    )
  })

  it('documents opt-in contrast diagnostics', async () => {
    const packageJson = packageManifest
    const doc = await readFile('docs/reference/configurations.md', 'utf8')

    expect(
      packageJson.contributes.configuration.properties[
        'color-highlight.enableContrastDiagnostics'
      ],
    ).toStrictEqual(
      expect.objectContaining({ default: false, type: 'boolean' }),
    )
    expect(scopedConfigs.defaults.enableContrastDiagnostics).toBe(false)
    expect(doc).toContain('#### `color-highlight.enableContrastDiagnostics`')
    expect(doc).toContain('deterministic foreground/background pairs')
  })

  it('documents workspace palette trust and Web compatibility', async () => {
    const doc = await readFile('docs/reference/compatibility.md', 'utf8')

    expect(doc).toMatch(/do not execute project code/u)
    expect(doc).toMatch(
      /Direct colors remain\s+available in untrusted workspaces/u,
    )
    expect(doc).toMatch(/trusted cross-file dependency reads/u)
    expect(doc).toContain('vscode.dev')
    expect(doc).toContain('github.dev')
    expect(doc).toContain('virtual workspaces')
    expect(doc).toContain('VS Code Workspace FS')
  })
})

// Markdown formatting adds blank lines after headings and trims trailing spaces.
const lines = (text: string) =>
  text
    .split('\n')
    .map(line => line.trimEnd())
    .filter(Boolean)

describe('Generated references', () => {
  it('matches the commands and settings in package.json', async () => {
    const { references } = await generateMeta()

    for (const [name, marker, expected] of references) {
      const doc = await readFile(`docs/${name}.md`, 'utf8')
      const parts = doc.split(`<!-- ${marker} -->`)

      expect(parts).toHaveLength(3)
      expect(lines(parts[1])).toStrictEqual(lines(expected))
    }
  })
})
