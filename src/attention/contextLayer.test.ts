import { describe, expect, it } from 'vitest'
import type { Section, Signal } from '../types.ts'
import { ContextLayer, formatDuration, type LayerOutput } from './contextLayer.ts'

const T0 = 1_000_000

function section(id: string, title: string | null, first: number, last: number): Section {
  const paragraphs = []
  for (let n = first; n <= last; n++) {
    paragraphs.push({ id: `p${n}`, text: 'Text.', page: 1, boxes: [{ page: 1, left: 72, bottom: 600, right: 500, top: 620 }] })
  }
  return { id, title, titleBox: null, paragraphs }
}

// Three sections of five paragraphs: p1–p5 (before the first heading), p6–p10 and p11–p15.
const SECTIONS = [section('s1', null, 1, 5), section('s2', 'Method', 6, 10), section('s3', 'Results', 11, 15)]

type SignalInput = Signal extends infer S ? (S extends Signal ? Omit<S, 'at'> : never) : never

/** Drives a layer on a fake clock, ticking once a second as the session does. */
function setup(sections: Section[] = SECTIONS) {
  let now = T0
  let ids = 0
  const layer = new ContextLayer(sections, { now, makeId: () => `i${++ids}` })
  const outputs: LayerOutput[] = []
  const t = {
    layer,
    outputs,
    get now() {
      return now
    },
    send(signal: SignalInput) {
      outputs.push(...layer.signal({ ...signal, at: now } as Signal))
    },
    read(paragraphId: string | null, jump = false) {
      t.send({ type: 'scroll', currentParagraphId: paragraphId, jump })
    },
    /** `input`: the student moves the mouse every second meanwhile. */
    wait(seconds: number, { input = false } = {}) {
      for (let i = 0; i < seconds; i++) {
        now += 1000
        if (input) t.send({ type: 'activity' })
        outputs.push(...layer.tick(now))
      }
    },
    leave(how: 'tab' | 'app' = 'tab') {
      if (how === 'tab') t.send({ type: 'pageVisibility', visible: false })
      else t.send({ type: 'windowFocus', focused: false })
    },
    come_back(how: 'tab' | 'app' = 'tab') {
      if (how === 'tab') t.send({ type: 'pageVisibility', visible: true })
      else t.send({ type: 'windowFocus', focused: true })
    },
    states() {
      return outputs.flatMap((output) => (output.type === 'stateChanged' ? [output.state] : []))
    },
    offers() {
      return outputs.flatMap((output) => (output.type === 'interventionOffered' ? [output] : []))
    },
    answers() {
      return outputs.flatMap((output) => (output.type === 'interventionAnswered' ? [output] : []))
    },
    clear() {
      outputs.length = 0
    },
  }
  return t
}

/** Reads p1 to p<last> in order, `seconds` each, with input meanwhile. */
function readThrough(t: ReturnType<typeof setup>, last: number, seconds = 5) {
  for (let n = 1; n <= last; n++) {
    t.read(`p${n}`)
    t.wait(seconds, { input: true })
  }
}

