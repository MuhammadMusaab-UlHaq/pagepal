import { useEffect, useEffectEvent, useRef } from 'react'
import { flushSync } from 'react-dom'
import { formatDuration } from '../attention/contextLayer.ts'
import type { SessionOffer, SessionStatus } from '../attention/session.ts'
import { SESSION_PAUSE_LIMIT_S } from '../attention/thresholds.ts'
import type { EpochMs, InterventionKind, Section } from '../types.ts'
import { AcceptedOfferCard, OfferCard } from './OfferCard.tsx'
import { notNowText, offerAsk } from './offerText.ts'

// A screen reader notices new words in a live region only after it has seen the region empty.
const ANNOUNCE_DELAY_MS = 100

const PAUSE_LIMIT = SESSION_PAUSE_LIMIT_S === 3600 ? 'an hour' : formatDuration(SESSION_PAUSE_LIMIT_S * 1000)

interface BuddyPanelProps {
  hasText: boolean
  sections: Section[]
  status: SessionStatus // of this PDF's session; 'none' when the open session is on another PDF
  activeMinutes: number
  otherPausedMinutes: number | null // a session paused on another PDF, if there is one
  endedAfterPauseLimit: number | null // minutes of the last session, if it ended after its pause passed the limit
  offer: SessionOffer | null
  accepted: { kind: InterventionKind; at: EpochMs } | null // after Yes, until the next offer or Close
  notNow: InterventionKind | null // after Not now, until the next offer or a change of session
  saveFailing: boolean
  logFailing: boolean
  startFailing: boolean
  onYes: (offer: SessionOffer) => void
  onNotNow: (offer: SessionOffer) => void
  onCloseAccepted: () => void
}

