import { describe, expect, it } from 'vitest'
import { groupWorkspaceColorOccurrences } from '../../../src/features/workspace-palette/model'
import type { WorkspaceColorOccurrence } from '../../../src/features/workspace-palette/types'

const scanStats = {
  occurrenceTruncated: false,
  scannedFileCount: 2,
  skippedFileCount: 1,
  truncated: false,
} as const

/**
 * Create a workspace color occurrence fixture with explicit source metadata.
 */
function occurrence({
  uri,
  start,
  end,
  sourceText,
  color,
}: {
  uri: string
  start: number
  end: number
  sourceText: string
  color: string
}): WorkspaceColorOccurrence {
  return {
    color,
    end,
    sourceText,
    start,
    uri,
  }
}

describe('groupWorkspaceColorOccurrences', () => {
  it('groups canonical colors and deduplicates identical locations', () => {
    const result = groupWorkspaceColorOccurrences(
      [
        occurrence({
          uri: 'file:///b.css',
          start: 9,
          end: 13,
          sourceText: 'red',
          color: 'rgb(255, 0, 0)',
        }),
        occurrence({
          uri: 'file:///a.css',
          start: 2,
          end: 6,
          sourceText: '#f00',
          color: 'rgb(255, 0, 0)',
        }),
        occurrence({
          uri: 'file:///a.css',
          start: 2,
          end: 6,
          sourceText: '#f00',
          color: 'rgb(255, 0, 0)',
        }),
        occurrence({
          uri: 'file:///a.css',
          start: 2,
          end: 6,
          sourceText: '#f00',
          color: 'rgb(0, 0, 0)',
        }),
      ],
      scanStats,
    )

    expect(result.groups).toHaveLength(2)
    expect(result.groups[0]).toMatchObject({
      color: 'rgb(255, 0, 0)',
      presentations: {
        hex: '#ff0000',
        rgb: 'rgb(255, 0, 0)',
      },
    })
    expect(result.groups[0].occurrences).toStrictEqual([
      occurrence({
        uri: 'file:///a.css',
        start: 2,
        end: 6,
        sourceText: '#f00',
        color: 'rgb(255, 0, 0)',
      }),
      occurrence({
        uri: 'file:///b.css',
        start: 9,
        end: 13,
        sourceText: 'red',
        color: 'rgb(255, 0, 0)',
      }),
    ])
  })

  it('preserves exact source text and generates translucent presentations', () => {
    const result = groupWorkspaceColorOccurrences(
      [
        occurrence({
          uri: 'file:///colors.css',
          start: 4,
          end: 26,
          sourceText: 'RGB(255 0 0 / 50%)',
          color: 'rgba(255, 0, 0, 0.5)',
        }),
      ],
      scanStats,
    )

    expect(result.groups[0].occurrences[0].sourceText).toBe(
      'RGB(255 0 0 / 50%)',
    )
    expect(result.groups[0].presentations).toMatchObject({
      alpha: '50%',
      hex: '#ff000080',
      hsl: 'hsl(0 100% 50% / 0.5)',
      oklch: 'oklch(62.8% 0.258 29.2 / 0.5)',
      rgb: 'rgba(255, 0, 0, 0.5)',
    })
  })

  it('orders groups by count and breaks ties by canonical color', () => {
    const result = groupWorkspaceColorOccurrences(
      [
        occurrence({
          uri: 'file:///a.css',
          start: 0,
          end: 3,
          sourceText: 'red',
          color: 'rgb(255, 0, 0)',
        }),
        occurrence({
          uri: 'file:///a.css',
          start: 4,
          end: 8,
          sourceText: 'blue',
          color: 'rgb(0, 0, 255)',
        }),
        occurrence({
          uri: 'file:///b.css',
          start: 0,
          end: 4,
          sourceText: 'blue',
          color: 'rgb(0, 0, 255)',
        }),
        occurrence({
          uri: 'file:///a.css',
          start: 9,
          end: 14,
          sourceText: 'black',
          color: 'rgb(0, 0, 0)',
        }),
      ],
      scanStats,
    )

    expect(result.groups.map(group => group.color)).toStrictEqual([
      'rgb(0, 0, 255)',
      'rgb(0, 0, 0)',
      'rgb(255, 0, 0)',
    ])
  })

  it('orders occurrences by URI and then source offset', () => {
    const result = groupWorkspaceColorOccurrences(
      [
        occurrence({
          uri: 'file:///b.css',
          start: 1,
          end: 5,
          sourceText: '#f00',
          color: 'rgb(255, 0, 0)',
        }),
        occurrence({
          uri: 'file:///a.css',
          start: 20,
          end: 24,
          sourceText: '#f00',
          color: 'rgb(255, 0, 0)',
        }),
        occurrence({
          uri: 'file:///a.css',
          start: 2,
          end: 6,
          sourceText: '#f00',
          color: 'rgb(255, 0, 0)',
        }),
      ],
      scanStats,
    )

    expect(
      result.groups[0].occurrences.map(({ start, uri }) => [uri, start]),
    ).toStrictEqual([
      ['file:///a.css', 2],
      ['file:///a.css', 20],
      ['file:///b.css', 1],
    ])
  })

  it('counts occurrences and distinct files per group', () => {
    const result = groupWorkspaceColorOccurrences(
      [
        occurrence({
          uri: 'file:///a.css',
          start: 0,
          end: 4,
          sourceText: '#f00',
          color: 'rgb(255, 0, 0)',
        }),
        occurrence({
          uri: 'file:///a.css',
          start: 8,
          end: 12,
          sourceText: '#f00',
          color: 'rgb(255, 0, 0)',
        }),
        occurrence({
          uri: 'file:///b.css',
          start: 0,
          end: 3,
          sourceText: 'red',
          color: 'rgb(255, 0, 0)',
        }),
      ],
      scanStats,
    )

    expect(result.groups[0].occurrences).toHaveLength(3)
    expect(
      new Set(result.groups[0].occurrences.map(item => item.uri)).size,
    ).toBe(2)
  })

  it('rejects unsupported canonical colors', () => {
    const result = groupWorkspaceColorOccurrences(
      [
        occurrence({
          uri: 'file:///a.css',
          start: 0,
          end: 7,
          sourceText: 'current',
          color: 'currentColor',
        }),
      ],
      scanStats,
    )

    expect(result.groups).toStrictEqual([])
  })

  it('returns empty groups and propagates scan metadata', () => {
    expect(
      groupWorkspaceColorOccurrences([], {
        scannedFileCount: 17,
        skippedFileCount: 4,
        occurrenceTruncated: true,
        truncated: true,
      }),
    ).toStrictEqual({
      groups: [],
      occurrenceTruncated: true,
      scannedFileCount: 17,
      skippedFileCount: 4,
      truncated: true,
    })
  })

  it('retains at most 1024 distinct color groups and reports omissions', () => {
    const occurrences = Array.from({ length: 1025 }, (_, index) =>
      occurrence({
        uri: 'file:///colors.css',
        start: index * 8,
        end: index * 8 + 7,
        sourceText: '#000000',
        color: `rgb(${Math.floor(index / 256)}, ${index % 256}, 0)`,
      }),
    )

    const result = groupWorkspaceColorOccurrences(occurrences, scanStats)

    expect(result.groups).toHaveLength(1024)
    expect(result.occurrenceTruncated).toBe(true)
    expect(result.groups.flatMap(group => group.occurrences)).toHaveLength(1024)
  })
})
