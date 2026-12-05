import { describe, expect, it } from 'vitest'
import { RereadTracker, type RereadSpot } from './rereading.ts'

const T0 = 1_000_000

/** Drives a tracker on a fake clock, ticking once a second as the session does. */
function setup(tracker = new RereadTracker()) {
  let now = T0
  const spots: RereadSpot[] = []
  return {
    tracker,
    spots,
    go(index: number | null, jump = false) {
      const spot = tracker.paragraphChanged(index, jump, now)
      if (spot) spots.push(spot)
    },
    wait(seconds: number) {
      for (let i = 0; i < seconds; i++) {
        now += 1000
        const spot = tracker.tick(now)
        if (spot) spots.push(spot)
      }
    },
  }
}

/** Reads paragraphs 0 to `last` in order, a few seconds each. */
function readUpTo(t: ReturnType<typeof setup>, last: number) {
  for (let index = 0; index <= last; index++) {
    t.go(index)
    t.wait(3)
  }
}

describe('RereadTracker', () => {
  it('counts a scroll-back once it settles for 5 s, three times at one spot makes a spot', () => {
    const t = setup()
    readUpTo(t, 6)
    for (let i = 0; i < 3; i++) {
      t.go(3)
      t.wait(5)
      t.go(6)
      t.wait(2)
    }
    expect(t.spots).toEqual([{ indexes: [3], count: 3, firstAt: T0 + 21_000 + 5000 }])
  })

  it('ignores scroll-backs that last under 5 s, as in fast scrolling up and down', () => {
    const t = setup()
    readUpTo(t, 8)
    for (let i = 0; i < 20; i++) {
      t.go(2 + (i % 5))
      t.wait(1)
      t.go(8)
      t.wait(1)
    }
    t.go(5)
    t.wait(4)
    t.go(8)
    t.wait(10)
    expect(t.spots).toEqual([])
  })

  it('counts a settled paragraph once, however long it stays', () => {
    const t = setup()
    readUpTo(t, 6)
    t.go(3)
    t.wait(60)
    t.go(4)
    t.wait(2)
    t.go(3)
    t.wait(2)
    expect(t.spots).toEqual([])
  })

  it('groups paragraphs at most one apart as one spot, and keeps others apart', () => {
    const near = setup()
    readUpTo(near, 9)
    for (const index of [3, 4, 3]) {
      near.go(index)
      near.wait(6)
    }
    expect(near.spots).toEqual([{ indexes: [3, 4], count: 3, firstAt: expect.any(Number) }])

    const apart = setup()
    readUpTo(apart, 9)
    for (const index of [2, 7, 2, 5]) {
      apart.go(index)
      apart.wait(6)
    }
    expect(apart.spots).toEqual([])
  })

  it('reading back over a passage in order is not stuck', () => {
    const t = setup()
    readUpTo(t, 9)
    for (const index of [2, 3, 4, 5, 6]) {
      t.go(index)
      t.wait(10)
    }
    expect(t.spots).toEqual([])
  })

  it('forgets rereads older than 120 s', () => {
    const t = setup()
    readUpTo(t, 6)
    t.go(3)
    t.wait(6)
    t.go(6)
    t.wait(60)
    t.go(3)
    t.wait(6)
    t.go(6)
    t.wait(60)
    t.go(3)
    t.wait(6)
    expect(t.spots).toEqual([])
  })

  it('clears the count when the student reads on past the furthest point', () => {
    const t = setup()
    readUpTo(t, 6)
    for (let i = 0; i < 2; i++) {
      t.go(3)
      t.wait(6)
    }
    t.go(7)
    expect(t.tracker.furthest).toBe(7)
    t.go(3)
    t.wait(6)
    expect(t.spots).toEqual([])
  })

  it('never counts a jump, and restarts the furthest point where it lands', () => {
    const t = setup()
    readUpTo(t, 9)
    for (let i = 0; i < 3; i++) {
      t.go(2, true)
      t.wait(10)
      t.go(9, true)
      t.wait(1)
    }
    expect(t.spots).toEqual([])

    t.go(1, true)
    expect(t.tracker.furthest).toBe(1)
    t.go(0)
    t.wait(6)
    t.go(1)
    t.go(0)
    t.wait(6)
    t.go(1)
    t.go(0)
    t.wait(6)
    expect(t.spots).toHaveLength(1)
  })

  it('clears rereads made before a jump', () => {
    const t = setup()
    readUpTo(t, 6)
    for (let i = 0; i < 2; i++) {
      t.go(3)
      t.wait(6)
    }
    t.go(6, true)
    t.go(3)
    t.wait(6)
    expect(t.spots).toEqual([])
  })

  it('counts a paragraph that settled even when it is left before the next tick', () => {
    const tracker = new RereadTracker()
    tracker.paragraphChanged(6, false, T0)
    let spot = null
    for (let i = 0; i < 3; i++) {
      const at = T0 + i * 10_000
      tracker.paragraphChanged(3, false, at)
      spot = tracker.paragraphChanged(6, false, at + 5500)
    }
    expect(spot).toEqual({ indexes: [3], count: 3, firstAt: T0 + 5500 })
  })

  it('interrupt drops a scroll-back still settling, but keeps the furthest point', () => {
    const t = setup()
    readUpTo(t, 6)
    for (let i = 0; i < 2; i++) {
      t.go(3)
      t.wait(6)
    }
    t.go(3)
    t.wait(2)
    t.tracker.interrupt()
    t.wait(10)
    expect(t.spots).toEqual([])
    expect(t.tracker.furthest).toBe(6)
  })

  it('reset forgets the furthest point', () => {
    const t = setup()
    readUpTo(t, 6)
    t.tracker.reset()
    expect(t.tracker.furthest).toBeNull()
    t.go(2)
    expect(t.tracker.furthest).toBe(2)
  })
})

