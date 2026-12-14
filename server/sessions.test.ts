import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DocSummary, Intervention, NewDoc, OpenSession, SessionEvent } from '../src/types.ts'
import { createApp } from './app.ts'
import { openDatabase } from './db.ts'

const PDF_BYTES = Buffer.from('%PDF-1.4\n% Stands in for a real PDF.\n%%EOF\n')
const NEW_DOC: NewDoc = {
  name: 'Reading study',
  pageCount: 1,
  sections: [
    {
      id: 's1',
      title: null,
      titleBox: null,
      paragraphs: [
        { id: 'p1', text: 'A short note.', page: 1, boxes: [{ page: 1, left: 72, bottom: 757.6, right: 150, top: 769.6 }] },
      ],
    },
  ],
  pdf: PDF_BYTES.toString('base64'),
  thumbnail: null,
}
const T0 = 1_800_000_000_000

const OFFER: Intervention = {
  id: 'offer-1',
  kind: 'recap',
  at: T0 + 2000,
  paragraphIds: ['p1'],
  whyNow: {
    detected: 'You were on another tab or app for 45 s',
    threshold: 'A recap is offered after 30 s away',
    action: 'Offering a recap of the last paragraph you read before you left',
  },
}

let server: http.Server
let baseUrl = ''

beforeAll(async () => {
  server = http.createServer(createApp(openDatabase(':memory:')))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
})

