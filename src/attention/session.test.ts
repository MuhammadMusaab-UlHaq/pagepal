import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenSession, Section, SessionEvent, Signal, StudyDoc } from '../types.ts'
import type { CameraStatus } from './camera.ts'
import type * as SessionModule from './session.ts'

const T0 = 1_800_000_000_000
const HOUR_MS = 3_600_000

// The server, as the session sees it through api.ts. `gate`, while set, holds every send until it resolves.
const server = vi.hoisted(() => ({
  open: null as OpenSession | null,
  sends: [] as { sessionId: string; events: SessionEvent[]; keepalive: boolean }[],
  started: 0,
  gate: null as Promise<void> | null,
}))

vi.mock('../api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api.ts')>()
  return {
    ...actual,
    startStudySession: async (docId: string) => ({ id: `s${++server.started}`, docId, startedAt: Date.now() }),
    getOpenStudySession: async () => server.open,
    sendSessionEvents: async (sessionId: string, events: SessionEvent[], keepalive: boolean) => {
      await server.gate
      server.sends.push({ sessionId, events, keepalive })
    },
  }
})

// The camera, as the session sees it: each start. Aborting one reports 'stopping'; a test reports 'off'.
type Locate = (clientX: number, clientY: number) => string | null

const cameras = vi.hoisted(() => ({
  starts: [] as {
    onSignal: (signal: Signal) => void
    onStatus: (status: CameraStatus) => void
    locate: Locate
    signal: AbortSignal
  }[],
  gazeOn: false,
  gazeResets: 0,
}))

vi.mock('./camera.ts', () => ({
  forgetPose: () => {},
  holdPoses: () => {},
  setGazeOn: (on: boolean) => {
    cameras.gazeOn = on
  },
  resetGaze: () => {
    cameras.gazeOn = false
    cameras.gazeResets += 1
  },
  startCamera: (
    onSignal: (signal: Signal) => void,
    onStatus: (status: CameraStatus) => void,
    locate: Locate,
    signal: AbortSignal,
  ) => {
    cameras.starts.push({ onSignal, onStatus, locate, signal })
    onStatus('starting')
    signal.addEventListener('abort', () => onStatus('stopping'), { once: true })
  },
}))

/** Just enough of the page for the session and its sensors. */
class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible'
  hasFocus(): boolean {
    return true
  }
}

class FakeStorage {
  private items = new Map<string, string>()
  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value)
  }
  removeItem(key: string): void {
    this.items.delete(key)
  }
}

function paragraphs(first: number, last: number) {
  const list = []
  for (let n = first; n <= last; n++) {
    list.push({ id: `p${n}`, text: 'Text.', page: 1, boxes: [{ page: 1, left: 72, bottom: 600, right: 500, top: 620 }] })
  }
  return list
}

const SECTIONS: Section[] = [{ id: 's1', title: null, titleBox: null, paragraphs: paragraphs(1, 10) }]
const DOC: StudyDoc = { id: 'doc1', name: 'Paper', addedAt: T0, pageCount: 1, sections: SECTIONS }

let session: typeof SessionModule
let page: EventTarget

