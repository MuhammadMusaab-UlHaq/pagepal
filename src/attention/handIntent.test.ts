import { describe, expect, it } from 'vitest'
import { HandIntent, measureHand, type Hand } from './handIntent.ts'

const palm: Hand = { x: 0.6, y: 0.6, pinch: 1, open: true, side: 'Left' }
const pinch = (y: number): Hand => ({ ...palm, y, open: false, pinch: 0.18 })
function armed() {
  const intent = new HandIntent()
  for (const at of [0, 100, 200, 300]) intent.frame(palm, at)
  expect(intent.state).toBe('ready')
  return intent
}

describe('one-hand reading', () => {
  it('ignores a hand already pinched when tracking starts', () => {
    const intent = new HandIntent()
    for (let i = 0; i < 8; i++) expect(intent.frame(pinch(0.9 - i * 0.1), 100 * i)).toBeUndefined()
    expect(intent.state).toBe('waiting')
  })
  it.each([1, -1])('turns once for direction %i even if the hand returns', (dir) => {
    const intent = armed()
    expect(intent.frame({ ...palm, x: 0.6 - dir * 0.12 }, 400)).toBeUndefined()
    expect(intent.frame({ ...palm, x: 0.6 - dir * 0.24 }, 500)).toEqual({ turn: dir })
    for (const at of [600, 700, 800, 900]) expect(intent.frame(palm, at)).toBeUndefined()
  })
  it('rejects slow drift, closed hands and diagonal motion', () => {
    for (const mode of ['slow', 'closed', 'diagonal']) {
      const intent = armed()
      for (let i = 1; i <= 9; i++) {
        const x = 0.6 - i * (mode === 'slow' ? 0.03 : 0.05)
        expect(
          intent.frame(
            { ...palm, x, open: mode !== 'closed', y: mode === 'diagonal' ? x : 0.6 },
            300 + i * 100,
          ),
        ).toBeUndefined()
      }
    }
  })
  it('requires rearming after a frame gap or different hand', () => {
    for (const [time, side] of [
      [701, 'Left'],
      [600, 'Right'],
    ] as const) {
      const intent = armed()
      intent.frame(pinch(0.6), 400)
      intent.frame(pinch(0.58), 500)
      expect(intent.frame({ ...pinch(0.4), side }, time)).toBeUndefined()
      expect(intent.state).toBe('waiting')
    }
  })
  it('uses pixel distances and mirrors horizontal coordinates once', () => {
    const points = Array.from({ length: 21 }, () => ({ x: 0.2, y: 0.5 }))
    expect(measureHand(points, 480, 270, 'Right')).toBeNull()
    points[17] = { x: 0.4, y: 0.5 }
    points[8] = { x: 0.2, y: 0.6 }
    const hand = measureHand(points, 480, 270, 'Right')
    expect(hand?.x).toBeCloseTo(0.7)
    expect(hand?.pinch).toBeCloseTo(27 / 96)
  })

  it.each([1, -1])('recognizes slow and fast deliberate %i swipes across variable intervals', (dir) => {
    // Fast deliberate swipe (~180 ms) under variable frame timing (90-140 ms)
    const fast = armed()
    expect(fast.frame({ ...palm, x: 0.6 - dir * 0.09 }, 390)).toBeUndefined()
    expect(fast.frame({ ...palm, x: 0.6 - dir * 0.18 }, 480)).toEqual({ turn: dir })

    // Slow deliberate swipe (~400 ms) with variable 130-210 ms gaps inside POSE_GAP_MS
    const slow = armed()
    expect(slow.frame({ ...palm, x: 0.6 - dir * 0.06 }, 440)).toBeUndefined()
    expect(slow.frame({ ...palm, x: 0.6 - dir * 0.12 }, 630)).toBeUndefined()
    expect(slow.frame({ ...palm, x: 0.6 - dir * 0.17 }, 700)).toEqual({ turn: dir })
  })

  it('rejects return motion across cooldown and unsettled movement until neutral rest settles', () => {
    const intent = armed()
    expect(intent.frame({ ...palm, x: 0.48 }, 400)).toBeUndefined()
    expect(intent.frame({ ...palm, x: 0.36 }, 500)).toEqual({ turn: 1 })
    expect(intent.state).toBe('rest')

    // Return stroke inside RETURN_MS (650 ms) and still moving at 1160 ms never triggers opposite swipe
    expect(intent.frame({ ...palm, x: 0.48 }, 750)).toBeUndefined()
    expect(intent.frame({ ...palm, x: 0.6 }, 980)).toBeUndefined()
    expect(intent.frame({ ...palm, x: 0.72 }, 1160)).toBeUndefined()
    expect(intent.state).toBe('rest')

    // Settled frames re-arm once cooldown expired, then allow a second deliberate swipe without duplicates
    expect(intent.frame({ ...palm, x: 0.72 }, 1260)).toBeUndefined()
    expect(intent.frame({ ...palm, x: 0.72 }, 1360)).toBeUndefined()
    expect(intent.state).toBe('waiting')
    expect(intent.frame({ ...palm, x: 0.72 }, 1460)).toBeUndefined()
    expect(intent.state).toBe('ready')
    expect(intent.frame({ ...palm, x: 0.62 }, 1560)).toBeUndefined()
    expect(intent.frame({ ...palm, x: 0.52 }, 1660)).toEqual({ turn: 1 })
    expect(intent.frame({ ...palm, x: 0.40 }, 1760)).toBeUndefined()
  })
})
