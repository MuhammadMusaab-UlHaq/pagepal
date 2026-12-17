import { useEffect, useRef, useState } from 'react'
import { ApiError, getDoc, getStudySession, UNREACHABLE_MESSAGE, type SessionLog } from '../api.ts'
import { followLink, LIBRARY_PATH, readerParagraphPath, readerPath } from '../router.ts'
import { summarizeSession, type SessionSummary, type TimelineKind } from '../summary/summarizeSession.ts'
import { useDropGuard } from '../useDropGuard.ts'
import {
  clockTime,
  excerpt,
  OFFER_NAMES,
  percentOf,
  quizText,
  REREAD_NOTE,
  responseText,
  roughDuration,
  sessionNarrative,
  sessionWhen,
  stretchDuration,
  TIMELINE_NAMES,
} from '../summary/summaryText.ts'
import { summaryCsv, summaryJson } from '../summary/summaryExport.ts'
import type { EpochMs, StudyDoc } from '../types.ts'

type Load =
  | { status: 'loading' }
  | { status: 'failed'; text: string }
  | { status: 'ready'; log: SessionLog; doc: StudyDoc | null; summary: SessionSummary }

const TIMELINE_ORDER: TimelineKind[] = ['focused', 'offTrack', 'away', 'paused']

/**
 * One study session, from its log: how it went, a focus timeline, what the buddy did and the parts reread most.
 * Reads the log and the PDF (for its name and paragraphs) from this laptop's server; nothing is sent elsewhere.
 */
export function SummaryScreen({ sessionId }: { sessionId: string }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const dropMessage = useDropGuard()
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    document.title = 'Session summary – PagePal'
  }, [])

  useEffect(() => {
    const gone = new AbortController()
    void (async () => {
      try {
        const log = await getStudySession(sessionId, gone.signal)
        // The PDF gives the name and the paragraphs; the summary still shows without it, once it was removed.
        const doc = log.docId === null ? null : await getDoc(log.docId).then(({ doc }) => doc, () => null)
        if (gone.signal.aborted) return
        const summary = summarizeSession(log.events, Date.now())
        if (!summary) setLoad({ status: 'failed', text: 'This session has nothing in its log yet.' })
        else setLoad({ status: 'ready', log, doc, summary })
      } catch (error) {
        if (gone.signal.aborted) return
        const notFound = error instanceof ApiError && error.code === 'notFound'
        setLoad({ status: 'failed', text: notFound ? "This session isn't in your account." : UNREACHABLE_MESSAGE })
      }
    })()
    return () => gone.abort()
  }, [sessionId])

  // Focus starts on the heading once there is one, as on the other screens.
  useEffect(() => {
    if (load.status !== 'loading') headingRef.current?.focus()
  }, [load.status])

  const doc = load.status === 'ready' ? load.doc : null
  return (
    <main className="summary-screen">
      <h1 ref={headingRef} tabIndex={-1}>
        Your session
      </h1>
      {load.status === 'loading' && <p className="loading-status" role="status">Loading the summary…</p>}
      {load.status === 'failed' && <p className="notice">{load.text}</p>}
      {load.status === 'ready' && <Summary log={load.log} doc={load.doc} summary={load.summary} />}
      <p className="summary-links">
        {doc && (
          <a href={readerPath(doc.id)} onClick={(event) => followLink(event, readerPath(doc.id))}>
            Back to {doc.name}
          </a>
        )}
        <a href={LIBRARY_PATH} onClick={(event) => followLink(event, LIBRARY_PATH)}>
          Your library
        </a>
      </p>
      {dropMessage && (
        <p className="drop-guard-message" role="status" aria-live="polite">
          {dropMessage}
        </p>
      )}
    </main>
  )
}

