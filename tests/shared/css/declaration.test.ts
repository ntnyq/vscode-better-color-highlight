import { describe, expect, it } from 'vitest'
import { parseCssDeclarationValue } from '../../../src/shared/css/declaration'

describe('CSS declaration priority', () => {
  it('does not treat text between separate comments as comment content', () => {
    const value = 'red ! /* first */ invalid /* second */ important'

    expect(parseCssDeclarationValue(value)).toStrictEqual({
      value,
      isImportant: false,
    })
  })

  it('handles repeated comments around a priority marker', () => {
    const comments = '/* x */ '.repeat(100)

    expect(
      parseCssDeclarationValue(`red !${comments}IMPORTANT ${comments}`),
    ).toStrictEqual({ value: 'red', isImportant: true })
    expect(parseCssDeclarationValue(`red !${comments}other`).isImportant).toBe(
      false,
    )
  })
})
