import { describe, expect, it } from 'vitest'
import type { Section } from '../types.ts'
import { ContextLayer } from './contextLayer.ts'
import { GazeTracker, locateParagraphInLayout, type ViewportLayout } from './gaze.ts'
import { HandCommands, type Features } from './handCommands.ts'
import { HandIntent, type Hand } from './handIntent.ts'
import { GAZE_REREAD_SETTLE_S, RECAP_AFTER_AWAY_S, REREAD_COUNT, SIGNAL_PERSIST_S } from './thresholds.ts'

function makeSections(count = 8): Section[] {
  return [
    {
      id: 'sec-1',
      title: 'Section 1',
      titleBox: null,
      paragraphs: Array.from({ length: count }, (_, i) => ({
        id: `p${i}`,
        page: Math.floor(i / 4) + 1,
        text: `Paragraph ${i} sample text for integrated testing.`,
        boxes: [{ page: Math.floor(i / 4) + 1, left: 0.1, top: 0.1 + (i % 4) * 0.2, right: 0.9, bottom: 0.25 + (i % 4) * 0.2 }],
      })),
    },
  ]
}

const openPalm = (x = 0.6): Hand => ({ x, y: 0.5, pinch: 1, open: true, side: 'Right' })

function armedSwipeIntent() {
  const intent = new HandIntent()
  for (const t of [0, 100, 200, 300]) intent.frame(openPalm(0.6), t)
  return intent
}

