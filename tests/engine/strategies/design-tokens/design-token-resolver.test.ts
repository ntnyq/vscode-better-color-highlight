import { describe, expect, it } from 'vitest'
import {
  parseDesignTokenPointer,
  resolveDesignTokenPointerValue,
  resolveLocalDesignTokenColors,
} from '../../../../src/engine/strategies/design-tokens/resolver'
import type {
  DesignTokenEntry,
  ParsedDesignTokenDocument,
} from '../../../../src/engine/strategies/design-tokens/types'

const red = { colorSpace: 'srgb', components: [1, 0, 0] }

describe('parseDesignTokenPointer', () => {
  it('decodes the leading slash and escapes in a URI fragment', () => {
    expect(
      parseDesignTokenPointer('#%2Fbrand~1colors%2F~0red%2F$value'),
    ).toStrictEqual(['brand/colors', '~red', '$value'])
  })

  it.each(['#/bad~', '#/bad~2', '#/bad%ZZ'])(
    'rejects malformed pointer %s',
    pointer => {
      expect(parseDesignTokenPointer(pointer)).toBeNull()
    },
  )

  it('requires canonical array indices while preserving object keys', () => {
    expect(resolveDesignTokenPointerValue([red], ['00'])).toStrictEqual({
      found: false,
    })
    expect(resolveDesignTokenPointerValue({ '00': red }, ['00'])).toStrictEqual(
      {
        found: true,
        value: red,
      },
    )
  })
})

/**
 * Create a token entry fixture with predictable definition and usage ranges.
 */
function entry(
  path: readonly string[],
  rangeStart: number,
  options: Pick<DesignTokenEntry, 'reference' | 'type' | 'value'>,
): DesignTokenEntry {
  return {
    ...options,
    definitionRange: { start: rangeStart, end: rangeStart + 1 },
    path,
    range: { start: rangeStart, end: rangeStart + 3 },
  }
}

/**
 * Create a parsed token document fixture from its root and token entries.
 */
function document(
  root: unknown,
  tokens: readonly DesignTokenEntry[],
): ParsedDesignTokenDocument {
  return {
    root,
    tokens,
  }
}

describe('resolveLocalDesignTokenColors', () => {
  it('resolves concrete, inherited, and chained curly aliases', () => {
    const tokens = [
      entry(['colors', 'red'], 0, { type: 'color', value: red }),
      entry(['semantic', 'brand'], 10, { value: '{colors.red}' }),
      entry(['semantic', 'link'], 20, { value: '{semantic.brand}' }),
    ]

    expect(resolveLocalDesignTokenColors(document({}, tokens))).toStrictEqual([
      { start: 0, end: 3, color: 'rgb(255, 0, 0)', editMode: 'read-only' },
      { start: 10, end: 13, color: 'rgb(255, 0, 0)', editMode: 'read-only' },
      { start: 20, end: 23, color: 'rgb(255, 0, 0)', editMode: 'read-only' },
    ])
  })

  it('resolves escaped JSON Pointer token values', () => {
    const root = {
      'brand/colors': {
        '~red': { $type: 'color', $value: red },
      },
    }
    const tokens = [
      entry(['brand/colors', '~red'], 0, { type: 'color', value: red }),
      entry(['semantic'], 10, {
        reference: '#/brand~1colors/~0red/$value',
        type: 'color',
      }),
    ]

    expect(resolveLocalDesignTokenColors(document(root, tokens))).toStrictEqual(
      [
        { start: 0, end: 3, color: 'rgb(255, 0, 0)', editMode: 'read-only' },
        { start: 10, end: 13, color: 'rgb(255, 0, 0)', editMode: 'read-only' },
      ],
    )
  })

  it('skips missing targets, type mismatches, and cycles', () => {
    const tokens = [
      entry(['colors', 'red'], 0, { type: 'color', value: red }),
      entry(['missing'], 10, { value: '{colors.missing}' }),
      entry(['wrongType'], 20, {
        type: 'dimension',
        value: '{colors.red}',
      }),
      entry(['cycleA'], 30, { value: '{cycleB}' }),
      entry(['cycleB'], 40, { value: '{cycleA}' }),
      entry(['badPointer'], 50, {
        reference: '#/colors/missing/$value',
        type: 'color',
      }),
    ]

    expect(resolveLocalDesignTokenColors(document({}, tokens))).toStrictEqual([
      { start: 0, end: 3, color: 'rgb(255, 0, 0)', editMode: 'read-only' },
    ])
  })
})
