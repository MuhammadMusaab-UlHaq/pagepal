import { useState, type RefObject } from 'react'
import type { SessionOffer } from '../attention/session.ts'
import type { EpochMs, InterventionKind, Section } from '../types.ts'
import { matchOfferReply } from '../voice/voiceReplies.ts'
import { AFTER_YES, OFFER_VOICE_PROMPT, offerAsk, offerTime, writingText, type BuddyAnswer } from './offerText.ts'
import { QuizCard } from './QuizCard.tsx'
import { ReadAloudButton } from './ReadAloudButton.tsx'
import { VoiceReply } from './VoiceReply.tsx'

interface OfferProps {
  offer: SessionOffer
  sections: Section[]
  collapsed: boolean
  onYes: () => void
  onNotNow: () => void
}

/** The buddy's offer: the ask, Yes or Not now (by button or by voice), then why now. */
export function OfferCard({ offer, sections, collapsed, onYes, onNotNow }: OfferProps) {
  const { whyNow, at } = offer.intervention
  const [whyOpen, setWhyOpen] = useState(false)
  return (
    <section className="offer-card" aria-labelledby="offer-label">
      <h3 id="offer-label" className="offer-label">
        Your buddy · {offerTime(at)}
      </h3>
      <p id="offer-ask" className="offer-ask">
        {offerAsk(offer, sections)}
      </p>
      <div className="offer-actions">
        <button type="button" data-thumb="up" aria-describedby="offer-ask" onClick={onYes}>
          Yes
        </button>
        <button type="button" data-thumb="down" onClick={onNotNow}>
          Not now
        </button>
      </div>
      <VoiceReply
        kind="offer"
        prompt={OFFER_VOICE_PROMPT}
        collapsed={collapsed}
        onHeard={(text) => {
          const reply = matchOfferReply(text)
          if (reply === 'yes') onYes()
          if (reply === 'notNow') onNotNow()
          return reply !== null
        }}
      />
      <button
        type="button"
        className="why-toggle"
        aria-expanded={whyOpen}
        aria-controls="offer-why-now"
        onClick={() => setWhyOpen((open) => !open)}
      >
        Why am I seeing this?
      </button>
      <dl id="offer-why-now" className="why-now" hidden={!whyOpen}>
        <dt>What I noticed</dt>
        <dd>{whyNow.detected}</dd>
        <dt>When I step in</dt>
        <dd>{whyNow.threshold}</dd>
        <dt>What you'd get</dt>
        <dd>{whyNow.action}</dd>
      </dl>
    </section>
  )
}

interface AcceptedProps {
  kind: InterventionKind
  at: EpochMs // when the offer was made
  paragraphIds: string[]
  collapsed: boolean
  answer: BuddyAnswer | null
  cardRef: RefObject<HTMLElement | null>
  onRetry: () => void
  onQuizFinished: (correct: number, total: number) => void
  onReviewSection: () => void
  onClose: () => void
}

/** After Yes: what the buddy did, then its answer as Groq writes it. */
export function AcceptedOfferCard({
  kind,
  at,
  paragraphIds,
  collapsed,
  answer,
  cardRef,
  onRetry,
  onQuizFinished,
  onReviewSection,
  onClose,
}: AcceptedProps) {
  const done = AFTER_YES[kind]
  const [quizDone, setQuizDone] = useState(false)
  const finished = answer?.status === 'done' || quizDone
  return (
    <section ref={cardRef} className="offer-card" aria-labelledby="offer-label" tabIndex={-1}>
      <h3 id="offer-label" className="offer-label">
        Your buddy · {offerTime(at)}
      </h3>
      {done && <p>{done}</p>}
      {/* Polite, so the answer is read out when it arrives without cutting off what's being read */}
      <div aria-live="polite" aria-busy={answer?.status === 'writing'}>
        {answer?.status === 'writing' && (
          <>
            <p className="visually-hidden">{writingText(kind)}</p>
            <div className="writing-skeleton" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          </>
        )}
        {answer?.status === 'done' && <p className="buddy-answer">{answer.text}</p>}
        {answer?.status === 'failed' && <p className="notice">{answer.trouble.text}</p>}
        {/* The quiz itself stays out of this region, or every answer would read the whole quiz out again */}
        {answer?.status === 'quiz' && <p className="visually-hidden">Your quiz is ready.</p>}
      </div>
      {answer?.status === 'quiz' && (
        <QuizCard
          questions={answer.questions}
          paragraphIds={paragraphIds}
          collapsed={collapsed}
          onReviewSection={onReviewSection}
          onFinished={(correct, total) => {
            setQuizDone(true)
            onQuizFinished(correct, total)
          }}
        />
      )}
      <div className="offer-actions">
        {answer?.status === 'done' && <ReadAloudButton speechKey={`${kind}-${at}`} text={answer.text} />}
        {answer?.status === 'failed' && answer.trouble.canRetry && (
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        )}
        <button type="button" onClick={onClose}>
          {finished ? 'Got it' : 'Close'}
        </button>
      </div>
    </section>
  )
}
