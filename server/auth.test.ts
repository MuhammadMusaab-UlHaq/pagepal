import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  createSession,
  deleteSession,
  findSessionUser,
  hashPassword,
  isValidPassword,
  isValidUsername,
  SESSION_DAYS,
  verifyPassword,
} from './auth.ts'
import { openDatabase } from './db.ts'

const DAY_MS = 24 * 60 * 60 * 1000

function databaseWithUser() {
  const db = openDatabase(':memory:')
  const { lastInsertRowid } = db
    .prepare('INSERT INTO users (username, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run('p07', new Uint8Array(16), new Uint8Array(64), 0)
  return { db, userId: Number(lastInsertRowid) }
}

// scrypt is slow on purpose.
describe('passwords', { timeout: 30_000 }, () => {
  it('hashes the same password differently each time', async () => {
    const first = await hashPassword('correct horse')
    const second = await hashPassword('correct horse')
    expect(first.salt).not.toEqual(second.salt)
    expect(first.hash).not.toEqual(second.hash)
  })

  it('accepts the right password and rejects a wrong one', async () => {
    const { salt, hash } = await hashPassword('correct horse')
    expect(await verifyPassword('correct horse', salt, hash)).toBe(true)
    expect(await verifyPassword('correct horsE', salt, hash)).toBe(false)
  })
})

describe('sessions', () => {
  it('stores the SHA-256 of the token, never the token', () => {
    const { db, userId } = databaseWithUser()
    const token = createSession(db, userId)
    expect(db.prepare('SELECT * FROM sessions').all()).toEqual([
      { token_hash: createHash('sha256').update(token).digest('hex'), user_id: userId, expires_at: expect.any(Number) },
    ])
  })

  it('finds the user for a live token, and nobody for an unknown or expired one', () => {
    const { db, userId } = databaseWithUser()
    const now = Date.now()
    const token = createSession(db, userId, now)
    expect(findSessionUser(db, token, now)).toEqual({ id: userId, username: 'p07' })
    expect(findSessionUser(db, 'not-a-real-token', now)).toBeNull()
    expect(findSessionUser(db, token, now + SESSION_DAYS * DAY_MS - 1)).toEqual({ id: userId, username: 'p07' })
    expect(findSessionUser(db, token, now + SESSION_DAYS * DAY_MS)).toBeNull()
  })

  it('clears out expired sessions when a new one starts', () => {
    const { db, userId } = databaseWithUser()
    createSession(db, userId, 0)
    const token = createSession(db, userId, SESSION_DAYS * DAY_MS)
    expect(db.prepare('SELECT token_hash FROM sessions').all()).toEqual([
      { token_hash: createHash('sha256').update(token).digest('hex') },
    ])
  })

  it('deletes a session', () => {
    const { db, userId } = databaseWithUser()
    const token = createSession(db, userId)
    deleteSession(db, token)
    expect(findSessionUser(db, token)).toBeNull()
  })
})

describe('validation', () => {
  it('takes usernames of 2 to 32 letters, digits, dots, dashes and underscores', () => {
    const valid = ['ab', 'p07', 'P.07_x-y', 'a'.repeat(32)]
    const invalid = ['', 'a', 'a'.repeat(33), 'has space', 'ünï', 'p07\n', 'p07@uni', 42, null, undefined]
    expect(valid.filter((value) => !isValidUsername(value))).toEqual([])
    expect(invalid.filter(isValidUsername)).toEqual([])
  })

  it('takes passwords of 8 to 128 characters', () => {
    const valid = ['12345678', 'correct horse battery staple', 'x'.repeat(128)]
    const invalid = ['', '1234567', 'x'.repeat(129), 12345678, null, undefined]
    expect(valid.filter((value) => !isValidPassword(value))).toEqual([])
    expect(invalid.filter(isValidPassword)).toEqual([])
  })
})