describe('on another tab or app', () => {
  it('a 5 s glance at another tab: nothing', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(5)
    t.come_back()
    t.wait(5)
    expect(t.outputs).toEqual([])
  })

  it('a 20 s lookup: drifted, then focused, but no recap', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(20)
    t.come_back()
    expect(t.outputs).toEqual([
      { type: 'stateChanged', at: T0 + 25_000, state: 'drifted', reason: 'On another tab or app for 10 seconds' },
      { type: 'stateChanged', at: T0 + 35_000, state: 'focused', reason: 'Back after 20 seconds on another tab or app' },
    ])
  })

  it('DevTools, a system popup or a notification that takes focus for under 10 s: nothing', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave('app')
    t.wait(9)
    t.come_back('app')
    expect(t.outputs).toEqual([])
  })

  it('45 s away: a recap of the paragraph being read and the 2 before it', () => {
    const t = setup()
    readThrough(t, 4)
    t.leave()
    t.wait(45)
    t.come_back()
    expect(t.states()).toEqual(['drifted', 'focused'])
    expect(t.offers()).toEqual([
      {
        type: 'interventionOffered',
        at: T0 + 65_000,
        trigger: 'cameBack',
        intervention: {
          id: 'i1',
          kind: 'recap',
          at: T0 + 65_000,
          paragraphIds: ['p2', 'p3', 'p4'],
          whyNow: {
            detected: 'You were on another tab or app for 45 seconds',
            threshold: 'After 30 seconds away',
            action: 'A recap of the last 3 paragraphs you read before you left',
          },
        },
      },
    ])
    expect(t.layer.offer?.id).toBe('i1')
  })

  it('recaps fewer paragraphs at the start of the doc', () => {
    const t = setup()
    t.read('p1')
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.offers()[0].intervention.paragraphIds).toEqual(['p1'])
    expect(t.offers()[0].intervention.whyNow.action).toBe('A recap of the last paragraph you read before you left')
  })

  it('away after 2 min, then a recap on return', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(119)
    expect(t.states()).toEqual(['drifted'])
    t.wait(1)
    expect(t.states()).toEqual(['drifted', 'away'])
    expect(t.outputs[1]).toMatchObject({ reason: 'On another tab or app for 2 minutes' })
    t.wait(10)
    t.come_back()
    expect(t.states()).toEqual(['drifted', 'away', 'focused'])
    expect(t.offers()[0].intervention.whyNow.detected).toBe('You were on another tab or app for 2 minutes 10 seconds')
  })

  it('3 min on another tab: away, then a recap on return', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(180)
    t.come_back()
    expect(t.states()).toEqual(['drifted', 'away', 'focused'])
    expect(t.offers()).toHaveLength(1)
    expect(t.offers()[0].intervention.whyNow.detected).toBe('You were on another tab or app for 3 minutes')
  })

  it('5 min in another app beside the page, which stays visible: drifted only, and no recap on return', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave('app')
    t.wait(300)
    t.come_back('app')
    expect(t.outputs).toEqual([
      { type: 'stateChanged', at: T0 + 25_000, state: 'drifted', reason: 'On another tab or app for 10 seconds' },
      { type: 'stateChanged', at: T0 + 315_000, state: 'focused', reason: 'Back after 5 minutes on another tab or app' },
    ])
  })

  it('another app, then the tab hidden too: as a hidden tab, counting the whole time since leaving', () => {
    const t = setup()
    readThrough(t, 3)
    const leftAt = t.now
    t.leave('app')
    t.wait(180)
    expect(t.states()).toEqual(['drifted'])
    t.leave('tab')
    t.wait(1)
    // Two minutes had already passed, so away comes as the tab hides.
    expect(t.outputs.at(-1)).toEqual({
      type: 'stateChanged',
      at: leftAt + 180_000,
      state: 'away',
      reason: 'On another tab or app for 3 minutes',
    })
    t.wait(29)
    t.come_back('tab')
    t.come_back('app')
    expect(t.states()).toEqual(['drifted', 'away', 'focused'])
    expect(t.offers()[0].intervention.whyNow.detected).toBe('You were on another tab or app for 3 minutes 30 seconds')

    const early = setup()
    readThrough(early, 3)
    const earlyLeftAt = early.now
    early.leave('app')
    early.wait(30)
    early.leave('tab')
    early.wait(100)
    expect(early.outputs.at(-1)).toMatchObject({ at: earlyLeftAt + 120_000, state: 'away' })
  })

  it('counts a tab switch and an app switch that overlap as one time away', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave('app')
    t.wait(2)
    t.leave('tab')
    t.wait(20)
    t.come_back('tab')
    t.wait(20)
    expect(t.states()).toEqual(['drifted'])
    t.come_back('app')
    expect(t.states()).toEqual(['drifted', 'focused'])
    expect(t.offers()).toHaveLength(1)
    expect(t.offers()[0].intervention.whyNow.detected).toBe('You were on another tab or app for 42 seconds')
  })

  it('catches thresholds crossed between ticks when the student comes back, stamped when they were crossed', () => {
    const t = setup()
    readThrough(t, 3)
    const leftAt = t.now
    t.leave()
    // No ticks while the tab is hidden, as when Chrome holds up a hidden tab's timers.
    t.layer.signal({ type: 'pageVisibility', at: leftAt + 150_000, visible: true }).forEach((output) => t.outputs.push(output))
    expect(t.outputs.filter((output) => output.type === 'stateChanged')).toEqual([
      { type: 'stateChanged', at: leftAt + 10_000, state: 'drifted', reason: 'On another tab or app for 10 seconds' },
      { type: 'stateChanged', at: leftAt + 120_000, state: 'away', reason: 'On another tab or app for 2 minutes' },
      {
        type: 'stateChanged',
        at: leftAt + 150_000,
        state: 'focused',
        reason: 'Back after 2 minutes 30 seconds on another tab or app',
      },
    ])
    expect(t.offers()).toHaveLength(1)
  })

  it('stamps a late tick\'s drifted and away when they were crossed', () => {
    const t = setup()
    readThrough(t, 3)
    const leftAt = t.now
    t.leave()
    t.outputs.push(...t.layer.tick(leftAt + 200_000))
    expect(t.outputs.map((output) => output.at)).toEqual([leftAt + 10_000, leftAt + 120_000])
  })

  it('several switches in a row: one offer per 3 min, and Not now quiets recaps for 10 min', () => {
    const t = setup()
    readThrough(t, 3)
    for (let i = 0; i < 4; i++) {
      t.leave()
      t.wait(40)
      t.come_back()
      t.wait(5, { input: true })
    }
    expect(t.offers()).toHaveLength(1) // 4 × 45 s is under the 3 min gap

    t.outputs.push(...t.layer.answer('i1', 'notNow', t.now))
    t.wait(200, { input: true })
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.offers()).toHaveLength(1)
  })
})

