import { describe, expect, test } from 'vitest'
import { getStrategies } from '../src/engine/detection/registry'
import { runColorDetectors } from '../src/engine/detection/run-detectors'
import { scopedConfigs } from '../src/meta'

const documents = [
  {
    languageId: 'typescript',
    name: 'typescript-no-colors',
    text: Array.from(
      { length: 500 },
      (_, index) =>
        `const item${index} = items.map(item => item.value + ${index})`,
    ).join('\n'),
    matches: 0,
  },
  {
    languageId: 'css',
    name: 'css-literals',
    text: Array.from(
      { length: 400 },
      (_, index) =>
        `.item-${index} { color: #ff0000; background: oklch(70% 0.2 40); }`,
    ).join('\n'),
    matches: 800,
  },
  {
    languageId: 'css',
    name: 'css-variables',
    text: Array.from(
      { length: 1000 },
      (_, index) =>
        `.item-${index} { --brand: #${index.toString(16).padStart(6, '0')}; color: var(--brand); }`,
    ).join('\n'),
    matches: 2000,
  },
  {
    languageId: 'html',
    name: 'html-utilities',
    text: '<div class="flex p-2 bg-white hover:text-red-500 border-[#123456]"></div>\n'.repeat(
      500,
    ),
    matches: 1500,
  },
]

describe('document detection', () => {
  for (const { languageId, name, text, matches } of documents) {
    test(name, async ({ bench }) => {
      const config = scopedConfigs.defaults
      const context = {
        ...config,
        languageId,
        filePath: `/workspace/${name}.${languageId === 'typescript' ? 'ts' : languageId}`,
        signal: { isCancellationRequested: false },
      }
      const detect = () =>
        runColorDetectors({
          context,
          detectors: getStrategies(languageId, config, context.filePath),
          onDetectorError(message) {
            throw new Error(message)
          },
          text,
        })

      expect(await detect()).toHaveLength(matches)
      await bench(
        name,
        { writeResult: `.benchmarks/document-${name}.json` },
        detect,
      ).run()
    })
  }
})
