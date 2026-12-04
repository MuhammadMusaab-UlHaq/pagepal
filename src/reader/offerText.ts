// The buddy's words around an offer. The stand-ins after Yes mark where the buddy's own text goes once its
// language model is added.
import { formatDuration } from '../attention/contextLayer.ts'
import type { SessionOffer } from '../attention/session.ts'
import { NOT_NOW_QUIET_S } from '../attention/thresholds.ts'
import type { EpochMs, InterventionKind, Section } from '../types.ts'

export const PLACEHOLDERS: Record<InterventionKind, string> = {
  recap: "your buddy's recap of these paragraphs will appear here.",
  explain: 'a simpler explanation of this paragraph will appear here.',
  quiz: 'a short quiz on this section will appear here.',
}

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

/** When an offer was made, in the browser's short time format ("14:32"). */
export function offerTime(at: EpochMs): string {
  return new Date(at).toLocaleTimeString([], { timeStyle: 'short' })
}