describe('the camera', () => {
  function look(t: ReturnType<typeof setup>, pose: 'facing' | 'turnedAway' | 'noFace') {
    t.send({ type: 'headPose', pose })
  }

  it('turned away for 10 s: drifted, stamped at 10 s, once a pose that began before then would have come in', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(10)
    expect(t.outputs).toEqual([])
    t.wait(1)
    expect(t.outputs).toEqual([
      { type: 'stateChanged', at: T0 + 25_000, state: 'drifted', reason: 'Turned away from the screen for 10 seconds' },
    ])
  })

  it('a 5 s glance away: nothing', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(5)
    look(t, 'facing')
    t.wait(10)
    expect(t.outputs).toEqual([])
  })

  it('back after 20 s: focused, but no recap', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(20)
    look(t, 'facing')
    expect(t.outputs).toEqual([
      { type: 'stateChanged', at: T0 + 25_000, state: 'drifted', reason: 'Turned away from the screen for 10 seconds' },
      {
        type: 'stateChanged',
        at: T0 + 35_000,
        state: 'focused',
        reason: 'Back after 20 seconds turned away from the screen',
      },
    ])
  })

  it('back after 45 s: a recap of the paragraph being read when the student looked away, and the 2 before it', () => {
    const t = setup()
    readThrough(t, 4)
    look(t, 'turnedAway')
    t.wait(20)
    t.read('p5') // scrolling without looking
    t.wait(25)
    look(t, 'facing')
    expect(t.states()).toEqual(['drifted', 'focused'])
    expect(t.offers()).toEqual([
      {
        type: 'interventionOffered',
        at: T0 + 65_000,
        trigger: 'cameBack',
        intervention: {
          id: 'i1',
          kind: 'recap',
          at: T0 + 65_000,
          paragraphIds: ['p2', 'p3', 'p4'],
          whyNow: {
            detected: 'You were turned away from the screen for 45 seconds',
            threshold: 'After 30 seconds turned away',
            action: 'A recap of the last 3 paragraphs you read before you turned away',
          },
        },
      },
    ])
  })

  it('turned away for 5 min: drifted only, never away, as the student is still at the desk', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(300)
    expect(t.states()).toEqual(['drifted'])
    look(t, 'facing')
    expect(t.states()).toEqual(['drifted', 'focused'])
    expect(t.offers()).toHaveLength(1)
  })

  it('out of view for 2 min: away', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'noFace')
    t.wait(120)
    expect(t.outputs).toEqual([
      { type: 'stateChanged', at: T0 + 25_000, state: 'drifted', reason: "Face not in the camera's view for 10 seconds" },
    ])
    t.wait(1)
    expect(t.outputs.at(-1)).toEqual({
      type: 'stateChanged',
      at: T0 + 135_000,
      state: 'away',
      reason: "Face not in the camera's view for 2 minutes",
    })
  })

  it('turned away for 1 min, then out of view: away 2 min after the face went', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(60)
    look(t, 'noFace')
    t.wait(120)
    expect(t.states()).toEqual(['drifted'])
    t.wait(1)
    expect(t.outputs.at(-1)).toMatchObject({ at: T0 + 195_000, state: 'away' })
    look(t, 'facing')
    expect(t.states()).toEqual(['drifted', 'away', 'focused'])
    expect(t.outputs.at(-2)).toMatchObject({ reason: "Back in the camera's view after 3 minutes 1 second" })
    expect(t.offers()[0].intervention.whyNow).toEqual({
      detected: "The camera couldn't see your face for 3 minutes 1 second",
      threshold: 'After 30 seconds out of view',
      action: 'A recap of the last 3 paragraphs you read before that',
    })
  })

  it('back in view but still turned away after being away: drifted', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'noFace')
    t.wait(130)
    look(t, 'turnedAway')
    expect(t.outputs.at(-1)).toEqual({
      type: 'stateChanged',
      at: T0 + 145_000,
      state: 'drifted',
      reason: "In the camera's view again, but turned away from the screen",
    })
    t.wait(300)
    expect(t.states()).toEqual(['drifted', 'away', 'drifted'])
  })

  it('catches thresholds crossed between ticks, stamped when they were crossed', () => {
    const t = setup()
    readThrough(t, 3)
    const leftAt = t.now
    look(t, 'noFace')
    t.outputs.push(...t.layer.signal({ type: 'headPose', at: leftAt + 150_000, pose: 'facing' }))
    expect(t.outputs.filter((output) => output.type === 'stateChanged')).toEqual([
      { type: 'stateChanged', at: leftAt + 10_000, state: 'drifted', reason: "Face not in the camera's view for 10 seconds" },
      { type: 'stateChanged', at: leftAt + 120_000, state: 'away', reason: "Face not in the camera's view for 2 minutes" },
      {
        type: 'stateChanged',
        at: leftAt + 150_000,
        state: 'focused',
        reason: "Back in the camera's view after 2 minutes 30 seconds",
      },
    ])
    expect(t.offers()).toHaveLength(1)
  })

  it('another app beside the page and out of view for 2 min: away, then a recap, and drifted while the app has focus', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave('app')
    look(t, 'noFace')
    t.wait(130)
    look(t, 'facing')
    t.come_back('app')
    expect(t.outputs).toEqual([
      { type: 'stateChanged', at: T0 + 25_000, state: 'drifted', reason: 'On another tab or app for 10 seconds' },
      { type: 'stateChanged', at: T0 + 135_000, state: 'away', reason: "Face not in the camera's view for 2 minutes" },
      {
        type: 'stateChanged',
        at: T0 + 145_000,
        state: 'drifted',
        reason: "Back in the camera's view after 2 minutes 10 seconds, but still on another tab or app",
      },
      expect.objectContaining({ type: 'interventionOffered', trigger: 'cameBack' }),
      {
        type: 'stateChanged',
        at: T0 + 145_000,
        state: 'focused',
        reason: 'Back after 2 minutes 10 seconds on another tab or app',
      },
    ])
  })

  it('another app beside the page while facing it for 5 min: drifted only, and no recap, as before', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'facing')
    t.leave('app')
    t.wait(300)
    t.come_back('app')
    expect(t.outputs).toEqual([
      { type: 'stateChanged', at: T0 + 25_000, state: 'drifted', reason: 'On another tab or app for 10 seconds' },
      { type: 'stateChanged', at: T0 + 315_000, state: 'focused', reason: 'Back after 5 minutes on another tab or app' },
    ])
  })

  it('ignores head poses while the tab is hidden, and a hidden tab ends a glance quietly', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(5)
    t.leave()
    look(t, 'noFace')
    t.wait(4)
    t.come_back()
    t.wait(30)
    expect(t.outputs).toEqual([])
  })

  it('looked away for 20 s, then hid the tab: the time away carries on until the student is back', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(20)
    t.leave()
    t.wait(5)
    t.come_back()
    expect(t.states()).toEqual(['drifted', 'focused'])
    expect(t.outputs.at(-1)).toMatchObject({ reason: 'Back after 25 seconds on another tab or app' })
  })

  it('turning the camera off: focused again without a recap, and nothing for a glance', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(45)
    expect(t.layer.cameraStopped(t.now, 'turnedOff')).toEqual([
      { type: 'stateChanged', at: t.now, state: 'focused', reason: 'Camera turned off' },
    ])
    look(t, 'facing')
    expect(t.offers()).toEqual([])

    look(t, 'turnedAway')
    t.wait(5)
    expect(t.layer.cameraStopped(t.now, 'turnedOff')).toEqual([])
  })

  it('tracks faceMissing once noFace persists, and clears it on return or when checking the camera', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'noFace')
    t.wait(5)
    expect(t.layer.faceMissing).toBe(false)
    t.wait(10)
    expect(t.layer.faceMissing).toBe(true)

    look(t, 'turnedAway')
    expect(t.layer.faceMissing).toBe(false)
    look(t, 'noFace')
    expect(t.layer.faceMissing).toBe(true)

    expect(t.layer.cameraStopped(t.now, 'checking')).toEqual([
      { type: 'stateChanged', at: t.now, state: 'focused', reason: 'Checking the camera' },
    ])
    expect(t.layer.faceMissing).toBe(false)
  })

  it('the camera stopping while on another app beside the page: drifted, as for the app alone', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave('app')
    look(t, 'noFace')
    t.wait(130)
    expect(t.layer.cameraStopped(t.now, 'failed')).toEqual([
      { type: 'stateChanged', at: t.now, state: 'drifted', reason: 'Camera stopped working' },
    ])
  })

  it("doesn't check in about being idle while the student looks away", () => {
    const t = setup()
    readThrough(t, 2)
    t.wait(100)
    look(t, 'turnedAway')
    t.wait(200)
    expect(t.states()).toEqual(['drifted'])
    expect(t.offers()).toEqual([])
    look(t, 'facing')
    t.wait(179)
    expect(t.offers().map((offer) => offer.trigger)).toEqual(['cameBack'])
    t.wait(1)
    expect(t.offers().map((offer) => offer.trigger)).toEqual(['cameBack', 'idle'])
  })

  it("a glance away isn't input, so it doesn't put off the idle check-in", () => {
    const t = setup()
    readThrough(t, 2)
    t.wait(100)
    look(t, 'turnedAway')
    t.wait(5)
    look(t, 'facing')
    t.wait(75)
    expect(t.outputs[0]).toEqual({
      type: 'stateChanged',
      at: T0 + 190_000,
      state: 'drifted',
      reason: 'No scrolling, typing or mouse movement for 3 minutes',
    })
    expect(t.offers().map((offer) => offer.trigger)).toEqual(['idle'])
  })

  it('a glance away while a scroll-back settles still counts the scroll-back', () => {
    const t = setup()
    readThrough(t, 8)
    for (let i = 0; i < 2; i++) {
      t.read('p4')
      t.wait(6, { input: true })
      t.read('p8')
    }
    t.read('p4')
    t.wait(2, { input: true })
    look(t, 'turnedAway')
    t.wait(4)
    expect(t.states()).toEqual(['stuck'])
  })

  it('pause and resume end a stretch without a word', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(20)
    t.layer.pause(t.now)
    t.wait(60)
    t.outputs.push(...t.layer.resume(t.now))
    look(t, 'facing')
    t.wait(30)
    expect(t.states()).toEqual(['drifted', 'focused'])
    expect(t.outputs.at(-1)).toMatchObject({ reason: 'Session resumed' })
    expect(t.offers()).toEqual([])
  })

  it('one offer per 3 min, and Not now quiets recaps, whether the student looked away or left the tab', () => {
    const t = setup()
    readThrough(t, 3)
    look(t, 'turnedAway')
    t.wait(40)
    look(t, 'facing')
    t.wait(60, { input: true })
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.offers()).toHaveLength(1)

    t.outputs.push(...t.layer.answer('i1', 'notNow', t.now))
    t.wait(200, { input: true })
    look(t, 'turnedAway')
    t.wait(40)
    look(t, 'facing')
    expect(t.offers()).toHaveLength(1)
  })
})

