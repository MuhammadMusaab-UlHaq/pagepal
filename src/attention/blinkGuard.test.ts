import { describe, expect, it } from 'vitest'
import { BlinkGuard } from './blinkGuard.ts'

describe('BlinkGuard', () => {
  it('allows steady downward gaze and catches sharp blinks with post-blink holdover', () => {
    const guard = new BlinkGuard({ postBlinkHoldMs: 250 })

    // Downward gaze can nudge eyeBlink blendshapes up to ~0.38 steadily without being a blink
    expect(guard.check(0, { blinkScore: 0.36, headSteady: true })).toBe('ok')
    expect(guard.check(33, { blinkScore: 0.38, headSteady: true })).toBe('ok')

    // Sharp blink > 0.50 triggers 'blink' and holds for 250 ms while the lid reopens
    expect(guard.check(66, { blinkScore: 0.62, headSteady: true })).toBe('blink')
    expect(guard.check(150, { blinkScore: 0.1, headSteady: true })).toBe('postBlink')
    expect(guard.check(300, { blinkScore: 0.1, headSteady: true })).toBe('postBlink')
    expect(guard.check(320, { blinkScore: 0.1, headSteady: true })).toBe('ok')

    // Rapid +0.25 spike catches closing onset before blinkScore crosses 0.50
    expect(guard.check(353, { blinkScore: 0.35, headSteady: true })).toBe('blink')
    expect(guard.check(620, { blinkScore: 0.1, headSteady: false })).toBe('headMotion')
  })
})