describe('integrated reading experience', () => {
  it('clears stale gaze votes on navigation so gaze locks immediately onto the new visible paragraph', () => {
    const tracker = new GazeTracker()
    for (let i = 0; i < 10; i++) tracker.frame(1000 + i * 33, { paragraphId: 'p0', onScreen: true })
    expect(tracker.currentParagraphId).toBe('p0')

    // Simulated page turn / jump resets recent samples without losing calibration
    tracker.reset()
    expect(tracker.currentParagraphId).toBeNull()
    expect(tracker.frame(1400, { paragraphId: 'p4', onScreen: true })).toBeNull()
    expect(tracker.frame(1433, { paragraphId: 'p4', onScreen: true })).toBeNull()
    const next = tracker.frame(1466, { paragraphId: 'p4', onScreen: true })
    expect(next).toEqual({ type: 'gaze', at: 1466, paragraphId: 'p4', onScreen: true })
    expect(tracker.currentParagraphId).toBe('p4')
  })

  it('tracks reflowed and scrolled paragraph coordinates after sidebar resize and font reflow', () => {
    const beforeReflow: ViewportLayout = {
      viewport: { left: 40, right: 860, top: 60, bottom: 760 },
      paragraphs: [
        { id: 'p0', index: 0, left: 160, right: 740, top: 90, bottom: 240 },
        { id: 'p1', index: 1, left: 160, right: 740, top: 270, bottom: 430 },
      ],
    }
    expect(locateParagraphInLayout({ x: 400, y: 200 }, beforeReflow)).toBe('p0')

    // Sidebar expands + text reflows + user scrolls so p0 is off-screen and p2 moves into y = 200
    const afterReflowAndScroll: ViewportLayout = {
      viewport: { left: 40, right: 1020, top: 60, bottom: 760 },
      paragraphs: [
        { id: 'p1', index: 1, left: 220, right: 840, top: 70, bottom: 170 },
        { id: 'p2', index: 2, left: 220, right: 840, top: 185, bottom: 350 },
      ],
    }
    expect(locateParagraphInLayout({ x: 400, y: 200 }, afterReflowAndScroll)).toBe('p2')
  })

  it('maps swipe left forward, swipe right backward, and prevents return-stroke duplicates', () => {
    const intent = armedSwipeIntent()
    expect(intent.frame(openPalm(0.49), 400)).toBeUndefined()
    // Mirrored x decreases => swipe left => turn +1 (forward)
    expect(intent.frame(openPalm(0.38), 500)).toEqual({ turn: 1 })
    // Return stroke back across cooldown never triggers a backward page turn
    expect(intent.frame(openPalm(0.50), 750)).toBeUndefined()
    expect(intent.frame(openPalm(0.62), 1000)).toBeUndefined()

    const rightIntent = armedSwipeIntent()
    expect(rightIntent.frame(openPalm(0.71), 400)).toBeUndefined()
    // Mirrored x increases => swipe right => turn -1 (backward)
    expect(rightIntent.frame(openPalm(0.82), 500)).toEqual({ turn: -1 })
    expect(rightIntent.frame(openPalm(0.65), 800)).toBeUndefined()
  })

  it('keeps active offers open during navigation and responds once per deliberate thumb hold', () => {
    const t0 = 10_000
    const layer = new ContextLayer(makeSections(6), { now: t0, makeId: () => 'offer-1' })
    layer.setGazeInUse(true)
    layer.signal({ type: 'scroll', at: t0, currentParagraphId: 'p0', jump: true })
    layer.signal({ type: 'gaze', at: t0 + 1000, paragraphId: 'p2', onScreen: true })
    layer.tick(t0 + (GAZE_REREAD_SETTLE_S + 1) * 1000)

    // 3 deliberate gaze rereads on p0 trigger an explain offer
    let now = t0 + 6000
    let offeredId: string | null = null
    for (let k = 0; k < REREAD_COUNT; k++) {
      layer.signal({ type: 'gaze', at: now, paragraphId: 'p0', onScreen: true })
      const out = layer.tick(now + GAZE_REREAD_SETTLE_S * 1000 + 200)
      const offerOut = out.find((o) => o.type === 'interventionOffered')
      if (offerOut && offerOut.type === 'interventionOffered') offeredId = offerOut.intervention.id
      layer.signal({ type: 'gaze', at: now + 4500, paragraphId: 'p1', onScreen: true })
      now += 6000
    }
    expect(offeredId).toBe('offer-1')
    expect(layer.offer?.id).toBe('offer-1')

    // Scrolling / swipe navigation does not automatically answer or dismiss the offer
    layer.signal({ type: 'scroll', at: now + 500, currentParagraphId: 'p2', jump: false })
    expect(layer.offer?.id).toBe('offer-1')

    // Thumbs-up accepts the active offer once and requires neutral release before firing again
    const commands = new HandCommands()
    const up: Features = { center: { x: 0.5, y: 0.5 }, side: 'Right', sign: 'up' }
    for (const ms of [0, 100, 200, 300, 400, 500]) expect(commands.frame(up, ms)).toBeUndefined()
    const cmd = commands.frame(up, 600)
    expect(cmd).toEqual({ kind: 'up' })
    expect(commands.frame(up, 750)).toBeUndefined() // continuous hold produces no duplicate

    const answered = layer.answer(offeredId!, cmd?.kind === 'up' ? 'accepted' : 'notNow', now + 1000)
    expect(answered).toEqual([
      { type: 'interventionAnswered', at: now + 1000, interventionId: 'offer-1', response: 'accepted' },
    ])
    expect(layer.offer).toBeNull()
  })

  it('distinguishes sequential reading, skipping, jumps, brief look-aways, tab switches, and camera recovery', () => {
    const t0 = 50_000
    let seq = 0
    const layer = new ContextLayer(makeSections(8), { now: t0, makeId: () => `id-${++seq}` })
    layer.setGazeInUse(true)
    layer.signal({ type: 'scroll', at: t0, currentParagraphId: 'p0', jump: true })

    // 1. Sequential advance + 3. skipping forward cause no stuck/explain
    for (const [dt, pid] of [
      [2000, 'p1'],
      [6000, 'p4'], // skip forward from p1 to p4
    ] as const) {
      const out = layer.signal({ type: 'gaze', at: t0 + dt, paragraphId: pid, onScreen: true })
      expect(out.some((e) => e.type === 'interventionOffered')).toBe(false)
      expect(layer.currentState).toBe('focused')
    }
    // Wait long enough for p4 to become furthest
    layer.tick(t0 + 10_000)
    expect(layer.getDebugState(t0 + 10_000).gazeReread.furthest).toBe(4)

    // 4. Returning briefly (< GAZE_REREAD_SETTLE_S) counts 0 rereads; settling >= 3 s counts 1 (no offer yet)
    layer.signal({ type: 'gaze', at: t0 + 11_000, paragraphId: 'p2', onScreen: true })
    layer.signal({ type: 'gaze', at: t0 + 12_500, paragraphId: 'p4', onScreen: true })
    expect(layer.getDebugState(t0 + 12_500).gazeReread.rereadCount).toBe(0)

    layer.signal({ type: 'gaze', at: t0 + 13_000, paragraphId: 'p2', onScreen: true })
    layer.tick(t0 + 16_500)
    expect(layer.getDebugState(t0 + 16_500).gazeReread.rereadCount).toBe(1)

    // 5. Explicit jump resets reread counter so navigation isn't treated as rereading
    layer.signal({ type: 'scroll', at: t0 + 17_000, currentParagraphId: 'p5', jump: true })
    expect(layer.getDebugState(t0 + 17_000).gazeReread.rereadCount).toBe(0)

    // 6 & 8. Brief look-away / temporary face loss < SIGNAL_PERSIST_S recovers with zero intervention
    layer.signal({ type: 'headPose', at: t0 + 20_000, pose: 'noFace' })
    layer.tick(t0 + 24_000)
    expect(layer.currentState).toBe('focused')
    const backBrief = layer.signal({ type: 'headPose', at: t0 + 25_000, pose: 'facing' })
    expect(backBrief).toEqual([])

    // Tracking failure during an active stretch clears cleanly without triggering a recap
    layer.signal({ type: 'headPose', at: t0 + 30_000, pose: 'turnedAway' })
    layer.tick(t0 + 30_000 + (SIGNAL_PERSIST_S + 2) * 1000)
    expect(layer.currentState).toBe('drifted')
    const stopped = layer.cameraStopped(t0 + 45_000, 'failed')
    expect(stopped.some((e) => e.type === 'interventionOffered')).toBe(false)
    expect(layer.currentState).toBe('focused')

    // 9. Tab switch >= RECAP_AFTER_AWAY_S moves to drifted and offers recap on return
    const awayAt = t0 + 50_000
    layer.signal({ type: 'pageVisibility', at: awayAt, visible: false })
    layer.signal({ type: 'windowFocus', at: awayAt, focused: false })
    const backAt = awayAt + (RECAP_AFTER_AWAY_S + 5) * 1000
    layer.signal({ type: 'pageVisibility', at: backAt, visible: true })
    const ret = layer.signal({ type: 'windowFocus', at: backAt, focused: true })
    expect(ret.some((e) => e.type === 'interventionOffered' && e.intervention.kind === 'recap')).toBe(true)
  })
})
