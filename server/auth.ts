// Accounts and sign-in sessions. Passwords are kept as scrypt hashes; a session cookie's token is kept
// only as its SHA-256, so a copy of the database can't be used to sign in.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import express from 'express'
import type { CookieOptions, Request, RequestHandler, Response, Router } from 'express'
import { PASSWORD_MAX_CHARS, PASSWORD_MIN_CHARS, USERNAME_PATTERN } from '../src/limits.ts'

const SESSION_COOKIE = 'pagepal_session'
export const SESSION_DAYS = 30
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000
const SESSION_TOKEN_BYTES = 32
const SALT_BYTES = 16
const KEY_BYTES = 64
// OWASP's minimum scrypt settings. They need 128 × N × r bytes = 128 MiB, over Node's default 32 MiB limit.
const SCRYPT_COST = 2 ** 17
const SCRYPT_BLOCK_SIZE = 8
const SCRYPT_PARALLELISM = 1
const SCRYPT_MAXMEM_BYTES = 256 * 1024 * 1024
// No Secure flag: the app is plain http on this laptop's loopback address.
const COOKIE_OPTIONS: CookieOptions = { httpOnly: true, sameSite: 'strict', path: '/' }

export interface SessionUser {
  id: number
  username: string
}

interface UserRow {
  id: number
  username: string
  password_salt: Uint8Array
  password_hash: Uint8Array
}

export function isValidUsername(value: unknown): value is string {
  return typeof value === 'string' && USERNAME_PATTERN.test(value)
}

export function isValidPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length >= PASSWORD_MIN_CHARS && value.length <= PASSWORD_MAX_CHARS
}

export async function hashPassword(password: string): Promise<{ salt: Buffer; hash: Buffer }> {
  const salt = randomBytes(SALT_BYTES)
  return { salt, hash: await deriveKey(password, salt) }
}

export async function verifyPassword(password: string, salt: Uint8Array, hash: Uint8Array): Promise<boolean> {
  const key = await deriveKey(password, salt)
  return key.length === hash.length && timingSafeEqual(key, hash)
}

function deriveKey(password: string, salt: Uint8Array): Promise<Buffer> {
  const options = { N: SCRYPT_COST, r: SCRYPT_BLOCK_SIZE, p: SCRYPT_PARALLELISM, maxmem: SCRYPT_MAXMEM_BYTES }
  return new Promise((resolve, reject) => {
    // NFKC, so a password typed with a different keyboard or input method still matches.
    scrypt(password.normalize('NFKC'), salt, KEY_BYTES, options, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

/** Returns the new session's token, for the cookie. Expired sessions are cleared out here. */
export function createSession(db: DatabaseSync, userId: number, now = Date.now()): string {
  const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url')
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash(token),
    userId,
    now + SESSION_MS,
  )
  return token
}

/** Null for an unknown or expired token. */
export function findSessionUser(db: DatabaseSync, token: string, now = Date.now()): SessionUser | null {
  const user = db
    .prepare(
      `SELECT users.id, users.username FROM sessions JOIN users ON users.id = sessions.user_id
       WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
    )
    .get(tokenHash(token), now) as SessionUser | undefined
  return user ?? null
}

export function deleteSession(db: DatabaseSync, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token))
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function sessionToken(req: Request): string | null {
  const prefix = `${SESSION_COOKIE}=`
  const cookie = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
  return cookie ? cookie.slice(prefix.length) : null
}

/** Lets the request through only with a live session, and puts its user in res.locals.user. */
export function requireUser(db: DatabaseSync): RequestHandler {
  return (req, res, next) => {
    const token = sessionToken(req)
    const user = token === null ? null : findSessionUser(db, token)
    if (!user) {
      res.status(401).json({ error: 'signedOut' })
      return
    }
    res.locals.user = user
    next()
  }
}

/** The signed-in user, for handlers behind requireUser. */
export function currentUser(res: Response): SessionUser {
  return res.locals.user as SessionUser
}

export function authRouter(db: DatabaseSync): Router {
  const router = express.Router()

  router.post('/auth/sign-up', async (req, res) => {
    const { username, password } = (req.body ?? {}) as Record<string, unknown>
    if (!isValidUsername(username)) {
      res.status(400).json({ error: 'invalidUsername' })
      return
    }
    if (!isValidPassword(password)) {
      res.status(400).json({ error: 'invalidPassword' })
      return
    }
    const { salt, hash } = await hashPassword(password)
    // OR IGNORE plus the unique username: a double click can't create two accounts.
    const result = db
      .prepare('INSERT OR IGNORE INTO users (username, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(username, salt, hash, Date.now())
    if (result.changes === 0) {
      res.status(409).json({ error: 'usernameTaken' })
      return
    }
    res.cookie(SESSION_COOKIE, createSession(db, Number(result.lastInsertRowid)), { ...COOKIE_OPTIONS, maxAge: SESSION_MS })
    res.status(201).json({ username })
  })

  router.post('/auth/sign-in', async (req, res) => {
    const { username, password } = (req.body ?? {}) as Record<string, unknown>
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'badRequest' })
      return
    }
    const user = db
      .prepare('SELECT id, username, password_salt, password_hash FROM users WHERE username = ?')
      .get(username) as UserRow | undefined
    if (!user || !(await verifyPassword(password, user.password_salt, user.password_hash))) {
      res.status(401).json({ error: 'wrongCredentials' })
      return
    }
    res.cookie(SESSION_COOKIE, createSession(db, user.id), { ...COOKIE_OPTIONS, maxAge: SESSION_MS })
    res.json({ username: user.username })
  })

  router.post('/auth/sign-out', (req, res) => {
    const token = sessionToken(req)
    if (token !== null) deleteSession(db, token)
    res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS)
    res.status(204).end()
  })

  router.get('/me', requireUser(db), (_req, res) => {
    res.json({ username: currentUser(res).username })
  })

  return router
}
