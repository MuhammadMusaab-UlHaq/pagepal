// A study session's summary, worked out from its event log alone: how long the student was focused, how often
// they drifted, what the buddy offered and what came of it, and a timeline. Pure: the caller passes the time,
// so tests run on a fake clock. The log holds no paragraph text, so neither does this; paragraphs are by ID.
import type { AttentionState, EpochMs, InterventionKind, InterventionResponse, SessionEvent, WhyNow } from '../types.ts'

/** The timeline's four colours: drifted and stuck are both "off track". */
export type TimelineKind = 'focused' | 'offTrack' | 'away' | 'paused'

export interface TimelineSegment {
  kind: TimelineKind
  from: EpochMs
  to: EpochMs
}

/** One thing the buddy did, in time order. */
export type BuddyLogEntry =
  | {
      type: 'offer'
      at: EpochMs
      kind: InterventionKind
      whyNow: WhyNow
      response: InterventionResponse | null // null: the session ended with it still open
      quiz: { correct: number; total: number } | null // a quiz finished after Yes
    }
  | { type: 'chat'; at: EpochMs }

export interface RereadParagraph {
  paragraphId: string
  times: number // how many explanation offers named it
}

export interface SessionSummary {
  startedAt: EpochMs
  endedAt: EpochMs | null // null while the session is still open
  activeMs: number // start to end, less the time on pause
  focusedMs: number
  offTrackMs: number
  awayMs: number
  pausedMs: number
  drifts: number // times the student went from focused (or stuck) to drifted or away
  offers: number
  used: Record<InterventionKind, number> // offers said Yes to
  quiz: { correct: number; total: number } | null // all finished quizzes added up; null when none was
  chats: number
  timeline: TimelineSegment[] // in order, no gaps, neighbours never the same kind
  buddyLog: BuddyLogEntry[]
  // Only rereads the buddy offered to explain: the log names no paragraphs for the others.
  rereadMost: RereadParagraph[]
}

export const REREAD_LIST_MAX = 5

const KIND_OF_STATE: Record<AttentionState, TimelineKind> = {
  focused: 'focused',
  stuck: 'offTrack',
  drifted: 'offTrack',
  away: 'away',
}

/** The summary of a session from its log, in order. `now` ends a session that is still open. Null with no events. */
export function summarizeSession(events: readonly SessionEvent[], now: EpochMs): SessionSummary | null {
  if (events.length === 0) return null
  const startedAt = events[0].at
  let endedAt: EpochMs | null = null
  let state: AttentionState = 'focused' // where the context layer starts
  let paused = false
  let segmentStart = startedAt
  const timeline: TimelineSegment[] = []
  let drifts = 0
  const used: Record<InterventionKind, number> = { recap: 0, explain: 0, quiz: 0 }
  let chats = 0
  const buddyLog: BuddyLogEntry[] = []
  const offerEntries = new Map<string, Extract<BuddyLogEntry, { type: 'offer' }>>()
  const rereads = new Map<string, number>()

  function closeSegment(at: EpochMs) {
    if (at <= segmentStart) return
    const kind: TimelineKind = paused ? 'paused' : KIND_OF_STATE[state]
    const last = timeline[timeline.length - 1]
    if (last && last.kind === kind && last.to === segmentStart) last.to = at
    else timeline.push({ kind, from: segmentStart, to: at })
    segmentStart = at
  }

  for (const event of events) {
    if (endedAt !== null) break
    closeSegment(event.at)
    switch (event.type) {
      case 'stateChanged': {
        const wasOnTask = state === 'focused' || state === 'stuck'
        if (wasOnTask && (event.state === 'drifted' || event.state === 'away')) drifts += 1
        state = event.state
        break
      }
      case 'paused':
        paused = true
        break
      case 'resumed':
        paused = false
        break
      case 'interventionOffered': {
        const { id, kind, whyNow, paragraphIds } = event.intervention
        const entry = { type: 'offer' as const, at: event.at, kind, whyNow, response: null, quiz: null }
        buddyLog.push(entry)
        offerEntries.set(id, entry)
        if (kind === 'explain') for (const paragraphId of paragraphIds) rereads.set(paragraphId, (rereads.get(paragraphId) ?? 0) + 1)
        break
      }
      case 'interventionAnswered': {
        const entry = offerEntries.get(event.interventionId)
        if (entry && entry.response === null) {
          entry.response = event.response
          if (event.response === 'accepted') used[entry.kind] += 1
        }
        break
      }
      case 'quizAnswered': {
        const entry = offerEntries.get(event.interventionId)
        if (entry) entry.quiz = { correct: event.correct, total: event.total }
        break
      }
      case 'chatAsked':
        chats += 1
        buddyLog.push({ type: 'chat', at: event.at })
        break
      case 'sessionEnded':
        endedAt = event.at
        break
      case 'sessionStarted':
        break
    }
  }
  if (endedAt === null) closeSegment(Math.max(now, segmentStart))

  const total = (kind: TimelineKind) =>
    timeline.filter((segment) => segment.kind === kind).reduce((sum, segment) => sum + segment.to - segment.from, 0)
  const pausedMs = total('paused')
  const quizzes = [...offerEntries.values()].flatMap((entry) => (entry.quiz ? [entry.quiz] : []))
  const end = endedAt ?? Math.max(now, startedAt)

  return {
    startedAt,
    endedAt,
    activeMs: end - startedAt - pausedMs,
    focusedMs: total('focused'),
    offTrackMs: total('offTrack'),
    awayMs: total('away'),
    pausedMs,
    drifts,
    offers: offerEntries.size,
    used,
    quiz:
      quizzes.length === 0
        ? null
        : quizzes.reduce((sum, quiz) => ({ correct: sum.correct + quiz.correct, total: sum.total + quiz.total })),
    chats,
    timeline,
    buddyLog,
    // Most often first; among equals, the one named first (Map keeps the order they were first named in).
    rereadMost: [...rereads.entries()]
      .map(([paragraphId, times]) => ({ paragraphId, times }))
      .sort((a, b) => b.times - a.times)
      .slice(0, REREAD_LIST_MAX),
  }
}
