import { useEffect, useState } from 'react'
import { listStudySessions, type ListedSession } from '../api.ts'
import { followLink, summaryPath } from '../router.ts'
import type { DocSummary } from '../types.ts'
import { sessionLength, sessionWhen } from './summaryText.ts'

// Enough to find this week's sessions without a long page; the rest are one click away.
const SHOWN_AT_FIRST = 10

/**
 * The library's list of past study sessions, newest first, each linking to its summary. `docs` gives the PDFs'
 * names; a session whose PDF was removed still shows, as its log stays.
 */
export function PastSessions({ docs }: { docs: DocSummary[] | null }) {
  const [sessions, setSessions] = useState<ListedSession[] | null>(null) // null until loaded
  const [failed, setFailed] = useState(false)
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    let ignore = false // StrictMode runs effects twice in development
    listStudySessions().then(
      (found) => {
        if (!ignore) setSessions(found)
      },
      () => {
        if (!ignore) setFailed(true)
      },
    )
    return () => {
      ignore = true
    }
  }, [])

  // Nothing to say until there's a session; the library's own message covers a server that's down.
  if (failed || sessions === null || sessions.length === 0) return null
  const names = new Map((docs ?? []).map((doc) => [doc.id, doc.name]))
  const shown = showAll ? sessions : sessions.slice(0, SHOWN_AT_FIRST)
  return (
    <section className="past-sessions" aria-labelledby="past-sessions-title">
      <h2 id="past-sessions-title">Past sessions</h2>
      <p className="intro">See how a session went: your focus over time, what your buddy did and your quiz scores.</p>
      <ul>
        {shown.map((session) => {
          const name = (session.docId !== null && names.get(session.docId)) || 'A document you have since removed'
          return (
            <li key={session.id}>
              <a href={summaryPath(session.id)} onClick={(event) => followLink(event, summaryPath(session.id))}>
                {name}
              </a>
              <span className="summary-note">
                {sessionWhen(session.startedAt, session.endedAt)} · {sessionLength(session.startedAt, session.endedAt)}
              </span>
            </li>
          )
        })}
      </ul>
      {!showAll && sessions.length > SHOWN_AT_FIRST && (
        <button type="button" onClick={() => setShowAll(true)}>
          Show all {sessions.length} sessions
        </button>
      )}
    </section>
  )
}
