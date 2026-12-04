import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenSession, Section, SessionEvent, StudyDoc } from '../types.ts'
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

/** Just enough of the page for the session and its sensors. */
class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible'
  hasFocus(): boolean {
    return true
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