/** The right column: the buddy on top, then Messages. Text only for now, and nothing in it moves. */
export function BuddyPanel({
  hasText,
  sections,
  status,
  activeMinutes,
  otherPausedMinutes,
  endedAfterPauseLimit,
  offer,
  accepted,
  notNow,
  saveFailing,
  logFailing,
  startFailing,
  onYes,
  onNotNow,
  onCloseAccepted,
}: BuddyPanelProps) {
  const messagesRef = useRef<HTMLElement>(null)
  const messagesHeadingRef = useRef<HTMLHeadingElement>(null)
  const acceptedRef = useRef<HTMLElement>(null)
  const offerNewsRef = useRef<HTMLParagraphElement>(null)
  const sessionNewsRef = useRef<HTMLParagraphElement>(null)
  const lastStatus = useRef(status)

  // Only the ask is read out when an offer comes; the rest is in the card. Focus never moves to it.
  const offerId = offer?.intervention.id ?? null
  const ask = offer ? offerAsk(offer, sections) : null
  useEffect(() => announce(offerNewsRef.current, ask === null ? '' : `Your buddy, in Messages: ${ask}`), [offerId, ask])

  /** What to read out when the session's status changes from `before`; '' for nothing. */
  const sessionNews = useEffectEvent((before: SessionStatus): string => {
    if (status === 'running') return before === 'paused' ? 'Session resumed.' : 'Session started.'
    if (status === 'paused' && before === 'running') return 'Session paused.'
    if (status === 'ended' && (before === 'running' || before === 'paused')) {
      return `Session ended after ${activeMinutes === 0 ? 'less than a minute' : `${activeMinutes} min`}.`
    }
    return ''
  })

  useEffect(() => {
    const before = lastStatus.current
    lastStatus.current = status
    if (status === before) return
    const news = sessionNews(before)
    if (news) return announce(sessionNewsRef.current, news)
  }, [status])

  /**
   * The button pressed goes away with the card, so focus moves on, but only if it was in Messages. A new offer
   * never moves focus.
   */
  function answerThen(action: () => void, nextFocus: () => HTMLElement | null) {
    const hadFocus = messagesRef.current?.contains(document.activeElement)
    flushSync(action)
    if (hadFocus) nextFocus()?.focus()
  }

  function messagesBody() {
    if (offer) {
      return (
        <OfferCard
          offer={offer}
          sections={sections}
          onYes={() => answerThen(() => onYes(offer), () => acceptedRef.current)}
          onNotNow={() => answerThen(() => onNotNow(offer), () => messagesHeadingRef.current)}
        />
      )
    }
    if (accepted) {
      return (
        <AcceptedOfferCard
          kind={accepted.kind}
          at={accepted.at}
          cardRef={acceptedRef}
          onClose={() => answerThen(onCloseAccepted, () => messagesHeadingRef.current)}
        />
      )
    }
    if (notNow) return <p>{notNowText(notNow)}</p>
    return <p>{noOfferText()}</p>
  }

  function noOfferText(): string {
    if (!hasText) {
      return "Your buddy can't help with this PDF, because PagePal found no readable text in it. It may be a scan. You can still read it here."
    }
    if (endedAfterPauseLimit !== null && (status === 'none' || status === 'ended')) {
      return `Your last session ended after ${PAUSE_LIMIT} on pause (${together(endedAfterPauseLimit)}).`
    }
    switch (status) {
      case 'none':
        if (otherPausedMinutes !== null) {
          return `You have a paused session on another PDF (${together(otherPausedMinutes)}). Starting a session here ends that one.`
        }
        return 'Start a session and your buddy will offer a recap, a simpler explanation or a quiz when it might help. It only notices tab and app switches, idle time and scrolling back. The camera stays off, and the session log stays on this laptop.'
      case 'running':
        return 'Nothing yet. When your buddy has a suggestion, it will show here with the reason why.'
      case 'paused':
        return "Paused. Your buddy isn't noticing anything until you press Resume."
      case 'ended':
        return 'Session ended. Start a new one whenever you like.'
    }
  }

  return (
    <aside className="buddy-column">
      <section className="buddy-card" aria-labelledby="buddy-heading">
        <h2 id="buddy-heading">Studying with you</h2>
        <p>{buddyLine(hasText, status, activeMinutes)}</p>
      </section>
      <section ref={messagesRef} className="messages" aria-labelledby="messages-heading">
        <h2 ref={messagesHeadingRef} id="messages-heading" tabIndex={-1}>
          Messages
        </h2>
        {messagesBody()}
        {/* Below the buddy's card, so a notice never pushes its buttons */}
        <div role="status">
          {saveFailing && (
            <p className="notice">
              PagePal on this laptop isn't responding, so your place isn't being saved. Check that it's still
              running.
            </p>
          )}
          {logFailing && (
            <p className="notice">
              PagePal on this laptop isn't responding, so this session isn't being saved. Check that it's still
              running.
            </p>
          )}
          {startFailing && (
            <p className="notice">
              PagePal on this laptop isn't responding, so the session didn't start. Check that it's still running,
              then try again.
            </p>
          )}
        </div>
      </section>
      {/* Heard, not seen. Filled from code: see announce() */}
      <p ref={offerNewsRef} className="visually-hidden" role="status" />
      <p ref={sessionNewsRef} className="visually-hidden" role="status" />
    </aside>
  )
}

/** Empties a live region, then fills it, so the same words are read out again. Returns a cleanup. */
function announce(region: HTMLElement | null, text: string): () => void {
  if (!region) return () => {}
  region.textContent = ''
  const timer = setTimeout(() => {
    region.textContent = text
  }, ANNOUNCE_DELAY_MS)
  return () => clearTimeout(timer)
}

function together(minutes: number): string {
  return minutes === 0 ? 'under a minute together' : `${minutes} min together`
}

function buddyLine(hasText: boolean, status: SessionStatus, minutes: number): string {
  if (!hasText) return 'Not available for this PDF'
  switch (status) {
    case 'none':
      return 'Ready when you are'
    case 'running':
      return minutes === 0 ? 'Just started' : `${minutes} min together`
    case 'paused':
      return minutes === 0 ? 'Paused · just started' : `Paused · ${minutes} min together`
    case 'ended':
      return `Session ended · ${together(minutes)}`
  }
}
