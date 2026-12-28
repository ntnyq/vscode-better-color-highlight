import { access, readFile, readdir } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { expect, it } from 'vitest'

const pages: string[] = []

for (const dir of ['guide', 'reference']) {
  for (const file of await readdir(`docs/${dir}`)) {
    if (file.endsWith('.md')) {
      pages.push(`${dir}/${file}`)
    }
  }
}

const pairs = [
  ['README.md', 'README.zh-CN.md'],
  ['docs/README.md', 'docs/zh/README.md'],
  ...pages.map(page => [`docs/${page}`, `docs/zh/${page}`]),
]

function link(from: string, to: string) {
  return relative(dirname(from), to).split(sep).join('/')
}

it.each(pairs)('links %s and %s in both directions', async (en, zh) => {
  const english = await readFile(en, 'utf8')
  const chinese = await readFile(zh, 'utf8')

  expect(english).toContain(`[简体中文](${link(en, zh)})`)
  expect(chinese).toContain(`[English](${link(zh, en)})`)
  expect(chinese.match(/^```[\s\S]*?^```/gmu)).toStrictEqual(
    english.match(/^```[\s\S]*?^```/gmu),
  )
})

it.each([
  ['README.md', 'docs'],
  ['README.zh-CN.md', 'docs/zh'],
])(
  'links every guide and reference from the index for %s',
  async (file, dir) => {
    const index = await readFile(`${dir}/README.md`, 'utf8')

    for (const page of pages) {
      expect(index).toContain(`](${page})`)
    }

    const readme = await readFile(file, 'utf8')

    expect(readme).toContain(`](${dir}/README.md)`)
    expect(readme).not.toMatch(/<!-- (commands|configs-list) -->/u)
  },
)

it.each(['docs/color-hover.md', ...pairs.flat()])(
  'resolves local links in %s',
  async file => {
    expect(await missingLinks(file)).toStrictEqual([])
  },
)

async function missingLinks(file: string) {
  const source = await readFile(file, 'utf8')
  const missing: string[] = []

  for (const [, href] of source.matchAll(/\]\(([^)\s]+)\)/gu)) {
    if (/^\w+:/u.test(href)) {
      continue
    }

    const [path, fragment] = href.split('#')
    const target = path
      ? resolve(dirname(file), decodeURIComponent(path))
      : file

    await access(target)

    if (fragment) {
      const markdown = await readFile(target, 'utf8')
      const anchors = Array.from(
        markdown.matchAll(/^#+ (.+)$/gmu),
        ([, title]) =>
          title
            .toLowerCase()
            .replace(/[^\p{L}\p{N}_ -]/gu, '')
            .replaceAll(' ', '-'),
      )

      if (!anchors.includes(decodeURIComponent(fragment))) {
        missing.push(href)
      }
    }
  }

  return missing
}
