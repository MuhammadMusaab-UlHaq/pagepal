// The buddy's words around an offer, and around its answer after Yes.
import { ApiError, UNREACHABLE_MESSAGE } from '../api.ts'
import { formatDuration } from '../attention/contextLayer.ts'
import type { SessionOffer } from '../attention/session.ts'
import { NOT_NOW_QUIET_S } from '../attention/thresholds.ts'
import type { EpochMs, InterventionKind, QuizQuestion, Section } from '../types.ts'
import type { VoiceStatus, VoiceTrouble } from '../voice/useVoiceInput.ts'

/** What the buddy has done after Yes, said before its answer; null when it did nothing. */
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

// With its article, as "an explanation" and "an answer" need one of their own.
const A_NOUN: Record<BuddyAnswerKind, string> = {
  recap: 'a recap',
  explain: 'an explanation',
  quiz: 'a quiz',
  chat: 'an answer',
}

/** The buddy's answer after Yes, as the card shows it. */
export type BuddyAnswer =
  | { status: 'writing' }
  | { status: 'done'; text: string }
  | { status: 'quiz'; questions: QuizQuestion[] }
  | { status: 'failed'; trouble: BuddyTrouble }

/** A, B, C: how the quiz names its options, on screen and when saying which one was right. */
export function optionLetter(index: number): string {
  return String.fromCharCode(65 + index)
}

/** Said right after the student picks an option. */
export function quizFeedback(question: QuizQuestion, picked: number): string {
  if (picked === question.answer) return 'Right!'
  return `Not quite. The answer is ${optionLetter(question.answer)}: ${question.options[question.answer]}`
}

/** Said when the quiz is done. Kind either way: the quiz is a check, not a test. */
export function quizScoreText(correct: number, total: number): string {
  if (correct === total) {
    if (total === 1) return 'You got it right. Nice work!'
    return total === 2 ? 'You got both right. Nice work!' : `You got all ${total} right. Nice work!`
  }
  const score = `You got ${correct} of ${total} right.`
  return correct === 0 ? `${score} It might help to look over this section again.` : `${score} Good effort!`
}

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
      return { text: `Your buddy can't write ${A_NOUN[kind]} on this laptop, because its answers are switched off. You can keep reading as usual.`, canRetry: false }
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

/** Under the chat box, before anything is asked: what it's for and what leaves the laptop. */
export const CHAT_HINT =
  "Ask about what's on your screen. Your question and the text of the pages it's on go to Groq, an online AI service, to write the answer. Press Enter to ask, or Shift+Enter for a new line."

/** Added to CHAT_HINT when Speak shows. */
export const CHAT_SPEAK_HINT =
  'Or press Speak: what you say is turned into text in this browser, and the recording never leaves it.'

/** While Speak is in use, read out as it changes. */
export function voiceStatusText(status: VoiceStatus): string {
  switch (status) {
    case 'listening':
      return "Listening… Press Done speaking when you've finished, or just stop talking."
    case 'writing':
      return 'Writing down what you said…'
    case 'idle':
      return ''
  }
}

/** Why Speak gave nothing, and that typing always works. */
export function voiceTroubleText(trouble: VoiceTrouble): string {
  switch (trouble) {
    case 'blocked':
      return 'The browser blocked the microphone. To allow it, use the microphone or site settings icon in the address bar, then press Speak again. You can always type instead.'
    case 'noMic':
      return "PagePal couldn't find a microphone. You can type instead."
    case 'silent':
      return "PagePal didn't hear anything. Press Speak and try again, or type instead."
    case 'failed':
      return "PagePal couldn't write down what you said. Press Speak and try again, or type instead."
  }
}

/** What to say to answer by voice, shown while listening. */
export const OFFER_VOICE_PROMPT = 'Listening… Say "yes" or "not now".'
export const QUIZ_VOICE_PROMPT = 'Listening… Say A, B or C.'

/** A spoken reply that wasn't yes or not now, or not one of the options: say what was heard, and how to answer. */
export function notUnderstoodText(heard: string, kind: 'offer' | 'quiz'): string {
  const how = kind === 'offer' ? 'Say "yes" or "not now", or use the buttons.' : 'Say A, B or C, or press an answer.'
  return `PagePal heard "${heard}". ${how}`
}

/** Once what was heard is in the box. */
export const VOICE_HEARD = 'Check what PagePal heard, then press Ask.'

/** Above the answer: which pages the buddy read for it, in order. "page 3", "pages 3–4", "pages 2 and 5". */
export function chatAbout(pages: readonly number[]): string {
  return `About ${pageList(pages)}`
}

/** No text where the student is (a page of figures, or a scan), so nothing was sent. */
export function chatNoText(pages: readonly number[]): BuddyTrouble {
  const where = pages.length === 0 ? 'where you are' : `on ${pageList(pages)}`
  return { text: `There's no text ${where} for your buddy to read. Go to a page with text and ask again.`, canRetry: false }
}

function pageList(pages: readonly number[]): string {
  if (pages.length === 1) return `page ${pages[0]}`
  const first = pages[0]
  const last = pages[pages.length - 1]
  if (last - first === pages.length - 1) return `pages ${first}–${last}`
  return `pages ${pages.slice(0, -1).join(', ')} and ${last}`
}

/** When an offer was made, in the browser's short time format ("14:32"). */
export function offerTime(at: EpochMs): string {
  return new Date(at).toLocaleTimeString([], { timeStyle: 'short' })
}
