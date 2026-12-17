import { describe, expect, it } from 'vitest'
import {
  excerpt,
  percentOf,
  quizText,
  responseText,
  roughDuration,
  sessionLength,
  sessionNarrative,
  stretchDuration,
} from './summaryText.ts'
import type { SessionSummary } from './summarizeSession.ts'

const MIN = 60_000
const NARRATIVE_SUMMARY: SessionSummary = {
  startedAt: 0,
  endedAt: null,
  activeMs: 120_000,
  focusedMs: 90_000,
  offTrackMs: 30_000,
  awayMs: 0,
  pausedMs: 0,
  drifts: 1,
  offers: 2,
  used: { recap: 1, explain: 0, quiz: 1 },
  quiz: { correct: 1, total: 2 },
  chats: 0,
  timeline: [],
  buddyLog: [],
  rereadMost: [],
}

describe('summary words', () => {
  it('says a length of time to the minute', () => {
    expect(roughDuration(20_000)).toBe('under a minute')
    expect(roughDuration(12 * MIN + 10_000)).toBe('12 min')
    expect(roughDuration(60 * MIN)).toBe('1 h')
    expect(roughDuration(65 * MIN)).toBe('1 h 5 min')
  })

  it('says the seconds of a stretch under a minute', () => {
    expect(stretchDuration(40_000)).toBe('40 s')
    expect(stretchDuration(59_600)).toBe('1 min')
    expect(stretchDuration(7 * MIN)).toBe('7 min')
  })

  it('gives a share as a whole percent, and 0% of nothing', () => {
    expect(percentOf(32, 50)).toBe('64%')
    expect(percentOf(1, 3)).toBe('33%')
    expect(percentOf(5, 0)).toBe('0%')
  })

  it('says what became of an offer', () => {
    expect(responseText('accepted')).toBe('You said Yes.')
    expect(responseText('notNow')).toBe('You said Not now.')
    expect(responseText('expired')).toBe('It went away before you answered.')
    expect(responseText(null)).toBe('It was still open when the session ended.')
    expect(quizText(1, 2)).toBe('Quiz: 1 of 2 right.')
  })

  it("gives a past session's length, or says it's still open", () => {
    expect(sessionLength(0, 40 * MIN)).toBe('40 min long')
    expect(sessionLength(0, 10_000)).toBe('under a minute long')
    expect(sessionLength(0, null)).toBe('still open')
  })

  it('cuts a long paragraph to its first words', () => {
    expect(excerpt('Short  one.')).toBe('Short one.')
    expect(excerpt('one two three four', 3)).toBe('one two three…')
  })

  it('narrates session metrics without judging', () => {
    expect(sessionNarrative(NARRATIVE_SUMMARY)).toBe(
      'You studied for 2 min and were focused for 75% of that time. 1 drift was recorded. You used 1 recap and 0 simpler explanations. You got 1 of 2 quiz questions right.',
    )
    expect(sessionNarrative({ ...NARRATIVE_SUMMARY, drifts: 0, quiz: null })).toContain('No drifts were recorded.')
    expect(sessionNarrative({ ...NARRATIVE_SUMMARY, drifts: 2 })).toContain('2 drifts were recorded.')
    expect(sessionNarrative({ ...NARRATIVE_SUMMARY, drifts: 0, quiz: null })).toContain('No quiz was completed.')
  })
})
