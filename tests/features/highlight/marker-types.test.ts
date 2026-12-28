import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type * as Vscode from 'vscode'
import { buildDecorationOptions } from '../../../src/features/highlight/decorations/marker-types'

const overviewRulerLane = vi.hoisted(() => ({
  Center: 2,
}))

vi.mock(import('vscode'), () =>
  fromPartial<typeof Vscode>({
    OverviewRulerLane: overviewRulerLane,
  }),
)

const opaque = 'rgb(57, 197, 187)'

describe('color marker rendering', () => {
  it.each([opaque, 'rgba(57, 197, 187, 1)'])(
    'keeps opaque markers free of transparency cues for %s',
    color => {
      expect(buildDecorationOptions('background', color, false)).toStrictEqual({
        backgroundColor: opaque,
        border: `1px solid ${opaque}`,
        borderRadius: '3px',
        color: '#000000',
      })
      expect(buildDecorationOptions('foreground', color, false)).toStrictEqual({
        color: opaque,
      })
      expect(buildDecorationOptions('outline', color, false)).toStrictEqual({
        border: `2px solid ${opaque}`,
        borderRadius: '3px',
      })
      expect(
        buildDecorationOptions('underline', color, false).textDecoration,
      ).toBe(`underline solid ${opaque} 2px`)
      expect(
        buildDecorationOptions('dot-before', color, false).before?.border,
      ).toBeUndefined()
      expect(
        buildDecorationOptions('dot-after', color, false).after?.border,
      ).toBeUndefined()
    },
  )

  it.each([
    ['0', 'dotted'],
    ['0.001', 'dashed'],
    ['.5', 'dashed'],
    ['0.999', 'dashed'],
  ])('uses a %s alpha channel for all six marker styles', (alpha, stroke) => {
    const color = `rgba(57, 197, 187, ${alpha})`
    const background = buildDecorationOptions('background', color, true)

    expect(background).toStrictEqual({
      backgroundColor: opaque,
      border: `1px ${stroke} #000000`,
      borderRadius: '3px',
      color: '#000000',
      overviewRulerColor: opaque,
      overviewRulerLane: 2,
    })
    expect(buildDecorationOptions('outline', color, false)).toStrictEqual({
      border: `2px ${stroke} ${opaque}`,
      borderRadius: '3px',
    })
    expect(
      buildDecorationOptions('underline', color, false).textDecoration,
    ).toBe(`underline ${stroke} ${opaque} 2px`)
    expect(buildDecorationOptions('foreground', color, false)).toStrictEqual({
      color: opaque,
      textDecoration: `underline ${stroke} var(--vscode-editor-foreground)`,
    })
    const dot = { backgroundColor: opaque, border: `1px ${stroke} #000000` }

    expect(
      buildDecorationOptions('dot-before', color, false).before,
    ).toMatchObject(dot)
    expect(
      buildDecorationOptions('dot-after', color, false).after,
    ).toMatchObject(dot)
  })

  it('uses light strokes on dark fills without changing the ruler color', () => {
    const color = 'rgba(0, 0, 0, 0.5)'

    expect(buildDecorationOptions('background', color, true)).toMatchObject({
      backgroundColor: 'rgb(0, 0, 0)',
      border: '1px dashed #FFFFFF',
      color: '#FFFFFF',
      overviewRulerColor: 'rgb(0, 0, 0)',
    })
    expect(buildDecorationOptions('dot-after', color, true).after?.border).toBe(
      '1px dashed #FFFFFF',
    )
  })
})