describe('idle', () => {
  it('3 min without input: drifted, with a "still with me?" recap', () => {
    const t = setup()
    readThrough(t, 2)
    t.wait(180)
    expect(t.outputs).toEqual([
      {
        type: 'stateChanged',
        at: T0 + 190_000,
        state: 'drifted',
        reason: 'No scrolling, typing or mouse movement for 3 minutes',
      },
      {
        type: 'interventionOffered',
        at: T0 + 190_000,
        trigger: 'idle',
        intervention: {
          id: 'i1',
          kind: 'recap',
          at: T0 + 190_000,
          paragraphIds: ['p1', 'p2'],
          whyNow: {
            detected: 'No scrolling, typing or mouse movement for 3 minutes',
            threshold: 'After 3 quiet minutes',
            action: 'A check-in, with a recap of the last 2 paragraphs you read',
          },
        },
      },
    ])
    t.clear()
    t.wait(60)
    expect(t.outputs).toEqual([]) // reported once
    t.send({ type: 'activity' })
    expect(t.states()).toEqual(['focused'])
  })

  it('2:59 idle, then a key: nothing, and the wait starts again', () => {
    const t = setup()
    readThrough(t, 2)
    t.wait(179)
    t.send({ type: 'activity' })
    t.wait(179)
    t.send({ type: 'activity' })
    expect(t.outputs).toEqual([])
  })

  it('scrolling counts as input', () => {
    const t = setup()
    t.read('p1')
    t.wait(170)
    t.read('p2')
    t.wait(170)
    expect(t.outputs).toEqual([])
  })

  it("doesn't count while the student is on another tab", () => {
    const t = setup()
    readThrough(t, 2)
    t.wait(100)
    t.leave()
    t.wait(100)
    expect(t.states()).toEqual(['drifted'])
    expect(t.offers()).toEqual([]) // drifted from being away, not idle
    t.come_back()
    t.wait(179)
    expect(t.offers().map((offer) => offer.trigger)).toEqual(['cameBack'])
  })

  it('a glance away after an idle stretch makes the student focused again', () => {
    const t = setup()
    readThrough(t, 2)
    t.wait(185)
    t.leave()
    t.wait(3)
    t.come_back()
    expect(t.states()).toEqual(['drifted', 'focused'])
  })
})