function api(method: string, path: string, { body, cookie }: { body?: unknown; cookie?: string } = {}) {
  const headers: Record<string, string> = {}
  if (method !== 'GET') headers['Content-Type'] = 'application/json'
  if (cookie) headers.Cookie = cookie
  return fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

async function signUp(username: string): Promise<string> {
  const response = await api('POST', '/api/auth/sign-up', { body: { username, password: 'correct horse' } })
  expect(response.status).toBe(201)
  return response.headers.getSetCookie()[0].split(';')[0]
}

async function addDoc(cookie: string): Promise<string> {
  const response = await api('POST', '/api/docs', { cookie, body: NEW_DOC })
  expect(response.status).toBe(201)
  return ((await response.json()) as { doc: DocSummary }).doc.id
}

async function startSession(cookie: string, docId: string): Promise<string> {
  const response = await api('POST', '/api/sessions', { cookie, body: { docId } })
  expect(response.status).toBe(201)
  const { session } = (await response.json()) as { session: { id: string; docId: string; startedAt: number } }
  expect(session).toEqual({ id: expect.any(String), docId, startedAt: expect.any(Number) })
  return session.id
}

async function openSession(cookie: string): Promise<OpenSession | null> {
  const response = await api('GET', '/api/sessions/open', { cookie })
  expect(response.status).toBe(200)
  return ((await response.json()) as { session: OpenSession | null }).session
}

function sendEvents(cookie: string, sessionId: string, events: unknown) {
  return api('POST', `/api/sessions/${sessionId}/events`, { cookie, body: { events } })
}

async function expectError(response: Response, status: number, error: string, label?: string) {
  expect(response.status, label).toBe(status)
  expect(await response.json(), label).toEqual({ error })
}

// Each sign-up runs scrypt, which is slow on purpose.
describe('study sessions', { timeout: 30_000 }, () => {
  it('starts, keeps the log in order, and ends', async () => {
    const cookie = await signUp('student1')
    const docId = await addDoc(cookie)
    expect(await openSession(cookie)).toBeNull()

    const id = await startSession(cookie, docId)
    const started = await openSession(cookie)
    expect(started).toEqual({ id, docId, events: [{ type: 'sessionStarted', at: expect.any(Number), docId }] })

    const events: SessionEvent[] = [
      { type: 'stateChanged', at: T0 + 1000, state: 'drifted', reason: 'On another tab or app for 10 s' },
      { type: 'stateChanged', at: T0 + 2000, state: 'focused', reason: 'Back after 45 s on another tab or app' },
      { type: 'interventionOffered', at: T0 + 2000, intervention: OFFER },
      { type: 'interventionAnswered', at: T0 + 3000, interventionId: 'offer-1', response: 'accepted' },
    ]
    expect((await sendEvents(cookie, id, events)).status).toBe(204)
    const more: SessionEvent[] = [
      { type: 'paused', at: T0 + 4000 },
      { type: 'resumed', at: T0 + 5000 },
      { type: 'quizAnswered', at: T0 + 6000, interventionId: 'offer-2', correct: 2, total: 3 },
      { type: 'chatAsked', at: T0 + 6500 },
    ]
    expect((await sendEvents(cookie, id, more)).status).toBe(204)
    expect((await openSession(cookie))?.events).toEqual([started?.events[0], ...events, ...more])

    expect((await sendEvents(cookie, id, [{ type: 'sessionEnded', at: T0 + 7000 }])).status).toBe(204)
    expect(await openSession(cookie)).toBeNull()
    await expectError(await sendEvents(cookie, id, [{ type: 'paused', at: T0 + 8000 }]), 409, 'sessionEnded')
  })

  it('keeps one open session: starting another ends the first', async () => {
    const cookie = await signUp('student2')
    const first = await startSession(cookie, await addDoc(cookie))
    const secondDoc = await addDoc(cookie)
    const second = await startSession(cookie, secondDoc)
    expect(await openSession(cookie)).toMatchObject({ id: second, docId: secondDoc })
    await expectError(await sendEvents(cookie, first, [{ type: 'paused', at: T0 }]), 409, 'sessionEnded')
  })

  it("keeps each user's sessions to themselves", async () => {
    const owner = await signUp('student3')
    const docId = await addDoc(owner)
    const id = await startSession(owner, docId)
    const other = await signUp('student4')

    expect(await openSession(other)).toBeNull()
    await expectError(await sendEvents(other, id, [{ type: 'paused', at: T0 }]), 404, 'notFound')
    await expectError(await api('POST', '/api/sessions', { cookie: other, body: { docId } }), 404, 'notFound')
    // The other user's start didn't end the owner's session.
    expect((await openSession(owner))?.id).toBe(id)
    expect((await openSession(owner))?.events).toHaveLength(1)
  })

  it('needs a signed-in user, a doc of theirs, and a known session', async () => {
    await expectError(await api('GET', '/api/sessions/open'), 401, 'signedOut')
    const cookie = await signUp('student5')
    await expectError(await api('POST', '/api/sessions', { cookie, body: { docId: 'missing' } }), 404, 'notFound')
    for (const body of [{}, { docId: 7 }, { docId: 'x'.repeat(101) }, 'docId']) {
      await expectError(await api('POST', '/api/sessions', { cookie, body }), 400, 'badRequest', JSON.stringify(body))
    }
    await expectError(await sendEvents(cookie, 'missing', [{ type: 'paused', at: T0 }]), 404, 'notFound')
  })

  it('refuses malformed events and keeps none of the request', async () => {
    const cookie = await signUp('student6')
    const id = await startSession(cookie, await addDoc(cookie))
    const offered = (intervention: unknown) => ({ type: 'interventionOffered', at: T0, intervention })
    const invalid: [string, unknown][] = [
      ['not a list', { type: 'paused', at: T0 }],
      ['empty list', []],
      ['201 events', Array.from({ length: 201 }, () => ({ type: 'paused', at: T0 }))],
      ['unknown type', [{ type: 'gaze', at: T0 }]],
      ['sessionStarted from the browser', [{ type: 'sessionStarted', at: T0, docId: 'x' }]],
      ['no time', [{ type: 'paused' }]],
      ['time as text', [{ type: 'paused', at: '1' }]],
      ['time not finite', [{ type: 'paused', at: null }]],
      ['unknown state', [{ type: 'stateChanged', at: T0, state: 'bored', reason: 'x' }]],
      ['reason over 300 characters', [{ type: 'stateChanged', at: T0, state: 'away', reason: 'x'.repeat(301) }]],
      ['unknown kind', [offered({ ...OFFER, kind: 'summary' })]],
      ['no paragraphs', [offered({ ...OFFER, paragraphIds: [] })]],
      ['51 paragraphs', [offered({ ...OFFER, paragraphIds: Array.from({ length: 51 }, (_, i) => `p${i + 1}`) })]],
      ['paragraph text for an id', [offered({ ...OFFER, paragraphIds: ['The first paragraph says…'] })]],
      ['why-now line too long', [offered({ ...OFFER, whyNow: { ...OFFER.whyNow, action: 'x'.repeat(301) } })]],
      ['why-now line missing', [offered({ ...OFFER, whyNow: { detected: 'x', threshold: 'y' } })]],
      ['unknown response', [{ type: 'interventionAnswered', at: T0, interventionId: 'offer-1', response: 'maybe' }]],
      ['more right than asked', [{ type: 'quizAnswered', at: T0, interventionId: 'q', correct: 4, total: 3 }]],
      ['an event after the end', [{ type: 'sessionEnded', at: T0 }, { type: 'paused', at: T0 }]],
      ['one bad event among good ones', [{ type: 'paused', at: T0 }, { type: 'resumed' }]],
    ]
    for (const [label, events] of invalid) {
      await expectError(await sendEvents(cookie, id, events), 400, 'invalidEvents', label)
    }
    expect((await openSession(cookie))?.events).toHaveLength(1)
  })

  it('stores only the known fields of each event', async () => {
    const cookie = await signUp('student7')
    const id = await startSession(cookie, await addDoc(cookie))
    const withExtras = {
      type: 'interventionOffered',
      at: T0,
      text: 'A short note.',
      intervention: { ...OFFER, paragraphText: 'A short note.', whyNow: { ...OFFER.whyNow, image: 'data:' } },
    }
    expect((await sendEvents(cookie, id, [withExtras])).status).toBe(204)
    expect((await openSession(cookie))?.events[1]).toEqual({ type: 'interventionOffered', at: T0, intervention: OFFER })
  })

  it('never stores a chat question or answer, only when it was asked', async () => {
    const cookie = await signUp('student9')
    const id = await startSession(cookie, await addDoc(cookie))
    const withText = { type: 'chatAsked', at: T0, question: 'What is a cell?', answer: 'A small unit.' }
    expect((await sendEvents(cookie, id, [withText])).status).toBe(204)
    expect((await openSession(cookie))?.events[1]).toEqual({ type: 'chatAsked', at: T0 })
  })

  it("lists the account's sessions newest first, all or for one PDF, and gives back a whole log", async () => {
    const cookie = await signUp('student10')
    const firstDoc = await addDoc(cookie)
    const secondDoc = await addDoc(cookie)
    const first = await startSession(cookie, firstDoc)
    expect((await sendEvents(cookie, first, [{ type: 'chatAsked', at: T0 + 1000 }, { type: 'sessionEnded', at: T0 + 2000 }])).status).toBe(204)
    const second = await startSession(cookie, secondDoc) // still open

    const all = await api('GET', '/api/sessions', { cookie })
    expect(all.status).toBe(200)
    expect(await all.json()).toEqual({
      sessions: [
        { id: second, docId: secondDoc, startedAt: expect.any(Number), endedAt: null },
        { id: first, docId: firstDoc, startedAt: expect.any(Number), endedAt: T0 + 2000 },
      ],
    })
    const onFirst = (await (await api('GET', `/api/sessions?docId=${firstDoc}`, { cookie })).json()) as { sessions: { id: string }[] }
    expect(onFirst.sessions.map((session) => session.id)).toEqual([first])

    const log = await api('GET', `/api/sessions/${first}`, { cookie })
    expect(log.status).toBe(200)
    expect(await log.json()).toEqual({
      session: {
        id: first,
        docId: firstDoc,
        startedAt: expect.any(Number),
        endedAt: T0 + 2000,
        events: [
          { type: 'sessionStarted', at: expect.any(Number), docId: firstDoc },
          { type: 'chatAsked', at: T0 + 1000 },
          { type: 'sessionEnded', at: T0 + 2000 },
        ],
      },
    })
    await expectError(await api('GET', `/api/sessions?docId=${'x'.repeat(101)}`, { cookie }), 400, 'badRequest')
  })

  it("never shows another account's sessions, and needs a sign-in", async () => {
    const owner = await signUp('student11')
    const id = await startSession(owner, await addDoc(owner))
    const other = await signUp('student12')
    await expectError(await api('GET', `/api/sessions/${id}`, { cookie: other }), 404, 'notFound')
    expect(await (await api('GET', '/api/sessions', { cookie: other })).json()).toEqual({ sessions: [] })
    expect((await api('GET', `/api/sessions/${id}`)).status).toBe(401)
    expect((await api('GET', '/api/sessions')).status).toBe(401)
  })

  it("keeps a session's log when its PDF is removed", async () => {
    const cookie = await signUp('student8')
    const docId = await addDoc(cookie)
    const id = await startSession(cookie, docId)
    expect((await sendEvents(cookie, id, [{ type: 'paused', at: T0 }])).status).toBe(204)
    expect((await api('DELETE', `/api/docs/${docId}`, { cookie })).status).toBe(204)
    const session = await openSession(cookie)
    expect(session).toMatchObject({ id, docId: null })
    expect(session?.events.map((event) => event.type)).toEqual(['sessionStarted', 'paused'])
    expect((await sendEvents(cookie, id, [{ type: 'sessionEnded', at: T0 + 1000 }])).status).toBe(204)
  })
})
