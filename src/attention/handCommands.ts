import { POSE_GAP_MS, STALE_MS } from './handIntent.ts'

type Point = { x: number; y: number }
export type Thumb = 'up' | 'down'
export interface Features {
  sign: Thumb | null
  side: string
  center: Point
}
export type HandCommand = { kind: Thumb } | { kind: 'clear' }
const HOLD_MS = 450
const MAX_RETURN_DISTANCE = 0.19

export function features(p: Point[], width: number, height: number, side: string): Features {
  const dist = (a: number, b: number) =>
    Math.hypot((p[a].x - p[b].x) * width, (p[a].y - p[b].y) * height)
  const palm = dist(5, 17)
  const folded = [8, 12, 16, 20].every(i => dist(i, 0) <= dist(i - 2, 0) + palm * 0.23)
  const dy = (p[4].y - p[2].y) * height
  const vertical = Math.abs(dy) > palm * 0.55 && Math.abs(p[4].x - p[2].x) * width < Math.abs(dy) * 0.75
  return { side, center: p[9], sign: folded && vertical ? (dy < 0 ? 'up' : 'down') : null }
}

export class HandCommands {
  candidate: Thumb | null = null
  progress = 0
  private lastSeen = -Infinity
  private previous: Features | null = null
  private missing = false
  private locked = false

  frame(f: Features | null, at: number): HandCommand | undefined {
    const gap = at - this.lastSeen
    const previous = this.previous
    if (!f && gap <= POSE_GAP_MS) {
      this.missing = true
      return
    }
    const same = f && previous && f.side === previous.side && f.sign === previous.sign &&
      gap <= POSE_GAP_MS && Math.hypot(f.center.x - previous.center.x, f.center.y - previous.center.y) < MAX_RETURN_DISTANCE
    this.previous = f
    this.lastSeen = at
    if (!same) this.progress = 0
    this.candidate = f?.sign ?? null
    if (!this.candidate) {
      this.locked = false
      return { kind: 'clear' }
    }
    if (this.locked) return
    // The first frame after a dropout verifies the hand but earns no hold time.
    if (same && !this.missing && gap > 0 && gap < STALE_MS)
      this.progress = Math.min(1, this.progress + gap / HOLD_MS)
    this.missing = false
    if (this.progress < 1) return
    this.locked = true
    return { kind: this.candidate }
  }
}