beforeEach(async () => {
  vi.useFakeTimers({ now: T0 })
  page = new EventTarget()
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', new FakeDocument())
  vi.stubGlobal('localStorage', new FakeStorage())
  cameras.starts = []
  cameras.gazeOn = false
  cameras.gazeResets = 0
  server.open = null
  server.sends = []
  server.started = 0
  server.gate = null
  vi.resetModules() // the session keeps its state in the module
  session = await import('./session.ts')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Lets pending promises run. */
async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

async function wait(seconds: number) {
  await vi.advanceTimersByTimeAsync(seconds * 1000)
}

function logged(): SessionEvent[] {
  return server.sends.flatMap((send) => send.events)
}

function loggedTypes(): string[] {
  return logged().map((event) => (event.type === 'stateChanged' ? `${event.type} ${event.state}` : event.type))
}

/** Reads p1 to p<last>, `seconds` each. */
async function readTo(last: number, seconds = 3) {
  for (let n = 1; n <= last; n++) {
    session.paragraphChanged(`p${n}`, false)
    await wait(seconds)
  }
}

async function startSession() {
  await session.start(DOC, new AbortController().signal)
}

function setHidden(hidden: boolean) {
  ;(document as unknown as FakeDocument).visibilityState = hidden ? 'hidden' : 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
}

describe("Chrome's own find in Text view", () => {
  it('ignores the window blur its find bar causes', async () => {
    await startSession()
    session.browserFindKeyPressed()
    page.dispatchEvent(new Event('blur'))
    await wait(30)
    page.dispatchEvent(new Event('focus'))
    await session.end()
    expect(loggedTypes()).toEqual(['sessionEnded'])
  })

  it('still counts a blur that comes well after the key as leaving', async () => {
    await startSession()
    session.browserFindKeyPressed()
    await wait(2)
    page.dispatchEvent(new Event('blur'))
    await wait(15)
    await session.end()
    expect(loggedTypes()).toEqual(['stateChanged drifted', 'sessionEnded'])
  })

  it('treats paragraph changes while the window is blurred as jumps, not scroll-backs', async () => {
    await startSession()
    await readTo(8)
    session.browserFindKeyPressed()
    page.dispatchEvent(new Event('blur'))
    for (let i = 0; i < 3; i++) {
      session.paragraphChanged('p4', false)
      await wait(6)
      session.paragraphChanged('p8', false)
      await wait(1)
    }
    await session.end()
    expect(loggedTypes()).toEqual(['sessionEnded'])
  })
})

describe('starting', () => {
  it('pauses a session whose start is answered after the reader has closed', async () => {
    const readerGone = new AbortController()
    const starting = session.start(DOC, readerGone.signal)
    readerGone.abort()
    await starting
    expect(session.getSnapshot().status).toBe('paused')
    await wait(5)
    expect(loggedTypes()).toEqual(['paused'])
  })

  it("doesn't start from a paragraph the last reader left behind", async () => {
    session.paragraphChanged('p8', false)
    session.readerClosed()
    await startSession()
    // With p8 as the furthest point this would be three scroll-backs to p4; from p4 it is two.
    for (let i = 0; i < 3; i++) {
      session.paragraphChanged('p4', false)
      await wait(6)
      if (i < 2) {
        session.paragraphChanged('p8', false)
        await wait(1)
      }
    }
    expect(session.getSnapshot().offer).toBeNull()
  })
})

describe('after a reload', () => {
  const left: OpenSession = {
    id: 'old',
    docId: 'doc1',
    events: [
      { type: 'sessionStarted', at: T0 - 120_000, docId: 'doc1' },
      {
        type: 'interventionOffered',
        at: T0 - 90_000,
        intervention: {
          id: 'offer1',
          kind: 'recap',
          at: T0 - 90_000,
          paragraphIds: ['p1'],
          whyNow: { detected: 'a', threshold: 'b', action: 'c' },
        },
      },
      { type: 'stateChanged', at: T0 - 60_000, state: 'drifted', reason: 'On another tab or app for 10 seconds' },
    ],
  }

  it('logs nothing until this tab resumes the session, since another tab may still have it', async () => {
    server.open = left
    await session.loadOpenSession()
    expect(session.getSnapshot()).toMatchObject({ status: 'paused', docId: 'doc1', activeMinutes: 1 })
    await wait(30)
    expect(server.sends).toEqual([])

    session.resume(DOC)
    const resumedAt = Date.now()
    await session.end()
    expect(logged().slice(0, 4)).toEqual([
      { type: 'paused', at: T0 - 60_000 },
      { type: 'interventionAnswered', at: resumedAt, interventionId: 'offer1', response: 'expired' },
      { type: 'resumed', at: resumedAt },
      { type: 'stateChanged', at: resumedAt, state: 'focused', reason: 'Session resumed' },
    ])
  })

  it('logs the missing pause and expiry when this tab ends the session', async () => {
    server.open = left
    await session.loadOpenSession()
    await session.end()
    expect(loggedTypes()).toEqual(['paused', 'interventionAnswered', 'sessionEnded'])
  })

  it("doesn't log Session resumed when the log left the student focused", async () => {
    server.open = { id: 'old', docId: 'doc1', events: [left.events[0], { type: 'paused', at: T0 - 60_000 }] }
    await session.loadOpenSession()
    session.resume(DOC)
    await session.end()
    expect(loggedTypes()).toEqual(['resumed', 'sessionEnded'])
  })

  it('ends a session paused past the limit at the limit, and says so', async () => {
    server.open = {
      id: 'old',
      docId: 'doc1',
      events: [
        { type: 'sessionStarted', at: T0 - 3 * HOUR_MS, docId: 'doc1' },
        { type: 'paused', at: T0 - 2 * HOUR_MS },
      ],
    }
    await session.loadOpenSession()
    expect(logged()).toEqual([{ type: 'sessionEnded', at: T0 - HOUR_MS }])
    expect(session.getSnapshot()).toMatchObject({ status: 'none', endedAfterPauseLimit: 60 })
  })

  it('keeps a session started while the old one was being ended', async () => {
    server.open = { id: 'old', docId: null, events: [left.events[0]] } // its PDF was removed: it is ended
    let openGate = () => {}
    server.gate = new Promise((resolve) => (openGate = resolve))
    const loading = session.loadOpenSession()
    await settle()
    await startSession()
    openGate()
    await loading
    expect(session.getSnapshot()).toMatchObject({ status: 'running', docId: 'doc1' })
  })
})

describe('ending', () => {
  it('ends a session left paused past the limit at the limit, when the reader opens again', async () => {
    await startSession()
    await wait(90)
    session.pause()
    const pausedAt = Date.now()
    vi.setSystemTime(pausedAt + 2 * HOUR_MS)
    await session.loadOpenSession()
    expect(logged().at(-1)).toEqual({ type: 'sessionEnded', at: pausedAt + HOUR_MS })
    expect(session.getSnapshot()).toMatchObject({ status: 'ended', endedAfterPauseLimit: 1 })
  })

  it('gives a second end() the first one\'s pending send', async () => {
    await startSession()
    const first = session.end()
    expect(session.end()).toBe(first)
  })
})

describe('quiz scores', () => {
  it('logs the score of a finished quiz, and nothing of its questions', async () => {
    await startSession()
    session.quizAnswered('offer-7', 1, 2)
    await wait(30)
    expect(logged()).toContainEqual({ type: 'quizAnswered', at: expect.any(Number), interventionId: 'offer-7', correct: 1, total: 2 })
  })

  it("doesn't log a score once the session has ended, or with no session", async () => {
    session.quizAnswered('offer-1', 1, 1)
    await startSession()
    await session.end()
    session.quizAnswered('offer-2', 2, 2)
    await wait(30)
    expect(loggedTypes()).not.toContain('quizAnswered')
  })
})

describe('chat questions', () => {
  it('logs only the time a question was asked', async () => {
    await startSession()
    session.chatAsked()
    await wait(30)
    expect(logged()).toContainEqual({ type: 'chatAsked', at: expect.any(Number) })
  })

  it("doesn't log a question once the session has ended, or with no session", async () => {
    session.chatAsked()
    await startSession()
    await session.end()
    session.chatAsked()
    await wait(30)
    expect(loggedTypes()).not.toContain('chatAsked')
  })
})

describe('ending with End session, which can be undone', () => {
  function sessionEndedCount() {
    return loggedTypes().filter((type) => type === 'sessionEnded').length
  }

  it('Undo brings back a running session, and its offer, with nothing ended in the log', async () => {
    await startSession()
    await readTo(3)
    setHidden(true)
    await wait(40)
    setHidden(false) // a recap is offered on return
    const offerId = session.getSnapshot().offer?.intervention.id
    expect(offerId).toBeDefined()

    session.endSoftly()
    expect(session.getSnapshot()).toMatchObject({ status: 'ended', canUndoEnd: true, offer: null })
    await wait(10)
    session.undoEnd(DOC)
    expect(session.getSnapshot()).toMatchObject({ status: 'running', canUndoEnd: false })
    expect(session.getSnapshot().offer?.intervention.id).toBe(offerId)
    await wait(10)
    expect(loggedTypes().slice(-2)).toEqual(['paused', 'resumed'])
    expect(sessionEndedCount()).toBe(0)
    expect(loggedTypes()).not.toContain('interventionAnswered')
  })

  it('Undo leaves a session that was paused paused', async () => {
    await startSession()
    session.pause()
    session.endSoftly()
    session.undoEnd(DOC)
    expect(session.getSnapshot()).toMatchObject({ status: 'paused', canUndoEnd: false })
    await wait(10)
    expect(loggedTypes()).toEqual(['paused'])
  })

  it('becomes final, sent once, when another session starts', async () => {
    await startSession()
    session.endSoftly()
    await startSession()
    await wait(10)
    expect(sessionEndedCount()).toBe(1)
    expect(server.sends.filter((send) => send.sessionId === 's1').flatMap((send) => send.events).at(-1)?.type).toBe(
      'sessionEnded',
    )
    expect(session.getSnapshot()).toMatchObject({ status: 'running', canUndoEnd: false })
  })

  it('becomes final, sent once, on signing out or when the reader closes', async () => {
    await startSession()
    session.endSoftly()
    await session.end() // signing out waits for this
    expect(sessionEndedCount()).toBe(1)
    expect(session.getSnapshot()).toMatchObject({ status: 'ended', canUndoEnd: false })
    session.readerClosed()
    await wait(10)
    expect(sessionEndedCount()).toBe(1)

    await startSession()
    session.endSoftly()
    session.readerClosed()
    await wait(10)
    expect(sessionEndedCount()).toBe(2)
  })

  it('becomes final, sent with keepalive, as the page goes away', async () => {
    await startSession()
    session.endSoftly()
    page.dispatchEvent(new Event('pagehide'))
    await settle()
    const sent = server.sends.find((send) => send.events.some((event) => event.type === 'sessionEnded'))
    expect(sent?.keepalive).toBe(true)
  })

  it('ends at the time End session was pressed, with the open offer expiring then', async () => {
    await startSession()
    await readTo(3)
    setHidden(true)
    await wait(40)
    setHidden(false) // a recap is offered on return
    session.endSoftly()
    const pressedAt = Date.now()
    await wait(600)
    session.readerClosed()
    await wait(10)
    expect(logged().slice(-2)).toEqual([
      { type: 'interventionAnswered', at: pressedAt, interventionId: expect.any(String), response: 'expired' },
      { type: 'sessionEnded', at: pressedAt },
    ])
  })

  it('ends at the pause limit instead, if that passed before End session was pressed', async () => {
    await startSession()
    session.pause()
    const pausedAt = Date.now()
    vi.setSystemTime(pausedAt + 2 * HOUR_MS)
    session.endSoftly()
    session.readerClosed()
    await wait(10)
    expect(logged().at(-1)).toEqual({ type: 'sessionEnded', at: pausedAt + HOUR_MS })
  })
})

describe('time together', () => {
  it("doesn't count time away from the tab", async () => {
    await startSession()
    await wait(60)
    setHidden(true)
    await wait(240) // away after 2 minutes, so 2 minutes away
    setHidden(false)
    await wait(60)
    expect(session.getSnapshot().activeMinutes).toBe(4)
  })

  it('counts the same after a reload, with a pause ending the time away', async () => {
    await startSession()
    await wait(60)
    setHidden(true)
    await wait(240)
    session.pause() // as the page closes, still away
    expect(session.getSnapshot().activeMinutes).toBe(3)
    await wait(10)

    server.open = { id: 's1', docId: 'doc1', events: [{ type: 'sessionStarted', at: T0, docId: 'doc1' }, ...logged()] }
    vi.resetModules()
    session = await import('./session.ts')
    await session.loadOpenSession()
    expect(session.getSnapshot()).toMatchObject({ status: 'paused', activeMinutes: 3 })
  })
})

describe('the laptop sleeping', () => {
  it('counts a sleep while away once, when the tab shows again before the first tick', async () => {
    await startSession()
    await wait(60)
    setHidden(true)
    await wait(180) // away from 3 minutes in
    vi.setSystemTime(Date.now() + HOUR_MS) // asleep, so no ticks
    setHidden(false)
    await wait(1)
    expect(session.getSnapshot().activeMinutes).toBe(3)
    session.pause()
    await wait(10)

    server.open = { id: 's1', docId: 'doc1', events: [{ type: 'sessionStarted', at: T0, docId: 'doc1' }, ...logged()] }
    vi.resetModules()
    session = await import('./session.ts')
    await session.loadOpenSession()
    expect(session.getSnapshot().activeMinutes).toBe(3)
  })

  it('counts a long gap between ticks as a pause, not as time together', async () => {
    await startSession()
    await wait(30)
    const lastTick = Date.now()
    vi.setSystemTime(lastTick + 10 * 60_000)
    await wait(1)
    expect(session.getSnapshot().activeMinutes).toBe(0)
    await session.end()
    expect(logged()).toEqual([
      { type: 'paused', at: lastTick },
      { type: 'resumed', at: lastTick + 10 * 60_000 + 1000 },
      { type: 'sessionEnded', at: lastTick + 10 * 60_000 + 1000 },
    ])
  })

  it("doesn't count a hidden tab's slow ticks as sleep", async () => {
    await startSession()
    await wait(30)
    ;(document as unknown as FakeDocument).visibilityState = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    vi.setSystemTime(Date.now() + 61_000)
    await wait(1)
    expect(loggedTypes()).not.toContain('paused')
  })
})

describe('the camera', () => {
  function camerasOn() {
    return cameras.starts.filter((start) => !start.signal.aborted).length
  }

  function reasons() {
    return logged().flatMap((event) => (event.type === 'stateChanged' ? [event.reason] : []))
  }

  it('starts with a session only when the student chose it', async () => {
    session.setAccount('amna')
    await startSession()
    expect(camerasOn()).toBe(0) // not asked yet
    expect(session.getSnapshot()).toMatchObject({ camera: 'off', cameraChoice: 'notAsked' })
    await session.end()

    session.setCameraOn(false)
    await startSession()
    expect(camerasOn()).toBe(0)
    await session.end()

    session.setCameraOn(true)
    await startSession()
    expect(camerasOn()).toBe(1)
    expect(session.getSnapshot()).toMatchObject({ camera: 'starting', cameraChoice: 'on' })
    cameras.starts[0].onStatus('on')
    expect(session.getSnapshot().camera).toBe('on')
  })

  it('remembers the choice for each account on this laptop', async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    session.setAccount('bilal')
    expect(session.getSnapshot().cameraChoice).toBe('notAsked')
    session.setCameraOn(false)

    vi.resetModules() // as after a reload
    session = await import('./session.ts')
    session.setAccount('amna')
    expect(session.getSnapshot().cameraChoice).toBe('on')
    session.setAccount('bilal')
    expect(session.getSnapshot().cameraChoice).toBe('off')
  })

  it('asks again for a new account with the name of one whose data was deleted', () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    session.forgetCameraChoice('amna') // as the new account is made
    session.setAccount('amna')
    expect(session.getSnapshot().cameraChoice).toBe('notAsked')
  })

  it('stops when the session pauses, starts again on resume, and stops when it ends', async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    cameras.starts[0].onStatus('on')
    session.pause()
    expect(camerasOn()).toBe(0)
    expect(session.getSnapshot().camera).toBe('stopping') // until the light is off
    cameras.starts[0].onStatus('off')
    expect(session.getSnapshot().camera).toBe('off')

    session.resume(DOC)
    expect(cameras.starts).toHaveLength(2)
    expect(camerasOn()).toBe(1)
    await session.end()
    expect(camerasOn()).toBe(0)
    cameras.starts[1].onStatus('off')
    expect(session.getSnapshot().camera).toBe('off')
  })

  it("isn't shown as off by a stop that ends after the camera was turned on again", async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    cameras.starts[0].onStatus('on')
    session.setCameraOn(false)
    session.setCameraOn(true)
    expect(session.getSnapshot().camera).toBe('starting')
    cameras.starts[0].onStatus('off')
    expect(session.getSnapshot().camera).toBe('starting')
    cameras.starts[1].onStatus('on')
    expect(session.getSnapshot().camera).toBe('on')
  })

  it('blocked: the session carries on without it, and turning it on tries again', async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    cameras.starts[0].onStatus('blocked')
    expect(session.getSnapshot()).toMatchObject({ status: 'running', camera: 'blocked', cameraChoice: 'on' })
    page.dispatchEvent(new Event('blur'))
    await wait(15)
    expect(loggedTypes()).toEqual(['stateChanged drifted'])

    session.setCameraOn(true)
    expect(cameras.starts).toHaveLength(2)
    expect(session.getSnapshot().camera).toBe('starting')
    cameras.starts[1].onStatus('blocked')
    session.setCameraOn(false) // Continue without the camera
    expect(session.getSnapshot()).toMatchObject({ camera: 'off', cameraChoice: 'off' })
  })

  it('feeds head poses to the context layer, and turning it off mid-session stops it and saves the choice', async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    const started = cameras.starts[0]
    started.onStatus('on')
    await readTo(3)
    started.onSignal({ type: 'headPose', at: Date.now(), pose: 'turnedAway' })
    await wait(15)

    session.setCameraOn(false)
    expect(started.signal.aborted).toBe(true)
    expect(session.getSnapshot()).toMatchObject({ status: 'running', camera: 'stopping', cameraChoice: 'off' })
    expect(localStorage.getItem('pagepal-camera:amna')).toBe('off')
    await session.end()
    expect(reasons()).toEqual(['Turned away from the screen for 10 seconds', 'Camera turned off'])
  })

  it('a camera that stops by itself ends the time looking away, without a recap', async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    const started = cameras.starts[0]
    started.onStatus('on')
    await readTo(3)
    started.onSignal({ type: 'headPose', at: Date.now(), pose: 'noFace' })
    await wait(40)
    started.onStatus('failed')
    expect(session.getSnapshot()).toMatchObject({ status: 'running', camera: 'failed', offer: null })
    await session.end()
    expect(reasons()).toEqual(["Face not in the camera's view for 10 seconds", 'Camera stopped working'])
  })

  it("counts a sleep as a pause when the camera stops as the laptop wakes, so it isn't time out of view", async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    const started = cameras.starts[0]
    started.onStatus('on')
    started.onSignal({ type: 'headPose', at: Date.now(), pose: 'noFace' })
    await wait(2)
    vi.setSystemTime(Date.now() + HOUR_MS) // asleep, so no ticks
    started.onStatus('failed')
    await session.end()
    expect(loggedTypes()).toEqual(['paused', 'resumed', 'sessionEnded'])
  })

  it('skips the camera for this session only, keeping the choice for the next session', async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    cameras.starts[0].onStatus('on')

    session.skipCamera()
    expect(camerasOn()).toBe(0)
    cameras.starts[0].onStatus('off')
    expect(session.getSnapshot()).toMatchObject({ camera: 'off', cameraChoice: 'on', cameraSkipped: true })

    // Pause and resume in the same session keeps the camera off.
    session.pause()
    session.resume(DOC)
    expect(cameras.starts).toHaveLength(1)

    // Starting the next session uses the saved 'on' choice again.
    await session.end()
    await startSession()
    expect(cameras.starts).toHaveLength(2)
    expect(session.getSnapshot()).toMatchObject({ camera: 'starting', cameraChoice: 'on', cameraSkipped: false })
  })

  it('reports faceMissing once noFace persists, and checkingCamera clears the stretch', async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    const started = cameras.starts[0]
    started.onStatus('on')
    started.onSignal({ type: 'headPose', at: Date.now(), pose: 'noFace' })
    await wait(15)
    expect(session.getSnapshot().faceMissing).toBe(true)

    session.checkingCamera()
    expect(session.getSnapshot().faceMissing).toBe(false)
    await session.end()
    expect(reasons()).toEqual(["Face not in the camera's view for 10 seconds", 'Checking the camera'])
  })

  async function calibrated() {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    cameras.starts[0].onStatus('on')
    session.startCalibration()
    expect(session.finishCalibration(90)).toBe('on')
  }

  it('uses gaze only when its measured error is small enough', async () => {
    await calibrated()
    expect(session.getSnapshot().gaze).toBe('on')
    expect(cameras.gazeOn).toBe(true)

    session.startCalibration() // Calibrate again
    expect(session.getSnapshot().gaze).toBe('off')
    expect(cameras.gazeOn).toBe(false)
    expect(session.finishCalibration(240)).toBe('tooRough')
    expect(cameras.gazeOn).toBe(false)
    expect(session.finishCalibration(null)).toBe('tooRough')
  })

  it('keeps the calibration across Pause and Resume, and drops it when the session ends', async () => {
    await calibrated()
    const resets = cameras.gazeResets
    session.pause()
    session.resume(DOC)
    expect(session.getSnapshot().gaze).toBe('on')
    expect(cameras.gazeResets).toBe(resets)
    await session.end()
    expect(session.getSnapshot().gaze).toBe('off')
    expect(cameras.gazeResets).toBe(resets + 1)
  })

  it('drops the calibration when the camera is turned off, skipped or stops working', async () => {
    await calibrated()
    session.setCameraOn(false)
    expect(session.getSnapshot().gaze).toBe('off')

    session.setCameraOn(true)
    cameras.starts[1].onStatus('on')
    session.finishCalibration(90)
    session.skipCamera()
    expect(session.getSnapshot().gaze).toBe('off')

    session.setCameraOn(true)
    cameras.starts[2].onStatus('on')
    session.finishCalibration(90)
    cameras.starts[2].onStatus('failed')
    expect(session.getSnapshot().gaze).toBe('off')
    expect(cameras.gazeOn).toBe(false)
  })

  it('ignores a calibration that finishes after the camera stopped working or the session ended', async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    cameras.starts[0].onStatus('on')
    session.startCalibration()
    cameras.starts[0].onStatus('failed')
    expect(session.finishCalibration(90)).toBe('off')
    expect(cameras.gazeOn).toBe(false)

    session.setCameraOn(true)
    cameras.starts[1].onStatus('on')
    session.startCalibration()
    await session.end()
    expect(session.finishCalibration(90)).toBe('off')
    expect(session.getSnapshot().gaze).toBe('off')
    expect(cameras.gazeOn).toBe(false)
  })

  it("asks the reader's view where paragraphs are, and only while it shows one", async () => {
    session.setAccount('amna')
    session.setCameraOn(true)
    await startSession()
    const { locate } = cameras.starts[0]
    expect(locate(10, 20)).toBeNull()
    session.setParagraphLocator((x, y) => (x === 10 && y === 20 ? 'p3' : null))
    expect(locate(10, 20)).toBe('p3')
    session.setParagraphLocator(null)
    expect(locate(10, 20)).toBeNull()
  })
})

describe('keepaliveBatchSize', () => {
  const offer = (n: number): SessionEvent => ({
    type: 'interventionOffered',
    at: T0,
    intervention: {
      id: `offer${n}`,
      kind: 'quiz',
      at: T0,
      paragraphIds: paragraphs(1, 50).map((paragraph) => paragraph.id),
      whyNow: { detected: 'é'.repeat(300), threshold: 'b'.repeat(300), action: 'c'.repeat(300) },
    },
  })

  it('fits as many events as stay under the keepalive limit', () => {
    const events = Array.from({ length: 200 }, (_, n) => offer(n))
    const size = session.keepaliveBatchSize(events)
    const bytes = (count: number) => new TextEncoder().encode(JSON.stringify({ events: events.slice(0, count) })).length
    expect(size).toBeGreaterThan(1)
    expect(size).toBeLessThan(200)
    expect(bytes(size)).toBeLessThanOrEqual(60_000)
    expect(bytes(size + 1)).toBeGreaterThan(60_000)
  })

  it('takes all of a small batch', () => {
    expect(session.keepaliveBatchSize([{ type: 'paused', at: T0 }, { type: 'resumed', at: T0 }])).toBe(2)
  })
})