describe('rereading', () => {
  it('3 settled scroll-backs to one spot: stuck, with an explanation of that spot', () => {
    const t = setup()
    readThrough(t, 8)
    for (let i = 0; i < 3; i++) {
      t.read('p4')
      t.wait(6, { input: true })
      t.read('p8')
      t.wait(4, { input: true })
    }
    expect(t.states()).toEqual(['stuck'])
    const [offer] = t.offers()
    expect(offer.trigger).toBe('rereading')
    expect(offer.intervention).toMatchObject({
      kind: 'explain',
      paragraphIds: ['p4'],
      whyNow: {
        detected: 'You scrolled back to the same part 3 times in 20 seconds',
        threshold: 'After 3 scroll-backs to one part within 2 minutes',
        action: 'A simpler explanation of that paragraph',
      },
    })
  })

  it('habitual scrolling up and down: nothing, as it never settles for 5 s', () => {
    const t = setup()
    readThrough(t, 10)
    for (let i = 0; i < 60; i++) {
      t.read(`p${2 + (i % 8)}`)
      t.wait(2, { input: true })
    }
    expect(t.outputs).toEqual([])
  })

  it('going back with the outline or search: never counted', () => {
    const t = setup()
    readThrough(t, 8)
    for (let i = 0; i < 4; i++) {
      t.read('p3', true)
      t.wait(20, { input: true })
      t.read('p8', true)
      t.wait(5, { input: true })
    }
    expect(t.outputs).toEqual([])
  })

  it('reading on past the furthest point clears the count and ends stuck', () => {
    const t = setup()
    readThrough(t, 8)
    for (let i = 0; i < 2; i++) {
      t.read('p4')
      t.wait(6, { input: true })
    }
    t.read('p9')
    t.read('p4')
    t.wait(6, { input: true })
    expect(t.outputs).toEqual([])

    for (let i = 0; i < 2; i++) {
      t.read('p5')
      t.wait(6, { input: true })
      t.read('p4')
      t.wait(6, { input: true })
    }
    expect(t.states()).toEqual(['stuck'])
    t.read('p10')
    expect(t.states()).toEqual(['stuck', 'focused'])
    expect(t.outputs.at(-1)).toMatchObject({ reason: 'Read on past the furthest point' })
  })
})

