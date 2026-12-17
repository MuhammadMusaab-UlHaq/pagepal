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
  it('ignores pinch jitter and releases with hysteresis', () => {
    const intent = armed()
    intent.frame(pinch(0.6), 400)
    expect(intent.frame(pinch(0.58), 500)).toBeUndefined()
    expect(intent.frame(pinch(0.59), 600)).toBeUndefined()
    expect(intent.frame({ ...pinch(0.5), pinch: 0.39 }, 700)).toEqual({ drag: 0.12 })
    expect(intent.frame({ ...pinch(0.4), pinch: 0.56 }, 800)).toBeUndefined()
    expect(intent.state).toBe('waiting')
  })
  it('moves the page in both directions and stops on loss', () => {
    const intent = armed()
    intent.frame(pinch(0.6), 400)
    intent.frame(pinch(0.58), 500)
    expect(intent.frame(pinch(0.54), 600)).toMatchObject({ drag: expect.any(Number) })
    expect(intent.frame(pinch(0.64), 700)).toEqual({ drag: -0.12 })
    intent.frame(null, 800)
    expect(intent.frame(pinch(0.4), 900)).toBeUndefined()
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
})
it('keeps a pinch when the remaining fingers stay extended', () => {
  const intent = armed()
  for (const at of [400, 500, 600]) intent.frame({ ...palm, pinch: 0.39 }, at)
  expect(intent.state).toBe('pinch')
  expect(intent.frame({ ...palm, pinch: 0.45, y: 0.5 }, 700)).toEqual({ drag: 0.12 })
})

it('does not scroll when a completed hold moves before release', () => {
  const intent = armed()
  intent.frame(pinch(0.6), 400)
  intent.finishHold()
  for (const at of [500, 600, 700]) expect(intent.frame(pinch(0.4), at)).toBeUndefined()
  expect(intent.state).toBe('waiting')
})
