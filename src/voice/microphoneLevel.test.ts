import { describe, expect, it } from 'vitest'
import { microphoneLevelFromRms } from './microphoneLevel.ts'

describe('microphoneLevelFromRms', () => {
  it('maps RMS values to five steady meter steps', () => {
    expect(microphoneLevelFromRms(0)).toBe(0)
    expect(microphoneLevelFromRms(0.004)).toBe(1)
    expect(microphoneLevelFromRms(0.01)).toBe(2)
    expect(microphoneLevelFromRms(0.02)).toBe(3)
    expect(microphoneLevelFromRms(0.04)).toBe(4)
    expect(microphoneLevelFromRms(0.1)).toBe(5)
  })

  it('treats invalid and negative values as silence', () => {
    expect(microphoneLevelFromRms(-1)).toBe(0)
    expect(microphoneLevelFromRms(Number.NaN)).toBe(0)
  })
})
