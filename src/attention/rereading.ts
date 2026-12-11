// Rereading as "go back and settle", for the paragraph on the reading line (scrolling) or the one the eyes are on
// (gaze). Paragraphs are numbered by their place in reading order. Going back to a paragraph before the furthest
// one reached counts as one reread once it stays current for the settle time, so quick scrolling or glancing up
// and down never counts. Deliberate jumps (outline, search, links…) never count.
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

export interface RereadDebugState {
  furthest: number | null
  settlingIndex: number | null
  settlingElapsedMs: number
  settlingTargetMs: number
  reachingIndex: number | null
  reachingElapsedMs: number
  rereadCount: number
  countedIndex: number | null
}

export class RereadTracker {
  private readonly settleMs: number
  private readonly reachAfterSettle: boolean
  private furthestIndex: number | null = null
  private settling: { index: number; since: EpochMs } | null = null
  private reaching: { index: number; since: EpochMs } | null = null // past the furthest, not yet for the settle time
  // The paragraph last counted as a reread. It counts again only after another paragraph, so a long reread
  // that loses its paragraph for a moment (unsure gaze, the gap between two pages) still counts once.
  private counted: number | null = null
  private rereads: Reread[] = []

  /**
   * `reachAfterSettle`: a paragraph past the furthest one, or the first one after a reset, counts as reached only
   * once it too stays current for the settle time. For gaze, so a glance ahead doesn't turn the paragraph being
   * read into a reread.
   */
  constructor({ settleS = REREAD_SETTLE_S, reachAfterSettle = false } = {}) {
    this.settleMs = settleS * 1000
    this.reachAfterSettle = reachAfterSettle
  }

  /** The furthest paragraph reached since the last jump, or null before the first one. */
  get furthest(): number | null {
    return this.furthestIndex
  }

  /** Read-only snapshot for the live gaze debug overlay. */
  getDebugState(now: EpochMs): RereadDebugState {
    const activeRereads = this.rereads.filter((r) => now - r.at <= REREAD_WINDOW_S * 1000).length
    return {
      furthest: this.furthestIndex,
      settlingIndex: this.settling?.index ?? null,
      settlingElapsedMs: this.settling ? Math.max(0, now - this.settling.since) : 0,
      settlingTargetMs: this.settleMs,
      reachingIndex: this.reaching?.index ?? null,
      reachingElapsedMs: this.reaching ? Math.max(0, now - this.reaching.since) : 0,
      rereadCount: activeRereads,
      countedIndex: this.counted,
    }
  }

  /**
   * The current paragraph changed; null when there is none. Returns a spot when this makes REREAD_COUNT
   * rereads of one spot, which also clears the count.
   */
  paragraphChanged(index: number | null, jump: boolean, now: EpochMs): RereadSpot | null {
    // Gaze sends its paragraph again when only whether the eyes are on the screen changes: that paragraph's
    // count keeps going rather than starting over.
    if (!jump && index !== null && (index === this.settling?.index || index === this.reaching?.index)) {
      return this.settle(now)
    }
    // The paragraph being left may have settled since the last tick.
    const spot = this.settle(now)
    this.settling = null
    this.reaching = null
    if (index === null) return spot
    if (index !== this.counted) this.counted = null
    const furthest = this.furthestIndex
    const ahead = furthest === null || index > furthest
    if (jump || (ahead && !this.reachAfterSettle)) {
      this.reach(index)
    } else if (ahead) {
      this.reaching = { index, since: now }
    } else if (index < furthest && index !== this.counted) {
      this.settling = { index, since: now }
    }
    return spot
  }

  /** Call about once a second. Returns a spot as paragraphChanged does. */
  tick(now: EpochMs): RereadSpot | null {
    return this.settle(now)
  }

  /** The student left the page: going back or ahead that is still settling doesn't count. */
  interrupt(): void {
    this.settling = null
    this.reaching = null
  }

  /** Forgets everything, for a pause. The next paragraph reported becomes the furthest (with `reachAfterSettle`, once it settles). */
  reset(): void {
    this.furthestIndex = null
    this.settling = null
    this.reaching = null
    this.counted = null
    this.rereads = []
  }

  private reach(index: number): void {
    this.furthestIndex = index
    this.rereads = []
  }

  private settle(now: EpochMs): RereadSpot | null {
    if (this.reaching && now - this.reaching.since >= this.settleMs) {
      this.reach(this.reaching.index)
      this.reaching = null
    }
    if (!this.settling || now - this.settling.since < this.settleMs) return null
    const { index } = this.settling
    this.settling = null
    this.counted = index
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
