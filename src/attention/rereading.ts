// Rereading as "scroll back and settle". Paragraphs are numbered by their place in reading order. A scroll-back
// to a paragraph above the furthest one reached counts as one reread once it stays current for REREAD_SETTLE_S,
// so quick scrolling up and down never counts. Deliberate jumps (outline, search, links…) never count.
import type { EpochMs } from '../types.ts'
import { REREAD_COUNT, REREAD_SETTLE_S, REREAD_SPOT_PARAGRAPHS, REREAD_WINDOW_S } from './thresholds.ts'

/** Where the student keeps going back to. */
export interface RereadSpot {
  indexes: number[]    // the paragraphs reread, reading order, no repeats
  count: number        // rereads of this spot within REREAD_WINDOW_S
  firstAt: EpochMs     // when the first of them counted
}

interface Reread {
  index: number
  at: EpochMs
}

export class RereadTracker {
  private furthestIndex: number | null = null
  private settling: { index: number; since: EpochMs } | null = null
  private rereads: Reread[] = []

  /** The furthest paragraph reached since the last jump, or null before the first one. */
  get furthest(): number | null {
    return this.furthestIndex
  }

  /**
   * The current paragraph changed; null when there is none. Returns a spot when this makes REREAD_COUNT
   * rereads of one spot, which also clears the count.
   */
  paragraphChanged(index: number | null, jump: boolean, now: EpochMs): RereadSpot | null {
    // The paragraph being left may have settled since the last tick.
    const spot = this.settle(now)
    this.settling = null
    if (index === null) return spot
    if (jump || this.furthestIndex === null || index > this.furthestIndex) {
      this.furthestIndex = index
      this.rereads = []
    } else if (index < this.furthestIndex) {
      this.settling = { index, since: now }
    }
    return spot
  }

  /** Call about once a second. Returns a spot as paragraphChanged does. */
  tick(now: EpochMs): RereadSpot | null {
    return this.settle(now)
  }

  /** The student left the page: a scroll-back still settling doesn't count. */
  interrupt(): void {
    this.settling = null
  }

  /** Forgets everything, for a pause. The next paragraph reported becomes the furthest. */
  reset(): void {
    this.furthestIndex = null
    this.settling = null
    this.rereads = []
  }

  private settle(now: EpochMs): RereadSpot | null {
    if (!this.settling || now - this.settling.since < REREAD_SETTLE_S * 1000) return null
    const { index } = this.settling
    this.settling = null
    this.rereads = this.rereads.filter((reread) => now - reread.at <= REREAD_WINDOW_S * 1000)
    this.rereads.push({ index, at: now })
    const sameSpot = this.rereads.filter((reread) => Math.abs(reread.index - index) <= REREAD_SPOT_PARAGRAPHS)
    if (sameSpot.length < REREAD_COUNT) return null
    this.rereads = []
    return {
      indexes: [...new Set(sameSpot.map((reread) => reread.index))].sort((a, b) => a - b),
      count: sameSpot.length,
      firstAt: sameSpot[0].at,
    }
  }
}
