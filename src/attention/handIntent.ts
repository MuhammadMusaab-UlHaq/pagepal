export interface Hand {
  x: number
  y: number
  pinch: number
  open: boolean
  side: string
}

type Point = { x: number; y: number }
export function measureHand(points: Point[], width: number, height: number, side: string): Hand | null {
  const distance = (a: number, b: number) =>
    Math.hypot((points[a].x - points[b].x) * width, (points[a].y - points[b].y) * height)
  const palm = distance(5, 17)
  if (palm < 22) return null
  // Mirror once, so moving left in the student's view advances a page.
  return {
    x: 1 - (points[5].x + points[17].x) / 2,
    y: (points[4].y + points[8].y) / 2,
    pinch: distance(4, 8) / palm,
    open: [8, 12, 16, 20].every((tip) => distance(tip, 0) > distance(tip - 2, 0) + palm * 0.22),
    side,
  }
}

export const STALE_MS = 200
// Allow camera cadence jitter at 8 Hz while keeping the shorter movement cutoff.
export const POSE_GAP_MS = 320
const NEUTRAL_MS = 250
const PINCH_MS = 120
const SWIPE_MS = 500
const COOLDOWN_MS = 400
export const PINCH_ENTER = 0.4
export const PINCH_RELEASE = 0.53
const DRAG_START = 0.04
const DIAGONAL_CANCEL = 0.06
const SWIPE_DISTANCE = 0.2
const JITTER = 0.005

export type HandAction = { drag: number } | { turn: 1 | -1 }
export type HandState = 'waiting' | 'neutral' | 'ready' | 'pinch' | 'drag' | 'rest'

export class HandIntent {
  state: HandState = 'waiting'
  private last = -Infinity
  private previous: Hand | null = null
  private lastSeen = -Infinity
  private start: Hand | null = null
  private since = 0
  private anchor = 0
  private swipeSamples: { x: number; y: number; at: number }[] = []

  reset() {
    this.previous = this.start = null
    this.swipeSamples = []
    this.state = 'waiting'
    this.last = this.lastSeen = -Infinity
  }

  finishHold() {
    // A confirmed hold consumes the pinch until the fingers separate.
    if (this.state === 'pinch') this.reset()
  }

  frame(hand: Hand | null, at: number): HandAction | undefined {
    if (at <= this.last) return
    // Bridge a single missed detection only while idle. Never continue a drag across a gap.
    if (!hand && this.state === 'ready' && at - this.lastSeen < STALE_MS) {
      this.swipeSamples = []
      this.last = at
      return
    }
    if (
      !hand ||
      at - this.last > (this.state === 'drag' || this.state === 'pinch' ? STALE_MS : POSE_GAP_MS) ||
      (this.previous &&
        (hand.side !== this.previous.side ||
          Math.hypot(hand.x - this.previous.x, hand.y - this.previous.y) > 0.32))
    ) {
      this.reset()
    }
    this.last = at
    this.previous = hand
    if (!hand) return
    this.lastSeen = at

    if (this.state === 'rest') {
      if (at - this.since < COOLDOWN_MS) return
      this.state = 'waiting'
    }
    if (this.state === 'waiting' || this.state === 'neutral') {
      if (hand.pinch < (this.state === 'neutral' ? PINCH_ENTER : PINCH_RELEASE)) {
        this.state = 'waiting'
        return
      }
      if (this.state === 'waiting') {
        this.since = at
        this.state = 'neutral'
      }
      if (at - this.since < NEUTRAL_MS) return
      this.state = 'ready'
    }
    if (this.state === 'ready') {
      if (hand.pinch <= PINCH_ENTER) {
        this.swipeSamples = []
        this.state = 'pinch'
        this.start = hand
        this.since = at
      } else if (!hand.open || hand.pinch < PINCH_RELEASE) {
        this.swipeSamples = []
      } else {
        this.swipeSamples = this.swipeSamples.filter((sample) => at - sample.at <= SWIPE_MS)
        this.swipeSamples.push({ x: hand.x, y: hand.y, at })
        const first = this.swipeSamples[0]
        const dx = hand.x - first.x
        if (
          this.swipeSamples.length >= 3 &&
          Math.abs(dx) >= SWIPE_DISTANCE &&
          Math.abs(dx) > 2 * Math.abs(hand.y - first.y)
        ) {
          this.state = 'rest'
          this.since = at
          this.swipeSamples = []
          return { turn: dx < 0 ? 1 : -1 }
        }
      }
      return
    }
    // The three free fingers can stay extended throughout a pinch.
    if (hand.pinch >= PINCH_RELEASE) {
      this.reset()
      return
    }
    if (this.state === 'pinch' && this.start) {
      const travel = Math.abs(hand.y - this.start.y)
      if (at - this.since < PINCH_MS || travel < DRAG_START) return
      if (travel < 2 * Math.abs(hand.x - this.start.x)) {
        if (travel < DIAGONAL_CANCEL) return
        this.reset()
        return
      }
      this.state = 'drag'
      this.anchor = this.start.y + Math.sign(hand.y - this.start.y) * DRAG_START
    }
    if (this.state === 'drag') {
      const delta = this.anchor - hand.y
      if (Math.abs(delta) <= JITTER) return
      this.anchor = hand.y + Math.sign(delta) * JITTER
      return { drag: Math.max(-0.12, Math.min(0.12, delta * 2.5)) }
    }
  }
}
