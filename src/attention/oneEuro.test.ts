import { describe, expect, it } from 'vitest'
import { OneEuroFilter, OneEuroFilter2D } from './oneEuro.ts'

describe('OneEuroFilter', () => {
  it('heavily smooths high-frequency jitter in normalized [0..1] coordinates', () => {
    const filter = new OneEuroFilter({ minCutoff: 0.6, beta: 0.4 })
    const raw = Array.from({ length: 60 }, (_, i) => 0.5 + (i % 2 === 0 ? 0.03 : -0.03))
    const filtered = raw.map((v, i) => filter.filter(i * 33, v))
    const rawSpread = Math.max(...raw.slice(20)) - Math.min(...raw.slice(20))
    const filteredSpread = Math.max(...filtered.slice(20)) - Math.min(...filtered.slice(20))
    expect(filteredSpread).toBeLessThan(rawSpread * 0.2)
  })

  it('tracks a large saccade with zero overshoot', () => {
    const filter = new OneEuroFilter({ minCutoff: 0.6, beta: 0.4 })
    for (let i = 0; i < 15; i++) filter.filter(i * 33, 0.2)
    const outputs: number[] = []
    for (let i = 15; i < 60; i++) outputs.push(filter.filter(i * 33, 0.8))
    expect(Math.max(...outputs)).toBeLessThanOrEqual(0.8)
    expect(outputs[outputs.length - 1]).toBeGreaterThan(0.78)
  })

  it('rejects a 1-frame vertical spike and keeps post-blink gaps bounded', () => {
    const filter = new OneEuroFilter2D({ minCutoff: 0.6, minCutoffY: 0.45, beta: 0.4, betaY: 0.3, medianWindow: 3 })
    filter.filter(0, 0.5, 0.3)
    filter.filter(33, 0.5, 0.3)
    const spiked = filter.filter(66, 0.5, 0.9) // 1-frame pre-blink spike
    expect(Math.abs(spiked.y - 0.3)).toBeLessThan(0.02)

    // Blink gap (450 ms): clear median window and emit a slightly drooping first recovery frame
    filter.clearWindow()
    const afterBlink = filter.filter(516, 0.5, 0.55)
    // Capped dt keeps the jump small instead of letting a huge dt leap straight to 0.55
    expect(afterBlink.y).toBeLessThan(0.38)
  })

  it('handles identical timestamps and reset cleanly', () => {
    const filter = new OneEuroFilter2D()
    expect(filter.filter(100, 0.2, 0.4)).toEqual({ x: 0.2, y: 0.4 })
    filter.filter(100, 0.25, 0.45)
    filter.reset()
    expect(filter.filter(500, 0.8, 0.6)).toEqual({ x: 0.8, y: 0.6 })
  })
})
