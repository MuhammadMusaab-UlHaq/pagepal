// Study sessions and their event logs. One session per account is open at a time. Every event is checked and
// rebuilt from its known fields before it is stored, so nothing else (paragraph text, for one) gets into the log.
// Every query checks user_id too: another user's session is "not found", never "forbidden".
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import express from 'express'
import type { Response, Router } from 'express'
import { MAX_EVENT_TEXT_CHARS, MAX_INTERVENTION_PARAGRAPHS, MAX_SESSION_EVENTS_PER_REQUEST } from '../src/limits.ts'
import type {
  AttentionState,
  Intervention,
  InterventionKind,
  InterventionResponse,
  OpenSession,
  SessionEvent,
  WhyNow,
} from '../src/types.ts'
import { currentUser, requireUser } from './auth.ts'
import { isRecord, PARAGRAPH_ID_PATTERN, SMALL_JSON_LIMIT_BYTES } from './docs.ts'

// 200 offers with full "why now" lines and 50 paragraph ids each come to about 400 KB.
const EVENTS_JSON_LIMIT_BYTES = 512 * 1024
const MAX_ID_CHARS = 100
const MAX_QUIZ_QUESTIONS = 50
const STATES: readonly AttentionState[] = ['focused', 'stuck', 'drifted', 'away']
const KINDS: readonly InterventionKind[] = ['recap', 'explain', 'quiz']
const RESPONSES: readonly InterventionResponse[] = ['accepted', 'notNow', 'expired']

interface SessionRow {
  id: string
  doc_id: string | null
}

export function sessionsRouter(db: DatabaseSync): Router {
  const router = express.Router()
  router.use(requireUser(db))

  router.post('/:id/events', express.json({ limit: EVENTS_JSON_LIMIT_BYTES }), (req, res) => {
    const userId = currentUser(res).id
    const session = db
      .prepare('SELECT ended_at FROM study_sessions WHERE id = ? AND user_id = ?')
      .get(req.params.id, userId) as { ended_at: number | null } | undefined
    if (!session) return notFound(res)
    const events = readEvents(req.body)
    if (!events) {
      res.status(400).json({ error: 'invalidEvents' })
      return
    }
    if (session.ended_at !== null) {
      res.status(409).json({ error: 'sessionEnded' })
      return
    }
    inTransaction(db, () => appendEvents(db, req.params.id, userId, events))
    res.status(204).end()
  })

  router.use(express.json({ limit: SMALL_JSON_LIMIT_BYTES }))

  router.post('/', (req, res) => {
    const docId: unknown = isRecord(req.body) ? req.body.docId : undefined
    if (typeof docId !== 'string' || docId.length > MAX_ID_CHARS) {
      res.status(400).json({ error: 'badRequest' })
      return
    }
    const userId = currentUser(res).id
    const doc = db.prepare('SELECT id FROM docs WHERE id = ? AND user_id = ?').get(docId, userId)
    if (!doc) return notFound(res)
    const id = randomUUID()
    const startedAt = Date.now()
    inTransaction(db, () => {
      const open = db
        .prepare('SELECT id FROM study_sessions WHERE user_id = ? AND ended_at IS NULL')
        .all(userId) as unknown as { id: string }[]
      for (const session of open) appendEvents(db, session.id, userId, [{ type: 'sessionEnded', at: startedAt }])
      db.prepare('INSERT INTO study_sessions (id, user_id, doc_id, started_at) VALUES (?, ?, ?, ?)').run(
        id,
        userId,
        docId,
        startedAt,
      )
      appendEvents(db, id, userId, [{ type: 'sessionStarted', at: startedAt, docId }])
    })
    res.status(201).json({ session: { id, docId, startedAt } })
  })

  router.get('/open', (_req, res) => {
    const userId = currentUser(res).id
    const row = db
      .prepare(
        `SELECT id, doc_id FROM study_sessions WHERE user_id = ? AND ended_at IS NULL
         ORDER BY started_at DESC, rowid DESC LIMIT 1`,
      )
      .get(userId) as SessionRow | undefined
    if (!row) {
      res.json({ session: null })
      return
    }
    const events = db
      .prepare(
        `SELECT session_events.event FROM session_events
         JOIN study_sessions ON study_sessions.id = session_events.session_id
         WHERE session_events.session_id = ? AND study_sessions.user_id = ?
         ORDER BY session_events.seq`,
      )
      .all(row.id, userId) as unknown as { event: string }[]
    const session: OpenSession = { id: row.id, docId: row.doc_id, events: events.map((e) => JSON.parse(e.event)) }
    res.json({ session })
  })

  // The account's sessions, newest first, for the session summaries: optionally only those on one PDF.
  router.get('/', (req, res) => {
    const userId = currentUser(res).id
    const docId = req.query.docId
    if (docId !== undefined && (typeof docId !== 'string' || docId.length < 1 || docId.length > MAX_ID_CHARS)) {
      res.status(400).json({ error: 'badRequest' })
      return
    }
    const rows = (
      docId === undefined
        ? db
            .prepare(
              `SELECT id, doc_id, started_at, ended_at FROM study_sessions WHERE user_id = ?
               ORDER BY started_at DESC, rowid DESC LIMIT ?`,
            )
            .all(userId, MAX_LISTED_SESSIONS)
        : db
            .prepare(
              `SELECT id, doc_id, started_at, ended_at FROM study_sessions WHERE user_id = ? AND doc_id = ?
               ORDER BY started_at DESC, rowid DESC LIMIT ?`,
            )
            .all(userId, docId, MAX_LISTED_SESSIONS)
    ) as unknown as ListedRow[]
    res.json({ sessions: rows.map(listed) })
  })

  // One session with its whole log, for its summary. Ended or still open.
  router.get('/:id', (req, res) => {
    const userId = currentUser(res).id
    const row = db
      .prepare('SELECT id, doc_id, started_at, ended_at FROM study_sessions WHERE id = ? AND user_id = ?')
      .get(req.params.id, userId) as ListedRow | undefined
    if (!row) return notFound(res)
    const events = db
      .prepare('SELECT event FROM session_events WHERE session_id = ? ORDER BY seq')
      .all(row.id) as unknown as { event: string }[]
    res.json({ session: { ...listed(row), events: events.map((e) => JSON.parse(e.event)) } })
  })

  return router
}