describe('end of section', () => {
  it('reading on into the next section after 2 min: a quiz on that section', () => {
    const t = setup()
    readThrough(t, 5, 25) // 5 paragraphs, 2 min 5 s
    t.read('p6')
    expect(t.offers()).toEqual([
      {
        type: 'interventionOffered',
        at: T0 + 125_000,
        trigger: 'sectionEnd',
        intervention: {
          id: 'i1',
          kind: 'quiz',
          at: T0 + 125_000,
          paragraphIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
          whyNow: {
            detected: 'You spent 2 minutes 5 seconds on the section you just finished and moved on to the next section',
            threshold: 'When you move on from a section after at least 2 minutes in it',
            action: 'A short quiz on the section you just finished',
          },
        },
      },
    ])
  })

  it('names the section by its title', () => {
    const t = setup()
    t.read('p6', true)
    for (const id of ['p7', 'p8', 'p9']) {
      t.wait(45, { input: true })
      t.read(id)
    }
    t.wait(5, { input: true })
    t.read('p11')
    expect(t.offers()[0].intervention.whyNow).toMatchObject({
      detected: 'You spent 2 minutes 20 seconds on “Method” and moved on to the next section',
      action: 'A short quiz on “Method”',
    })
    expect(t.offers()[0].intervention.paragraphIds).toEqual(['p6', 'p7', 'p8', 'p9', 'p10'])
  })

  it('one paragraph read for 2 min is enough for a quiz', () => {
    const t = setup()
    t.read('p1')
    t.wait(125, { input: true })
    t.read('p6')
    expect(t.offers().map((offer) => offer.intervention.kind)).toEqual(['quiz'])
  })

  it('no quiz under 2 min, after a jump, or when going back a section', () => {
    const quick = setup()
    readThrough(quick, 5, 20) // 1 min 40 s
    quick.read('p6')
    expect(quick.offers()).toEqual([])

    const jumped = setup()
    readThrough(jumped, 5, 30)
    jumped.read('p6', true)
    expect(jumped.offers()).toEqual([])

    const back = setup()
    back.read('p6', true)
    for (const id of ['p7', 'p8', 'p9']) {
      back.wait(45, { input: true })
      back.read(id)
    }
    back.read('p5')
    expect(back.offers()).toEqual([])
  })

  it("doesn't count paused time as time in the section", () => {
    const t = setup()
    readThrough(t, 4, 15) // 1 min
    t.layer.pause(t.now)
    t.wait(600)
    t.layer.resume(t.now)
    t.read('p4', true)
    t.wait(30, { input: true })
    t.read('p5')
    t.wait(5, { input: true })
    t.read('p6')
    expect(t.offers()).toEqual([])
  })
})

describe('offers', () => {
  it('at least 3 min between offers; a newer one replaces an unanswered one, which expires', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(40)
    t.come_back()
    t.wait(60, { input: true })
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.offers()).toHaveLength(1)

    t.wait(60, { input: true })
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.offers().map((offer) => offer.intervention.id)).toEqual(['i1', 'i2'])
    expect(t.answers()).toEqual([
      { type: 'interventionAnswered', at: t.now, interventionId: 'i1', response: 'expired' },
    ])
    expect(t.layer.offer?.id).toBe('i2')
  })

  it('Not now quiets only that kind for 10 min', () => {
    const t = setup()
    readThrough(t, 8)
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.layer.answer('i1', 'notNow', t.now)).toEqual([
      { type: 'interventionAnswered', at: t.now, interventionId: 'i1', response: 'notNow' },
    ])
    expect(t.layer.offer).toBeNull()

    t.wait(200, { input: true })
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.offers()).toHaveLength(1) // recap still quiet

    for (let i = 0; i < 3; i++) {
      t.read('p4')
      t.wait(6, { input: true })
      t.read('p8')
    }
    expect(t.offers().map((offer) => offer.intervention.kind)).toEqual(['recap', 'explain'])

    t.layer.answer('i2', 'accepted', t.now)
    t.wait(400, { input: true }) // over 10 min since Not now
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.offers().map((offer) => offer.intervention.kind)).toEqual(['recap', 'explain', 'recap'])
  })

  it('ignores an answer to an offer that is no longer open', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.layer.answer('i1', 'accepted', t.now)).toHaveLength(1)
    expect(t.layer.answer('i1', 'notNow', t.now)).toEqual([])
    expect(t.layer.answer('other', 'accepted', t.now)).toEqual([])
  })

  it('ending the session expires the open offer', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(40)
    t.come_back()
    expect(t.layer.end(t.now)).toEqual([{ type: 'interventionAnswered', at: t.now, interventionId: 'i1', response: 'expired' }])
    t.leave()
    t.wait(300)
    expect(t.layer.tick(t.now)).toEqual([])
  })

  it('a doc with no paragraphs (a scan) never offers', () => {
    const t = setup([{ id: 's1', title: 'Scanned chapter', titleBox: null, paragraphs: [] }])
    t.read(null)
    t.leave()
    t.wait(45)
    t.come_back()
    t.wait(200)
    expect(t.states()).toEqual(['drifted', 'focused', 'drifted'])
    expect(t.offers()).toEqual([])
  })

  it('treats a paragraph id the doc does not have as no paragraph', () => {
    const t = setup()
    t.read('p999')
    t.leave()
    t.wait(45)
    t.come_back()
    expect(t.offers()).toEqual([])
  })
})

