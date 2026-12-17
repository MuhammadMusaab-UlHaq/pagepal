import { describe, expect, it } from 'vitest'
import { isFileDrag } from './useDropGuard.ts'

describe('isFileDrag', () => {
  it('only accepts drags that contain Files', () => {
    expect(isFileDrag({ types: ['Files'] })).toBe(true)
    expect(isFileDrag({ types: ['text/plain'] })).toBe(false)
    expect(isFileDrag(null)).toBe(false)
    expect(isFileDrag(undefined)).toBe(false)
  })
})
