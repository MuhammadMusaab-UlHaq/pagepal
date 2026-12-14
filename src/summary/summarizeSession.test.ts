import { describe, expect, it } from 'vitest'
import type { Intervention, InterventionKind, SessionEvent } from '../types.ts'
import { REREAD_LIST_MAX, summarizeSession } from './summarizeSession.ts'

const T0 = 1_700_000_000_000
const S = 1000
const MIN = 60 * S

const WHY = { detected: 'You did a thing', threshold: 'After a while', action: 'Something helpful' }

function offer(id: string, kind: InterventionKind, at: number, paragraphIds = ['p1']): SessionEvent {
  const intervention: Intervention = { id, kind, at, paragraphIds, whyNow: WHY }
  return { type: 'interventionOffered', at, intervention }
}

describe('summarizeSession', () => {
  it('is null for an empty log', () => {
    expect(summarizeSession([], T0)).toBeNull()
  })

  it('splits the time into focused, off track, away and paused, with a timeline that has no gaps', () => {
    const summary = summarizeSession(
      [
        { type: 'sessionStarted', at: T0, docId: 'd1' },
        { type: 'stateChanged', at: T0 + 5 * MIN, state: 'stuck', reason: 'Scrolled back' },
        { type: 'stateChanged', at: T0 + 6 * MIN, state: 'drifted', reason: 'Another tab' },
        { type: 'stateChanged', at: T0 + 7 * MIN, state: 'away', reason: 'Another tab for long' },
        { type: 'stateChanged', at: T0 + 9 * MIN, state: 'focused', reason: 'Back' },
        { type: 'paused', at: T0 + 10 * MIN },
        { type: 'resumed', at: T0 + 15 * MIN },
        { type: 'sessionEnded', at: T0 + 20 * MIN },
      ],
      T0 + 99 * MIN,
    )
    expect(summary).toMatchObject({
      startedAt: T0,
      endedAt: T0 + 20 * MIN,
      activeMs: 15 * MIN,
      focusedMs: 11 * MIN,
      offTrackMs: 2 * MIN, // stuck and drifted together
      awayMs: 2 * MIN,
      pausedMs: 5 * MIN,
    })
    expect(summary?.timeline).toEqual([
      { kind: 'focused', from: T0, to: T0 + 5 * MIN },
      { kind: 'offTrack', from: T0 + 5 * MIN, to: T0 + 7 * MIN },
      { kind: 'away', from: T0 + 7 * MIN, to: T0 + 9 * MIN },
      { kind: 'focused', from: T0 + 9 * MIN, to: T0 + 10 * MIN },
      { kind: 'paused', from: T0 + 10 * MIN, to: T0 + 15 * MIN },
      { kind: 'focused', from: T0 + 15 * MIN, to: T0 + 20 * MIN },
    ])
  })

  it('counts a drift each time focus is lost, and drifted then away as one', () => {
    const summary = summarizeSession(
      [
        { type: 'sessionStarted', at: T0, docId: 'd1' },
        { type: 'stateChanged', at: T0 + MIN, state: 'drifted', reason: 'Idle' },
        { type: 'stateChanged', at: T0 + 2 * MIN, state: 'away', reason: 'Away' },
        { type: 'stateChanged', at: T0 + 3 * MIN, state: 'focused', reason: 'Back' },
        { type: 'stateChanged', at: T0 + 4 * MIN, state: 'stuck', reason: 'Rereading' },
        { type: 'stateChanged', at: T0 + 5 * MIN, state: 'away', reason: 'Left' },
        { type: 'sessionEnded', at: T0 + 6 * MIN },
      ],
      T0,
    )
    expect(summary?.drifts).toBe(2)
  })

  it('logs what the buddy offered, how each was answered and the quiz scores', () => {
    const summary = summarizeSession(
      [
        { type: 'sessionStarted', at: T0, docId: 'd1' },
        offer('o1', 'recap', T0 + MIN),
        { type: 'interventionAnswered', at: T0 + MIN + 5 * S, interventionId: 'o1', response: 'accepted' },
        offer('o2', 'quiz', T0 + 5 * MIN),
        { type: 'interventionAnswered', at: T0 + 5 * MIN + 2 * S, interventionId: 'o2', response: 'accepted' },
        { type: 'quizAnswered', at: T0 + 6 * MIN, interventionId: 'o2', correct: 1, total: 2 },
        { type: 'chatAsked', at: T0 + 7 * MIN },
        offer('o3', 'explain', T0 + 9 * MIN),
        { type: 'interventionAnswered', at: T0 + 9 * MIN + S, interventionId: 'o3', response: 'notNow' },
        offer('o4', 'quiz', T0 + 13 * MIN),
        { type: 'interventionAnswered', at: T0 + 13 * MIN + S, interventionId: 'o4', response: 'accepted' },
        { type: 'quizAnswered', at: T0 + 14 * MIN, interventionId: 'o4', correct: 2, total: 2 },
        offer('o5', 'recap', T0 + 17 * MIN),
        { type: 'sessionEnded', at: T0 + 18 * MIN },
      ],
      T0,
    )
    expect(summary).toMatchObject({
      offers: 5,
      used: { recap: 1, explain: 0, quiz: 2 },
      quiz: { correct: 3, total: 4 },
      chats: 1,
    })
    expect(summary?.buddyLog.map((entry) => (entry.type === 'chat' ? 'chat' : `${entry.kind}:${entry.response}`))).toEqual([
      'recap:accepted',
      'quiz:accepted',
      'chat',
      'explain:notNow',
      'quiz:accepted',
      'recap:null', // still open when the session ended
    ])
    expect(summary?.buddyLog[1]).toMatchObject({ quiz: { correct: 1, total: 2 }, whyNow: WHY })
  })

  it('has no quiz score when no quiz was finished', () => {
    const summary = summarizeSession(
      [
        { type: 'sessionStarted', at: T0, docId: 'd1' },
        offer('o1', 'quiz', T0 + MIN),
        { type: 'interventionAnswered', at: T0 + MIN, interventionId: 'o1', response: 'accepted' },
      ],
      T0 + 2 * MIN,
    )
    expect(summary?.quiz).toBeNull()
  })

  it('ranks the paragraphs explanation offers named, most often first', () => {
    const summary = summarizeSession(
      [
        { type: 'sessionStarted', at: T0, docId: 'd1' },
        offer('o1', 'explain', T0 + MIN, ['p4']),
        offer('o2', 'explain', T0 + 5 * MIN, ['p9', 'p10']),
        offer('o3', 'recap', T0 + 9 * MIN, ['p1', 'p2', 'p9']), // a recap's paragraphs aren't rereads
        offer('o4', 'explain', T0 + 13 * MIN, ['p10']),
      ],
      T0 + 20 * MIN,
    )
    expect(summary?.rereadMost).toEqual([
      { paragraphId: 'p10', times: 2 },
      { paragraphId: 'p4', times: 1 },
      { paragraphId: 'p9', times: 1 },
    ])
  })

  it(`lists at most ${REREAD_LIST_MAX} reread paragraphs`, () => {
    const ids = Array.from({ length: REREAD_LIST_MAX + 3 }, (_, i) => `p${i + 1}`)
    const summary = summarizeSession([{ type: 'sessionStarted', at: T0, docId: 'd1' }, offer('o1', 'explain', T0, ids)], T0)
    expect(summary?.rereadMost).toHaveLength(REREAD_LIST_MAX)
  })

  it('runs an open session up to now, and ignores anything after the end', () => {
    const open = summarizeSession([{ type: 'sessionStarted', at: T0, docId: 'd1' }], T0 + 3 * MIN)
    expect(open).toMatchObject({ endedAt: null, activeMs: 3 * MIN, focusedMs: 3 * MIN })

    const ended = summarizeSession(
      [
        { type: 'sessionStarted', at: T0, docId: 'd1' },
        { type: 'sessionEnded', at: T0 + MIN },
        { type: 'chatAsked', at: T0 + 2 * MIN },
      ],
      T0 + 5 * MIN,
    )
    expect(ended).toMatchObject({ endedAt: T0 + MIN, activeMs: MIN, chats: 0 })
  })
})