// A study's worth for one participant, with room to spare; the list is only for picking one to look at.
const MAX_LISTED_SESSIONS = 200

interface ListedRow {
  id: string
  doc_id: string | null
  started_at: number
  ended_at: number | null
}

function listed(row: ListedRow) {
  return { id: row.id, docId: row.doc_id, startedAt: row.started_at, endedAt: row.ended_at }
}

function notFound(res: Response): void {
  res.status(404).json({ error: 'notFound' })
}

function inTransaction(db: DatabaseSync, work: () => void): void {
  db.exec('BEGIN')
  try {
    work()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** For a session the caller has checked belongs to `userId`. A sessionEnded event ends it. */
function appendEvents(db: DatabaseSync, sessionId: string, userId: number, events: SessionEvent[]): void {
  const { next } = db
    .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM session_events WHERE session_id = ?')
    .get(sessionId) as { next: number }
  const insert = db.prepare('INSERT INTO session_events (session_id, seq, at, event) VALUES (?, ?, ?, ?)')
  events.forEach((event, i) => insert.run(sessionId, next + i, event.at, JSON.stringify(event)))
  const ended = events.find((event) => event.type === 'sessionEnded')
  if (ended) {
    db.prepare('UPDATE study_sessions SET ended_at = ? WHERE id = ? AND user_id = ?').run(ended.at, sessionId, userId)
  }
}

/** The events rebuilt from their known fields, or null if anything is wrong. Only the server writes sessionStarted. */
function readEvents(body: unknown): SessionEvent[] | null {
  if (!isRecord(body) || !Array.isArray(body.events)) return null
  const list: unknown[] = body.events
  if (list.length < 1 || list.length > MAX_SESSION_EVENTS_PER_REQUEST) return null
  const events: SessionEvent[] = []
  for (const value of list) {
    const event = readEvent(value)
    if (!event) return null
    events.push(event)
  }
  // Nothing can follow the end of a session.
  const endIndex = events.findIndex((event) => event.type === 'sessionEnded')
  if (endIndex !== -1 && endIndex !== events.length - 1) return null
  return events
}

function readEvent(value: unknown): SessionEvent | null {
  if (!isRecord(value) || !isTime(value.at)) return null
  const at = value.at
  switch (value.type) {
    case 'stateChanged':
      if (!isOneOf(value.state, STATES) || !isText(value.reason)) return null
      return { type: 'stateChanged', at, state: value.state, reason: value.reason }
    case 'interventionOffered': {
      const intervention = readIntervention(value.intervention)
      return intervention && { type: 'interventionOffered', at, intervention }
    }
    case 'interventionAnswered':
      if (!isId(value.interventionId) || !isOneOf(value.response, RESPONSES)) return null
      return { type: 'interventionAnswered', at, interventionId: value.interventionId, response: value.response }
    case 'quizAnswered': {
      const { interventionId, correct, total } = value
      if (!isId(interventionId) || !isCount(total) || total > MAX_QUIZ_QUESTIONS || !isCount(correct) || correct > total) {
        return null
      }
      return { type: 'quizAnswered', at, interventionId, correct, total }
    }
    case 'chatAsked':
    case 'paused':
    case 'resumed':
    case 'sessionEnded':
      return { type: value.type, at }
    default:
      return null
  }
}

function readIntervention(value: unknown): Intervention | null {
  if (!isRecord(value)) return null
  const { id, kind, at, paragraphIds, whyNow } = value
  if (!isId(id) || !isOneOf(kind, KINDS) || !isTime(at)) return null
  if (!Array.isArray(paragraphIds) || paragraphIds.length < 1 || paragraphIds.length > MAX_INTERVENTION_PARAGRAPHS) {
    return null
  }
  if (!paragraphIds.every((paragraphId) => typeof paragraphId === 'string' && PARAGRAPH_ID_PATTERN.test(paragraphId))) {
    return null
  }
  if (!isRecord(whyNow)) return null
  const { detected, threshold, action } = whyNow
  if (!isText(detected) || !isText(threshold) || !isText(action)) return null
  const why: WhyNow = { detected, threshold, action }
  return { id, kind, at, paragraphIds: paragraphIds as string[], whyNow: why }
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= MAX_EVENT_TEXT_CHARS
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= MAX_ID_CHARS
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && (options as readonly string[]).includes(value)
}
