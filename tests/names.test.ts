import { describe, expect, it } from 'vitest'
import { toVariableName } from '../src/index.js'

describe('toVariableName from the root entry', () => {
  it('is exported for editors', () => {
    expect(toVariableName('Screen Flow')).toBe('screenFlow')
    expect(toVariableName('class')).toBeNull()
  })
})
