import { afterEach, describe, expect, it, vi } from 'vitest'
import { accountSignal, askAboutText, getMe, getQuiz, getRecap, getStudySession, listDocs, listStudySessions, signOut } from './api.ts'

/** The server gives every request this answer. */
function serverAnswers(status: 204 | 401) {
  const body = status === 401 ? JSON.stringify({ error: 'signedOut' }) : null
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('accountSignal', () => {
  it('is aborted by signing out, and the next account gets a new one', async () => {
    serverAnswers(204)
    const before = accountSignal()
    await signOut()
    expect(before.aborted).toBe(true)
    expect(accountSignal().aborted).toBe(false)
  })

  it('is aborted when a call finds that the session has ended', async () => {
    serverAnswers(401)
    const before = accountSignal()
    await expect(listDocs()).rejects.toMatchObject({ status: 401 })
    expect(before.aborted).toBe(true)
    expect(accountSignal().aborted).toBe(false)
  })

  it("isn't aborted when getMe finds that nobody is signed in", async () => {
    serverAnswers(401)
    const before = accountSignal()
    await expect(getMe()).rejects.toMatchObject({ status: 401 })
    expect(before.aborted).toBe(false)
  })
})

describe('buddy calls', () => {
  const ask = { docId: 'doc-1', paragraphIds: ['p2', 'p3'] }

  function serverSends(status: number, body: unknown) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('posts the paragraphs as JSON and returns the answer', async () => {
    const fetchMock = serverSends(200, { text: 'A recap.' })
    expect(await getRecap(ask, new AbortController().signal)).toBe('A recap.')
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(path).toBe('/api/buddy/recap')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body as string)).toEqual(ask)
  })

  it('sends a chat question along with the paragraphs', async () => {
    const fetchMock = serverSends(200, { text: 'An answer.' })
    expect(await askAboutText(ask, 'Why?', new AbortController().signal)).toBe('An answer.')
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(path).toBe('/api/buddy/chat')
    expect(JSON.parse(init.body as string)).toEqual({ ...ask, question: 'Why?' })
  })

  it('returns the quiz questions', async () => {
    const questions = [{ question: 'Q?', options: ['A', 'B', 'C'], answer: 1 }]
    serverSends(200, { questions })
    expect(await getQuiz(ask, new AbortController().signal)).toEqual(questions)
  })

  it("throws the server's error code", async () => {
    serverSends(429, { error: 'buddyBusy' })
    await expect(getRecap(ask, new AbortController().signal)).rejects.toMatchObject({ status: 429, code: 'buddyBusy' })
  })

  it('stops when its own signal or the account signal is aborted', async () => {
    const fetchMock = vi.fn((_path: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', fetchMock)

    const controller = new AbortController()
    const closed = getRecap(ask, controller.signal)
    controller.abort()
    await expect(closed).rejects.toMatchObject({ code: 'unreachable' })

    const signedOut = getRecap(ask, new AbortController().signal)
    const accountGone = accountSignal()
    fetchMock.mockImplementationOnce(async () => new Response(null, { status: 204 }))
    await signOut()
    expect(accountGone.aborted).toBe(true)
    await expect(signedOut).rejects.toMatchObject({ code: 'unreachable' })
  })
})

describe('session summaries', () => {
  function serverSends(body: unknown) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('lists sessions, all or for one PDF, with its id made safe for the address', async () => {
    const fetchMock = serverSends({ sessions: [] })
    expect(await listStudySessions()).toEqual([])
    await listStudySessions('a b&c')
    expect(fetchMock.mock.calls.map((call) => (call as unknown as [string])[0])).toEqual([
      '/api/sessions',
      '/api/sessions?docId=a%20b%26c',
    ])
  })

  it('gets one session with its log', async () => {
    const session = { id: 's1', docId: 'd1', startedAt: 1, endedAt: 2, events: [] }
    const fetchMock = serverSends({ session })
    expect(await getStudySession('s1')).toEqual(session)
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('/api/sessions/s1')
  })
})
