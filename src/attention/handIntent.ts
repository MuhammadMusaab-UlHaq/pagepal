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
    y: (points[5].y + points[17].y) / 2,
    pinch: distance(4, 8) / palm,
    open: [8, 12, 16, 20].filter((tip) => distance(tip, 0) > distance(tip - 2, 0) + palm * 0.22).length >= 3,
    side,
  }
}

export const STALE_MS = 200
export const POSE_GAP_MS = 320
const SWIPE_MS = 450
const SWIPE_DISTANCE = 0.15
const RETURN_MS = 650
const MIN_REST_SETTLED_FRAMES = 2
const SETTLED_DISTANCE = 0.045
const MIN_FINGER_GAP = 0.43

export type HandAction = { turn: 1 | -1 }
export type HandState = 'waiting' | 'ready' | 'rest'

export class HandIntent {
  state: HandState = 'waiting'
  private samples: (Hand & { at: number })[] = []
  private lastTurn = -Infinity
  private lastX: number | null = null
  private restSettledFrames = 0

  reset() {
    this.samples = []
    this.state = 'waiting'
    this.lastX = null
    this.lastTurn = -Infinity
    this.restSettledFrames = 0
  }

  frame(hand: Hand | null, at: number): HandAction | undefined {
    if (!hand?.open || hand.pinch < MIN_FINGER_GAP) {
      this.samples = []
      this.lastX = null
      this.restSettledFrames = 0
      this.state = 'waiting'
      return
    }
    const moving = this.lastX !== null && Math.abs(hand.x - this.lastX) > SETTLED_DISTANCE
    this.lastX = hand.x
    // Ignore the return stroke until cooldown expires and two consecutive settled frames confirm rest.
    if (at - this.lastTurn < RETURN_MS) {
      this.restSettledFrames = 0
      this.state = 'rest'
      return
    }
    if (this.state === 'rest') {
      this.restSettledFrames = moving ? 0 : this.restSettledFrames + 1
      if (this.restSettledFrames < MIN_REST_SETTLED_FRAMES) return
    }
    const prev = this.samples.at(-1)
    // A palm crossing back into view can look like an opposite swipe; allow gaps up to POSE_GAP_MS.
    if (!prev || prev.side !== hand.side || at - prev.at > POSE_GAP_MS ||
        Math.hypot(hand.x - prev.x, hand.y - prev.y) > 0.32 ||
        (this.state === 'waiting' && moving)) {
      this.samples = [{ ...hand, at }]
      this.state = 'waiting'
      return
    }
    this.state = 'ready'
    this.samples = this.samples.filter(s => at - s.at <= SWIPE_MS)
    this.samples.push({ ...hand, at })
    const first = this.samples[0]
    const dx = hand.x - first.x
    if (this.samples.length < 3 || Math.abs(dx) < SWIPE_DISTANCE ||
      Math.abs(dx) < 2 * Math.abs(hand.y - first.y)) return
    this.samples = []
    this.state = 'rest'
    this.restSettledFrames = 0
    this.lastTurn = at
    return { turn: dx < 0 ? 1 : -1 }
  }
}