function Summary({ log, doc, summary }: { log: SessionLog; doc: StudyDoc | null; summary: SessionSummary }) {
  const used = summary.used
  return (
    <>
      <p className="intro">
        {doc ? doc.name : 'A document you have since removed'} · {sessionWhen(log.startedAt, summary.endedAt)}
        {summary.endedAt === null && ' (still open, so this is how it went so far)'}
      </p>
      <p className="summary-narrative">{sessionNarrative(summary)}</p>
      <div className="summary-export-actions" role="group" aria-label="Export this summary">
        <button
          type="button"
          onClick={() =>
            downloadSummary(
              `pagepal-session-${new Date(log.startedAt).toISOString().slice(0, 10)}.json`,
              'application/json',
              summaryJson({ sessionId: log.id, docName: doc?.name ?? null, startedAt: log.startedAt, endedAt: log.endedAt, summary }),
            )
          }
        >
          Download JSON
        </button>
        <button
          type="button"
          onClick={() =>
            downloadSummary(
              `pagepal-session-${new Date(log.startedAt).toISOString().slice(0, 10)}.csv`,
              'text/csv;charset=utf-8',
              summaryCsv({ sessionId: log.id, docName: doc?.name ?? null, startedAt: log.startedAt, endedAt: log.endedAt, summary }),
            )
          }
        >
          Download CSV
        </button>
      </div>

      <dl className="summary-stats">
        <div>
          <dt>Studying</dt>
          <dd>{roughDuration(summary.activeMs)}</dd>
          {summary.pausedMs > 0 && <dd className="summary-note">plus {roughDuration(summary.pausedMs)} paused</dd>}
        </div>
        <div>
          <dt>Focused</dt>
          <dd>{roughDuration(summary.focusedMs)}</dd>
          <dd className="summary-note">{percentOf(summary.focusedMs, summary.activeMs)} of your studying</dd>
        </div>
        <div>
          <dt>Drifts</dt>
          <dd>{summary.drifts}</dd>
        </div>
        <div>
          <dt>Recaps used</dt>
          <dd>{used.recap}</dd>
          {used.explain > 0 && <dd className="summary-note">and {used.explain} simpler explanation{used.explain === 1 ? '' : 's'}</dd>}
        </div>
        <div>
          <dt>Quiz score</dt>
          <dd>{summary.quiz ? `${summary.quiz.correct} of ${summary.quiz.total}` : 'No quiz'}</dd>
        </div>
        <div>
          <dt>Questions asked</dt>
          <dd>{summary.chats}</dd>
        </div>
      </dl>

      <h2>Your focus over time</h2>
      <Timeline summary={summary} />

      <h2>What your buddy did</h2>
      {summary.buddyLog.length === 0 ? (
        <p>Your buddy stayed quiet this session, and you didn't ask it anything.</p>
      ) : (
        <ol className="buddy-log">
          {summary.buddyLog.map((entry) => (
            <li key={`${entry.type}-${entry.at}`}>
              <time dateTime={new Date(entry.at).toISOString()}>{clockTime(entry.at)}</time>
              {entry.type === 'chat' ? (
                <p>You asked your buddy a question.</p>
              ) : (
                <div>
                  <p className="buddy-log-what">Offered {OFFER_NAMES[entry.kind]}</p>
                  <p className="summary-note">{entry.whyNow.detected}.</p>
                  <p>
                    {responseText(entry.response)}
                    {entry.quiz && ` ${quizText(entry.quiz.correct, entry.quiz.total)}`}
                  </p>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      <h2>Parts you reread most</h2>
      <Rereads summary={summary} doc={doc} />
    </>
  )
}

/**
 * The session as one bar, in time order, coloured by state, with a legend of names and totals and the same
 * timeline as a table: identity never rests on colour alone. Paused is grey and striped, as it isn't a state.
 */
function Timeline({ summary }: { summary: SessionSummary }) {
  const [selectedKind, setSelectedKind] = useState<TimelineKind | null>(null)
  const totals: Record<TimelineKind, number> = {
    focused: summary.focusedMs,
    offTrack: summary.offTrackMs,
    away: summary.awayMs,
    paused: summary.pausedMs,
  }
  const shown = TIMELINE_ORDER.filter((kind) => totals[kind] > 0)
  const filteredTimeline =
    selectedKind === null ? summary.timeline : summary.timeline.filter((segment) => segment.kind === selectedKind)
  const end: EpochMs = summary.timeline.at(-1)?.to ?? summary.startedAt
  const described = shown.map((kind) => `${TIMELINE_NAMES[kind]} ${roughDuration(totals[kind])}`).join(', ')
  if (summary.timeline.length === 0) return <p>The session was too short to show.</p>
  return (
    <figure className="timeline">
      <ul className="timeline-legend">
        <li>
          <button
            type="button"
            className="timeline-filter"
            aria-pressed={selectedKind === null}
            onClick={() => setSelectedKind(null)}
          >
            All states
          </button>
        </li>
        {shown.map((kind) => (
          <li key={kind}>
            <button
              type="button"
              className="timeline-filter"
              aria-pressed={selectedKind === kind}
              onClick={() => setSelectedKind((current) => (current === kind ? null : kind))}
            >
              <span className={`timeline-swatch ${kind}`} aria-hidden="true" />
              {TIMELINE_NAMES[kind]} <span className="summary-note">{roughDuration(totals[kind])}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="summary-note timeline-filter-hint" aria-live="polite">
        {selectedKind === null ? 'Showing all timeline details.' : `Showing ${TIMELINE_NAMES[selectedKind]} timeline details.`}
      </p>
      <div
        className="timeline-bar"
        role="img"
        aria-label={`Focus timeline from ${clockTime(summary.startedAt)} to ${clockTime(end)}: ${described}.`}
      >
        {summary.timeline.map((segment) => (
          <span
            key={segment.from}
            className={`timeline-part ${segment.kind}${selectedKind !== null && selectedKind !== segment.kind ? ' dimmed' : ''}`}
            style={{ flexGrow: segment.to - segment.from }}
            title={`${TIMELINE_NAMES[segment.kind]}, ${clockTime(segment.from)} to ${clockTime(segment.to)} (${stretchDuration(segment.to - segment.from)})`}
          />
        ))}
      </div>
      <div className="timeline-axis" aria-hidden="true">
        <span>{clockTime(summary.startedAt)}</span>
        <span>{clockTime(end)}</span>
      </div>
      <details className="timeline-words">
        <summary>The timeline in words</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">From</th>
              <th scope="col">To</th>
              <th scope="col">You were</th>
              <th scope="col">For</th>
            </tr>
          </thead>
          <tbody>
            {filteredTimeline.map((segment) => (
              <tr key={segment.from}>
                <td>{clockTime(segment.from)}</td>
                <td>{clockTime(segment.to)}</td>
                <td>{TIMELINE_NAMES[segment.kind]}</td>
                <td>{stretchDuration(segment.to - segment.from)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}

function Rereads({ summary, doc }: { summary: SessionSummary; doc: StudyDoc | null }) {
  if (summary.rereadMost.length === 0) {
    return <p>Your buddy didn't offer to explain any part this session. {REREAD_NOTE}</p>
  }
  if (!doc) return <p>The PDF has been removed, so its paragraphs can't be shown.</p>
  const paragraphs = new Map(
    doc.sections.flatMap((section) => section.paragraphs.map((paragraph) => [paragraph.id, { section, paragraph }] as const)),
  )
  return (
    <>
      <p className="summary-note">{REREAD_NOTE}</p>
      <ol className="reread-list">
        {summary.rereadMost.map(({ paragraphId, times }) => {
          const found = paragraphs.get(paragraphId)
          return (
            <li key={paragraphId}>
              {found ? (
                <>
                  {found.section.title && <p className="summary-note">{found.section.title}, page {found.paragraph.page}</p>}
                  {!found.section.title && <p className="summary-note">Page {found.paragraph.page}</p>}
                  <p>{excerpt(found.paragraph.text)}</p>
                  <a
                    className="reread-link"
                    href={readerParagraphPath(doc.id, found.paragraph.id)}
                    onClick={(event) => followLink(event, readerParagraphPath(doc.id, found.paragraph.id))}
                  >
                    Read this passage
                  </a>
                </>
              ) : (
                <p>A paragraph that's no longer in this PDF.</p>
              )}
              <p className="summary-note">
                Noticed {times === 1 ? 'once' : `${times} times`}
              </p>
            </li>
          )
        })}
      </ol>
    </>
  )
}

function downloadSummary(filename: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
