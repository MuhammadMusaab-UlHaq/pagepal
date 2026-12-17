import { describe, expect, it } from 'vitest'
import { calibrationDotErrorLabel, calibrationErrorMeterValue } from './calibrationResult.ts'

describe('calibration result presentation', () => {
  it('scales and bounds the displayed error meter without changing the measured value', () => {
    expect(calibrationErrorMeterValue(75, 150)).toBe(50)
    expect(calibrationErrorMeterValue(0, 150)).toBe(0)
    expect(calibrationErrorMeterValue(200, 150)).toBe(100)
    expect(calibrationErrorMeterValue(null, 150)).toBeNull()
  })

  it('labels individual check-point readings', () => {
    expect(calibrationDotErrorLabel(24.6)).toBe('About 25 px')
    expect(calibrationDotErrorLabel(null)).toBe('No reading')
    expect(calibrationDotErrorLabel(Number.NaN)).toBe('No reading')
  })
})
