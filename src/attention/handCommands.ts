import { OneEuroFilter2D } from './oneEuro.ts'
import { PINCH_ENTER, PINCH_RELEASE, POSE_GAP_MS, type HandState } from './handIntent.ts'

type Point = { x: number; y: number }
type Sign = 'up' | 'down' | 'victory' | 'point' | 'hold'
export type HandCommand =
  { kind: Sign; point: Point } | { kind: 'zoom'; direction: 1 | -1 } | { kind: 'clear' }
export interface Features {
  sign: Sign | null
  point: Point
  pair?: { gap: number; released: boolean; pinched: boolean; stillPinched?: boolean }
}

export function features(hands: Point[][], width: number, height: number): Features | null {
  if (!hands.length) return null
  const dist = (a: Point, b: Point) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height)
  const palm = (p: Point[]) => dist(p[5], p[17])
  if (hands.some((p) => palm(p) < 22)) return null
  const p = hands[0]
  const point = { x: 1 - p[8].x, y: p[8].y }
  if (hands.length === 2) {
    const ratios = hands.map((h) => dist(h[4], h[8]) / palm(h))
    return {
      point,
      sign: null,
      pair: {
        gap: dist(p[8], hands[1][8]) / width,
        released: ratios.every((r) => r > PINCH_RELEASE),
        pinched: ratios.every((r) => r <= PINCH_ENTER),
        stillPinched: ratios.every((r) => r < PINCH_RELEASE),
      },
    }
  }
  const [index, middle, ring, little] = [8, 12, 16, 20].map(
    (i) => dist(p[i], p[0]) > dist(p[i - 2], p[0]) + palm(p) * 0.23,
  )
  let sign: Sign | null = null
  if (!ring && !little) {
    if (index) sign = middle ? 'victory' : 'point'
    else if (
      !middle &&
      Math.abs(p[4].y - p[2].y) * height > palm(p) * 0.55 &&
      Math.abs(p[4].x - p[2].x) * width < Math.abs(p[4].y - p[2].y) * height * 0.75
    )
      sign = p[4].y < p[2].y ? 'up' : 'down'
  }
  return { point, sign }
}

const SIGN_MS = 350
const HOLD_MS = 500
const HOLD_DRIFT = 0.075
const RELEASE_MS = 200
const ZOOM_STEP = 0.085

export class HandCommands {
  private readonly cursor = new OneEuroFilter2D({ minCutoff: 1.2, beta: 7, medianWindow: 1 })
  private sign: Sign | null = null
  private since = 0
  private locked = true
  private last = -Infinity
  private origin: Point | null = null
  private gap: number | null = null
  private armed = false
  private zoomAt = 0
  private neutralAt: number | null = null

  get progress() {
    if (!this.sign) return 0
    return Math.min(1, (this.last - this.since) / (this.sign === 'hold' ? HOLD_MS : SIGN_MS))
  }

  get needsRelease() {
    return this.locked
  }

  get candidate() {
    return this.sign
  }

  frame(f: Features | null, state: HandState, at: number): HandCommand | undefined {
    if (!f || at - this.last > POSE_GAP_MS) {
      this.locked = true
      this.neutralAt = null
      this.sign = null
      this.armed = false
      this.gap = null
    }
    this.last = at
    if (!f) return { kind: 'clear' }
    if (f.pair) {
      this.locked = true
      this.neutralAt = null
      this.sign = null
      if (f.pair.released) {
        this.armed = true
        this.gap = null
      }
      if (!this.armed || !(f.pair.pinched || (this.gap !== null && f.pair.stillPinched))) {
        this.gap = null
        return { kind: 'clear' }
      }
      this.gap ??= f.pair.gap
      const change = f.pair.gap - this.gap
      if (Math.abs(change) < ZOOM_STEP || at - this.zoomAt < 350) return
      this.zoomAt = at
      this.gap = f.pair.gap
      return { kind: 'zoom', direction: change > 0 ? 1 : -1 }
    }
    this.gap = null
    this.armed = false
    const sign = state === 'pinch' ? 'hold' : state === 'ready' ? f.sign : null
    if (!sign) {
      this.sign = null
      if (!f.sign && (state === 'ready' || state === 'neutral')) {
        this.neutralAt ??= at
        if (at - this.neutralAt >= RELEASE_MS) this.locked = false
      } else this.neutralAt = null
      return { kind: 'clear' }
    }
    this.neutralAt = null
    if (this.locked) return
    if (sign !== this.sign) {
      this.sign = sign
      this.since = at
      this.origin = f.point
      this.cursor.reset()
    }
    if (
      sign === 'hold' &&
      this.origin &&
      Math.hypot(f.point.x - this.origin.x, f.point.y - this.origin.y) > HOLD_DRIFT
    ) {
      this.locked = true
      this.sign = null
      return { kind: 'clear' }
    }
    const point = sign === 'point' ? this.cursor.filter(at, f.point.x, f.point.y) : f.point
    if (this.progress < 1) return
    if (sign !== 'point') this.locked = true
    return { kind: sign, point }
  }
}