describe('pause', () => {
  it('senses and offers nothing while paused, and timers restart on resume', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(8)
    t.layer.pause(t.now)
    t.wait(600)
    t.come_back()
    t.send({ type: 'activity' })
    t.read('p1')
    expect(t.outputs).toEqual([])

    t.layer.resume(t.now)
    t.wait(179)
    expect(t.outputs).toEqual([]) // idle counts from the resume
    t.wait(1)
    expect(t.states()).toEqual(['drifted'])
  })

  it('resuming makes the student focused again', () => {
    const t = setup()
    readThrough(t, 3)
    t.leave()
    t.wait(15)
    t.layer.pause(t.now)
    expect(t.layer.resume(t.now + 5000)).toEqual([
      { type: 'stateChanged', at: t.now + 5000, state: 'focused', reason: 'Session resumed' },
    ])
  })

  it("doesn't count a scroll-back as settled while the student is on another tab or app", () => {
    const t = setup()
    readThrough(t, 8)
    for (let i = 0; i < 2; i++) {
      t.read('p4')
      t.wait(6, { input: true })
      t.read('p8')
    }
    t.read('p4')
    t.wait(2, { input: true })
    t.leave('app')
    t.wait(8)
    t.come_back('app')
    t.wait(10)
    expect(t.states()).toEqual([])
    expect(t.offers()).toEqual([])
  })

  it('forgets rereads from before the pause', () => {
    const t = setup()
    readThrough(t, 8)
    for (let i = 0; i < 2; i++) {
      t.read('p4')
      t.wait(6, { input: true })
      t.read('p8')
    }
    t.layer.pause(t.now)
    t.layer.resume(t.now)
    t.read('p8', true)
    t.read('p4')
    t.wait(6, { input: true })
    expect(t.outputs).toEqual([])
  })
})

