import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import packageManifest from '../../package.json' with { type: 'json' }
import { scopedConfigs } from '../../src/meta'

describe('Feature guides', () => {
  it('documents the complete workspace palette contract', async () => {
    const doc = await readFile('docs/guide/workspace-palette.md', 'utf8')

    expect(doc).toContain('# Workspace palette')
    expect(doc).toContain('`color-highlight.showWorkspacePalette`')
    expect(doc).toContain('`"**/*"`')
    expect(doc).toContain(
      '`"{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}"`',
    )
    expect(doc).toContain('256 workspace files')
    expect(doc).toContain('512 KiB of UTF-8 text per file')
    expect(doc).toMatch(/512\s+unique dependency-file reads/u)
    expect(doc).toMatch(/2,000 retained occurrences per\s+file/u)
    expect(doc).toContain('20,000 retained occurrences per scan')
    expect(doc).toContain('1,024 distinct color groups')
    expect(doc).toContain('occurrence truncation')
    expect(doc).toContain('file truncation')
    expect(doc).toContain('cancellable')
    expect(doc).toMatch(/HEX, RGB, HSL,\s+or OKLCH/u)
    expect(doc).toMatch(
      /opens the document and selects the exact source\s+text/u,
    )
    expect(doc).toMatch(/does not retain a workspace index/u)
  })

  it('documents WCAG contrast and deterministic diagnostics boundaries', async () => {
    const doc = await readFile('docs/guide/contrast.md', 'utf8')

    expect(doc).toContain('`color-highlight.checkColorContrast`')
    expect(doc).toContain('WCAG 2.2')
    expect(doc).toMatch(/4\.5:1 for AA\s+normal text/u)
    expect(doc).toMatch(/3:1 for AA large text/u)
    expect(doc).toMatch(/7:1 for AAA normal text/u)
    expect(doc).toMatch(/4\.5:1 for AAA\s+large text/u)
    expect(doc).toContain('translucent foreground')
    expect(doc).toContain('translucent background')
    expect(doc).toContain('default is `false`')
    expect(doc).toContain('CSS rule')
    expect(doc).toContain('inline `style` attribute')
    expect(doc).toMatch(/same\s+complete Tailwind variant chain/u)
    expect(doc).toContain('Check these colors')
    expect(doc).toContain('Go to foreground color')
    expect(doc).toContain('Go to background color')
    expect(doc).toContain('Disable contrast diagnostics')
    expect(doc).toContain('APCA')
  })

  it('documents default-on contextual color navigation', async () => {
    const packageJson = packageManifest
    const doc = await readFile('docs/guide/color-navigation.md', 'utf8')

    expect(
      packageJson.contributes.configuration.properties[
        'color-highlight.enableColorNavigation'
      ],
    ).toStrictEqual(
      expect.objectContaining({
        default: true,
        type: 'boolean',
      }),
    )
    expect(scopedConfigs.defaults.enableColorNavigation).toBe(true)
    expect(doc).toContain('"color-highlight.enableColorNavigation": false')
    expect(doc).toContain('CSS custom property navigation uses')
    expect(doc).toContain('multiple selector or at-rule contexts')
    expect(doc).toContain('All cross-file reads are disabled')
    expect(doc).toMatch(
      /relative JSON,\s+JSONC, JSON-formatted `\.tokens`, YAML, or YML dependencies/u,
    )
    expect(doc).toMatch(
      /CSS sources[\s\S]{0,350}reads at most 64\s+source files of up to 512 KiB each/u,
    )
    expect(doc).toMatch(
      /SCSS modules[\s\S]{0,350}maximum depth of 5, reads at most 32 files,[\s\S]{0,100}limits each dependency to 512 KiB/u,
    )
    expect(doc).toMatch(
      /DTCG `\$ref` navigation[\s\S]{0,450}accepts only relative JSON,[\s\S]{0,250}reads at most 64[\s\S]{0,150}at most 32 reference steps,[\s\S]{0,100}limits each[\s\S]{0,30}external dependency to 512 KiB/u,
    )
  })

  it('documents DTCG, YAML, and opt-in cross-file token resolution', async () => {
    const packageJson = packageManifest
    const doc = await readFile('docs/guide/design-tokens.md', 'utf8')

    expect(
      packageJson.contributes.configuration.properties[
        'color-highlight.resolveDesignTokensAcrossFiles'
      ],
    ).toStrictEqual(
      expect.objectContaining({
        default: false,
        type: 'boolean',
      }),
    )
    expect(await readFile('docs/reference/color-formats.md', 'utf8')).toContain(
      'YAML Design Tokens',
    )
    expect(doc).toContain('all 14 DTCG color spaces')
    expect(doc).toContain('JSON-formatted `.tokens`')
    expect(doc).toContain(
      'JSON, JSONC, and JSON-formatted `.tokens` design token matching',
    )
    expect(doc).toMatch(
      /`"off"`\s+disables JSON, JSONC, JSON-formatted `\.tokens`, and YAML/u,
    )
    expect(doc).toContain('512 KiB')
    expect(
      packageJson.capabilities.untrustedWorkspaces.restrictedConfigurations,
    ).toContain('color-highlight.resolveDesignTokensAcrossFiles')
  })

  it('documents Tailwind v3/v4 settings and bounded theme loading', async () => {
    const packageJson = packageManifest
    const properties = packageJson.contributes.configuration.properties
    const doc = await readFile('docs/guide/tailwind.md', 'utf8')

    expect(properties['color-highlight.tailwindColorMode']).toStrictEqual(
      expect.objectContaining({
        default: 'auto',
        enum: ['auto', 'v3', 'v4'],
        type: 'string',
      }),
    )
    expect(properties['color-highlight.tailwindStylesheetPaths']).toStrictEqual(
      expect.objectContaining({
        default: [],
        items: { type: 'string' },
        type: 'array',
      }),
    )
    expect(scopedConfigs.defaults.tailwindColorMode).toBe('auto')
    expect(scopedConfigs.defaults.tailwindStylesheetPaths).toStrictEqual([])

    expect(doc).toContain('# Tailwind CSS theme colors')
    expect(doc).toContain('official `tailwindcss/colors` export')
    expect(doc).toContain('OKLCH')
    expect(doc).toMatch(/`auto`[\s\S]{0,300}v4 signals[\s\S]{0,300}v3 palette/u)
    expect(doc).toMatch(/`v3`[\s\S]{0,200}legacy v3 palette/u)
    expect(doc).toMatch(/`v4`[\s\S]{0,200}official v4 palette/u)
    expect(doc).toContain('`@theme`, `@theme inline`, and `@theme static`')
    expect(doc).toContain('`--color-*: initial`')
    expect(doc).toContain('`--*: initial`')
    expect(doc).toContain('`--color-name: initial`')
    expect(doc).toMatch(/files,\s+directories, or glob patterns/u)
    expect(doc).toContain('workspace trust')
    expect(doc).toMatch(/relative CSS `@import` and `@reference`/u)
    expect(doc).toContain('at most 32 theme files per request')
    expect(doc).toMatch(/maximum\s+dependency depth of 5/u)
    expect(doc).toContain('512 KiB per file')
    expect(doc).toContain('`bg-[#50d71e]`')
    expect(doc).toContain('`text-[oklch(...)]`')
    expect(doc).toContain('`bg-(--color-brand)`')
    expect(doc).toContain('`bg-red-500!`')
    expect(doc).toContain('`tw:hover:bg-red-600`')
    expect(doc).toContain('Go to Definition')
    expect(doc).toContain('Tailwind compiler')
    expect(doc).toContain('JavaScript configuration')
  })
})
