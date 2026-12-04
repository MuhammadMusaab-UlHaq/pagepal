import { afterEach, describe, expect, it, vi } from 'vitest'
import { accountSignal, getMe, listDocs, signOut } from './api.ts'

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