describe('rereading by eye (gaze calibrated)', () => {
  function eyes(t: ReturnType<typeof setup>, paragraphId: string | null) {
    t.send({ type: 'gaze', onScreen: true, paragraphId })
  }

  /** Reads p1 to p<last>, scrolling each one to the reading line with the eyes on it, 5 s each. */
  function readWithEyes(t: ReturnType<typeof setup>, last: number) {
    for (let n = 1; n <= last; n++) {
      t.read(`p${n}`)
      eyes(t, `p${n}`)
      t.wait(5, { input: true })
    }
  }

  function withGaze() {
    const t = setup()
    t.layer.setGazeInUse(true)
    return t
  }

  it('the eyes going back to one spot 3 times: stuck, with the eyes in the why-now', () => {
    const t = withGaze()
    readWithEyes(t, 8)
    for (let i = 0; i < 3; i++) {
      eyes(t, 'p4')
      t.wait(4, { input: true })
      eyes(t, 'p8')
      t.wait(4, { input: true })
    }
    expect(t.states()).toEqual(['stuck'])
    expect(t.outputs[0]).toMatchObject({ reason: 'Eyes went back to the same spot 3 times in 16 seconds' })
    expect(t.offers()[0].intervention).toMatchObject({
      kind: 'explain',
      paragraphIds: ['p4'],
      whyNow: {
        detected: 'Your eyes went back to the same part 3 times in 16 seconds',
        threshold: 'After 3 look-backs to one part within 2 minutes',
        action: 'A simpler explanation of that paragraph',
      },
    })
  })

  it('a look-back still counts when the eyes keep their paragraph but flip on and off the screen', () => {
    const t = withGaze()
    readWithEyes(t, 8)
    for (let i = 0; i < 3; i++) {
      eyes(t, 'p4')
      for (let s = 0; s < 4; s++) {
        t.send({ type: 'gaze', onScreen: s % 2 === 1, paragraphId: 'p4' })
        t.wait(1, { input: true })
      }
      eyes(t, 'p8')
      t.wait(4, { input: true })
    }
    expect(t.states()).toEqual(['stuck'])
  })

  it('eyes held still while the text scrolls forward under them: reading on, nothing', () => {
    const t = withGaze()
    for (let n = 1; n <= 15; n++) {
      t.read(`p${n}`)
      eyes(t, `p${n}`)
      t.wait(3, { input: true })
    }
    expect(t.outputs).toEqual([])
  })

  it('scrolling back with the eyes following counts once, from the eyes', () => {
    const t = withGaze()
    readWithEyes(t, 8)
    for (let i = 0; i < 3; i++) {
      t.read('p4')
      eyes(t, 'p4')
      t.wait(6, { input: true })
      t.read('p8')
      eyes(t, 'p8')
      t.wait(4, { input: true })
    }
    expect(t.states()).toEqual(['stuck'])
    expect(t.offers()).toHaveLength(1)
    expect(t.offers()[0].intervention.whyNow.detected).toMatch(/^Your eyes went back/)
  })

  it('scroll-backs the eyes never follow: not counted while gaze is in use', () => {
    const t = withGaze()
    readWithEyes(t, 8)
    for (let i = 0; i < 3; i++) {
      t.read('p4')
      t.wait(6, { input: true })
      t.read('p8')
      t.wait(4, { input: true })
    }
    expect(t.outputs).toEqual([])
  })

  it('glancing ahead and back to the paragraph being read: nothing', () => {
    const t = withGaze()
    readWithEyes(t, 5)
    for (let i = 0; i < 5; i++) {
      eyes(t, 'p7')
      t.wait(2, { input: true })
      eyes(t, 'p5')
      t.wait(5, { input: true })
    }
    expect(t.outputs).toEqual([])
  })

  it('the eyes reading on past the furthest point end stuck', () => {
    const t = withGaze()
    readWithEyes(t, 8)
    for (let i = 0; i < 3; i++) {
      eyes(t, 'p4')
      t.wait(4, { input: true })
      eyes(t, 'p8')
      t.wait(4, { input: true })
    }
    eyes(t, 'p9')
    t.wait(2, { input: true })
    expect(t.states()).toEqual(['stuck'])
    t.wait(1, { input: true })
    expect(t.states()).toEqual(['stuck', 'focused'])
    expect(t.outputs.at(-1)).toMatchObject({ reason: 'Read on past the furthest point' })
  })

  it('going back with the outline or search: the eyes start again from where it lands', () => {
    const t = withGaze()
    readWithEyes(t, 8)
    for (let i = 0; i < 3; i++) {
      t.read('p2', true)
      eyes(t, 'p2')
      t.wait(10, { input: true })
      t.read('p8', true)
      eyes(t, 'p8')
      t.wait(5, { input: true })
    }
    expect(t.outputs).toEqual([])
  })

  it('ignores the eyes while the head is turned away', () => {
    const t = withGaze()
    readWithEyes(t, 8)
    t.send({ type: 'headPose', pose: 'turnedAway' })
    for (let i = 0; i < 3; i++) {
      eyes(t, 'p4')
      t.wait(4, { input: true })
      eyes(t, 'p8')
      t.wait(4, { input: true })
    }
    expect(t.states()).not.toContain('stuck')
  })

  it('forgets look-backs from before a pause', () => {
    const t = withGaze()
    readWithEyes(t, 8)
    for (let i = 0; i < 2; i++) {
      eyes(t, 'p4')
      t.wait(4, { input: true })
      eyes(t, 'p8')
      t.wait(4, { input: true })
    }
    t.layer.pause(t.now)
    t.layer.resume(t.now)
    t.clear()
    t.read('p8', true)
    eyes(t, 'p8')
    t.wait(4, { input: true })
    eyes(t, 'p4')
    t.wait(4, { input: true })
    expect(t.outputs).toEqual([])
  })

  it('once gaze stops being used, scroll-backs count again', () => {
    const t = withGaze()
    t.layer.setGazeInUse(false)
    readThrough(t, 8)
    for (let i = 0; i < 3; i++) {
      t.read('p4')
      t.wait(6, { input: true })
      t.read('p8')
      t.wait(4, { input: true })
    }
    expect(t.offers()[0].intervention.whyNow.detected).toMatch(/^You scrolled back/)
  })

  it('without calibrated gaze, the eyes are ignored', () => {
    const t = setup()
    readWithEyes(t, 8)
    for (let i = 0; i < 3; i++) {
      eyes(t, 'p4')
      t.wait(4, { input: true })
      eyes(t, 'p8')
      t.wait(4, { input: true })
    }
    expect(t.outputs).toEqual([])
  })
})

describe('formatDuration', () => {
  it('writes seconds, minutes, or both, in full', () => {
    expect(formatDuration(45_900)).toBe('45 seconds')
    expect(formatDuration(1_000)).toBe('1 second')
    expect(formatDuration(60_000)).toBe('1 minute')
    expect(formatDuration(180_000)).toBe('3 minutes')
    expect(formatDuration(130_000)).toBe('2 minutes 10 seconds')
    expect(formatDuration(61_000)).toBe('1 minute 1 second')
  })
})
