// The session summary's words. Plain, never judging: drifting is counted, not scolded. Pure, so tested.
import type { InterventionKind, InterventionResponse } from '../types.ts'
import type { SessionSummary, TimelineKind } from './summarizeSession.ts'

export const TIMELINE_NAMES: Record<TimelineKind, string> = {
  focused: 'Focused',
  offTrack: 'Drifted or stuck',
  away: 'Away',
  paused: 'Paused',
}

export const OFFER_NAMES: Record<InterventionKind, string> = {
  recap: 'a recap',
  explain: 'a simpler explanation',
  quiz: 'a quiz',
}

export const REREAD_NOTE = 'Only passages your buddy offered to explain appear here.'

export function sessionNarrative(summary: SessionSummary): string {
  if (!summary.activeMs) return 'No study time was recorded.'
  const focus = percentOf(summary.focusedMs, summary.activeMs)
  const parts = [`You studied for ${roughDuration(summary.activeMs)}. Estimated focus was ${focus}.`]
  const { recap, explain } = summary.used
  const help = []
  if (recap) help.push(`${recap} recap${recap === 1 ? '' : 's'}`)
  if (explain) help.push(`${explain} explanation${explain === 1 ? '' : 's'}`)
  if (help.length) parts.push(`You used ${help.join(' and ')}.`)
  if (summary.quiz) parts.push(`You answered ${summary.quiz.correct} of ${summary.quiz.total} correctly.`)
  return parts.join(' ')
}

/** A length of time to the minute, as a person would say it: "under a minute", "12 min", "1 h 5 min". */
export function roughDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/** Like roughDuration, but a stretch under a minute says its seconds: "40 s". For the timeline table's rows. */
export function stretchDuration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  return seconds < 60 ? `${seconds} s` : roughDuration(ms)
}

/** `part` as a whole-number share of `whole`: "64%"; "0%" when there's no whole. */
export function percentOf(part: number, whole: number): string {
  return whole <= 0 ? '0%' : `${Math.round((part / whole) * 100)}%`
}

/** What became of an offer. */
export function responseText(response: InterventionResponse | null): string {
  switch (response) {
    case 'accepted':
      return 'You said Yes.'
    case 'notNow':
      return 'You said Not now.'
    case 'expired':
      return 'It went away before you answered.'
    case null:
      return 'It was still open when the session ended.'
  }
}

export function quizText(correct: number, total: number): string {
  return `Quiz: ${correct} of ${total} right.`
}

/** The first words of a paragraph, so the student can find it: at most `maxWords`, with "…" when cut. */
export function excerpt(text: string, maxWords = 30): string {
  const words = text.split(/\s+/).filter(Boolean)
  return words.length <= maxWords ? words.join(' ') : `${words.slice(0, maxWords).join(' ')}…`
}

/** A clock time in the browser's short format: "14:32". */
export function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { timeStyle: 'short' })
}

/** A past session's length in the library's list: "40 min long", or "still open" for one not ended. */
export function sessionLength(startedAt: number, endedAt: number | null): string {
  return endedAt === null ? 'still open' : `${roughDuration(endedAt - startedAt)} long`
}

/** When a session was: "Monday 14 December · 14:02 to 14:47", or "… · from 14:02" while it's still open. */
export function sessionWhen(startedAt: number, endedAt: number | null): string {
  const day = new Date(startedAt).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
  return endedAt === null ? `${day} · from ${clockTime(startedAt)}` : `${day} · ${clockTime(startedAt)} to ${clockTime(endedAt)}`
}