describe('RereadTracker for gaze (3 s settle, a paragraph is reached only after 3 s on it)', () => {
  const gaze = () => setup(new RereadTracker({ settleS: 3, reachAfterSettle: true }))

  it('counts going back with the eyes for 3 s, three times at one spot', () => {
    const t = gaze()
    readUpTo(t, 6)
    for (let i = 0; i < 3; i++) {
      t.go(4)
      t.wait(3)
      t.go(6)
      t.wait(3)
    }
    expect(t.spots).toHaveLength(1)
    expect(t.spots[0]).toMatchObject({ indexes: [4], count: 3 })
  })

  it("doesn't let a glance ahead turn the paragraph being read into a reread", () => {
    const t = gaze()
    readUpTo(t, 5)
    for (let i = 0; i < 5; i++) {
      t.go(7) // a glance at what comes next
      t.wait(2)
      t.go(5)
      t.wait(4)
    }
    expect(t.spots).toEqual([])
    expect(t.tracker.furthest).toBe(5)
  })

  it('reaches a later paragraph once the eyes stay on it for 3 s', () => {
    const t = gaze()
    readUpTo(t, 5)
    t.go(6)
    t.wait(2)
    expect(t.tracker.furthest).toBe(5)
    t.wait(1)
    expect(t.tracker.furthest).toBe(6)
  })

  it('treats still eyes over text scrolling forward as reading on, never as rereading', () => {
    const t = gaze()
    // The paragraph under the eyes moves on every 3 s as the student scrolls.
    for (let index = 0; index < 20; index++) {
      t.go(index)
      t.wait(3)
    }
    expect(t.spots).toEqual([])
    expect(t.tracker.furthest).toBe(19)
  })

  it('counts scrolling back under still eyes once per time, not twice', () => {
    const t = gaze()
    readUpTo(t, 6)
    t.go(3)
    t.wait(10)
    t.go(6)
    t.wait(3)
    t.go(3)
    t.wait(10)
    expect(t.spots).toEqual([])
    t.go(6)
    t.wait(3)
    t.go(3)
    t.wait(3)
    expect(t.spots).toHaveLength(1)
    expect(t.spots[0].count).toBe(3)
  })

  it('keeps counting when the same paragraph is reported again, as gaze does when only on-screen changes', () => {
    const t = gaze()
    readUpTo(t, 6)
    for (let i = 0; i < 3; i++) {
      t.go(3)
      t.wait(2)
      t.go(3)
      t.wait(1)
      t.go(6)
      t.wait(1)
    }
    expect(t.spots).toHaveLength(1)
    expect(t.spots[0]).toMatchObject({ indexes: [3], count: 3 })
  })

  it('counts one long look back once, even when the eyes are unsure for a moment and found on it again', () => {
    const t = gaze()
    readUpTo(t, 6)
    for (let i = 0; i < 3; i++) {
      t.go(3)
      t.wait(4)
      t.go(null) // unsure which paragraph, for a moment
      t.wait(1)
    }
    expect(t.spots).toEqual([])
    // Back on another paragraph in between, going back counts again.
    for (let i = 0; i < 2; i++) {
      t.go(6)
      t.wait(1)
      t.go(3)
      t.wait(3)
    }
    expect(t.spots).toHaveLength(1)
    expect(t.spots[0].count).toBe(3)
  })

  it('reaches the first paragraph after a reset only once the eyes stay on it, so a first glance lower down is no furthest point', () => {
    const t = gaze()
    t.go(5) // after a jump to paragraph 3, the eyes first rest lower down
    t.wait(1)
    t.go(3)
    t.wait(3)
    expect(t.tracker.furthest).toBe(3)
    t.go(4)
    t.wait(3)
    expect(t.tracker.furthest).toBe(4)
    expect(t.spots).toEqual([])
  })

  it('forgets a glance ahead that was interrupted', () => {
    const t = gaze()
    readUpTo(t, 5)
    t.go(8)
    t.wait(2)
    t.tracker.interrupt()
    t.wait(5)
    expect(t.tracker.furthest).toBe(5)
  })
})
