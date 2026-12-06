// The buddy's words around an offer. The quiz's stand-in after Yes marks where the quiz goes once it's built.
import { ApiError, UNREACHABLE_MESSAGE } from '../api.ts'
import { formatDuration } from '../attention/contextLayer.ts'
import type { SessionOffer } from '../attention/session.ts'
import { NOT_NOW_QUIET_S } from '../attention/thresholds.ts'
import type { EpochMs, InterventionKind, Section } from '../types.ts'

export const QUIZ_PLACEHOLDER = 'a short quiz on this section will appear here.'

/** What the buddy has done after Yes, said before the placeholder; null when it did nothing. */
export const AFTER_YES: Record<InterventionKind, string | null> = {
  recap: "I've taken you back to where you were.",
  explain: "I've opened this paragraph at the top of Text view. To go back to the page, choose PDF in the bar.",
  quiz: null,
}

const KIND_PLURALS: Record<InterventionKind, string> = {
  recap: 'recaps',
  explain: 'explanations',
  quiz: 'quizzes',
}

/** Said where the offer was, after Not now. */
export function notNowText(kind: InterventionKind): string {
  return `Okay, not now. No more ${KIND_PLURALS[kind]} for ${formatDuration(NOT_NOW_QUIET_S * 1000)}.`
}

/** What the buddy asks, worded by what made the offer. */
export function offerAsk({ intervention, trigger }: SessionOffer, sections: Section[]): string {
  switch (trigger) {
    case 'cameBack':
      return 'Welcome back. Want a quick recap of where you were?'
    case 'idle':
      return 'Still with me? No rush. Want a quick recap of the last few paragraphs?'
    case 'rereading':
      return 'This part seems tricky. Want it explained more simply?'
    case 'sectionEnd': {
      const firstId = intervention.paragraphIds[0]
      const section = sections.find((candidate) => candidate.paragraphs.some((paragraph) => paragraph.id === firstId))
      const title = section?.title
      return `You've finished ${title ? `“${title}”` : 'this section'}. Want a quick quiz to check what stuck?`
    }
  }
}

export type BuddyAnswerKind = InterventionKind | 'chat'

const ANSWER_NOUNS: Record<BuddyAnswerKind, string> = {
  recap: 'recap',
  explain: 'explanation',
  quiz: 'quiz',
  chat: 'answer',
}

/** The buddy's answer after Yes, as the card shows it. */
export type BuddyAnswer =
  | { status: 'writing' }
  | { status: 'done'; text: string }
  | { status: 'failed'; trouble: BuddyTrouble }

/** Shown while Groq writes, which takes a second or two. */
export function writingText(kind: BuddyAnswerKind): string {
  return `Writing your ${ANSWER_NOUNS[kind]}…`
}

/** What to say when the buddy couldn't answer, and whether Try again makes sense. */
export interface BuddyTrouble {
  text: string
  canRetry: boolean
}

/** Plain words for a failed buddy call, from the server's error code. Never blames the student. */
export function buddyTrouble(error: unknown, kind: BuddyAnswerKind): BuddyTrouble {
  const noun = ANSWER_NOUNS[kind]
  const code = error instanceof ApiError ? error.code : 'unknown'
  switch (code) {
    case 'buddyOff':
      return { text: `Your buddy can't write a ${noun} on this laptop, because its answers are switched off. You can keep reading as usual.`, canRetry: false }
    case 'buddyBusy':
      return { text: 'Your buddy has had a lot of requests in the last minute. Try again in a minute.', canRetry: true }
    case 'buddyTimeout':
      return { text: `Your ${noun} took too long to write. Try again?`, canRetry: true }
    case 'unreachable':
      return { text: UNREACHABLE_MESSAGE, canRetry: true }
    case 'notFound':
      return { text: `Your buddy couldn't find this part of the PDF, so there's no ${noun} this time.`, canRetry: false }
    default:
      return { text: `Something went wrong while writing your ${noun}. Try again?`, canRetry: true }
  }
}

/** When an offer was made, in the browser's short time format ("14:32"). */
export function offerTime(at: EpochMs): string {
  return new Date(at).toLocaleTimeString([], { timeStyle: 'short' })
}
