import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import packageManifest from '../../package.json' with { type: 'json' }

describe('Marketplace preview', () => {
  it('links the three screenshots in the preview section', async () => {
    const readme = await readFile('README.md', 'utf8')
    const intro = readme.split('## Preview')[1].split('\n## ')[0]

    for (const name of ['highlight', 'hover', 'palette']) {
      const path = `docs/screenshots/${name}.png`

      expect(intro).toContain(`](${path})`)
      const image = await readFile(path)

      expect(image.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    }

    expect(packageManifest.categories).toContain('Visualization')
    expect(packageManifest.galleryBanner.color).toMatch(/^#[\da-f]{6}$/iu)
    expect(['dark', 'light']).toContain(packageManifest.galleryBanner.theme)
  })
})
