import { useEffect, useEffectEvent, useRef, useState, useMemo, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { formatDuration } from '../attention/contextLayer.ts'
import type { CameraChoice, GazeStatus, SessionCamera, SessionOffer, SessionStatus } from '../attention/session.ts'
import { SESSION_PAUSE_LIMIT_S } from '../attention/thresholds.ts'
import { NextIcon, ReadingIcon } from '../components/icons.tsx'
import type { EpochMs, InterventionKind, Section } from '../types.ts'
import { BuddyReactions } from './buddy/reactions.ts'
import type { VoiceStatus } from '../voice/useVoiceInput.ts'
import { StudyCat } from './StudyCat.tsx'
import { CameraRow } from './CameraRow.tsx'
import { ChatBox, type ChatPrefill, type ChatTurn } from './ChatBox.tsx'
import { AcceptedOfferCard, OfferCard } from './OfferCard.tsx'
import { buddyDockBadgeText } from './buddyDock.ts'
import { notNowText, offerAsk, type BuddyAnswer } from './offerText.ts'

// A screen reader notices new words in a live region only after it has seen the region empty.
export const ANNOUNCE_DELAY_MS = 100

const PAUSE_LIMIT = SESSION_PAUSE_LIMIT_S === 3600 ? 'an hour' : formatDuration(SESSION_PAUSE_LIMIT_S * 1000)

const CAMERA_BLOCKED =
  'Chrome blocked camera access. Allow access in site settings, then select Turn camera on.'
const CAMERA_FAILED =
  'Camera unavailable. Close other apps using it, then select Turn camera on.'

interface BuddyPanelProps {
  collapsed: boolean
  onToggleCollapsed: () => void
  hasText: boolean
  sections: Section[]
  status: SessionStatus // of this PDF's session; 'none' when the open session is on another PDF
  activeMinutes: number
  camera: SessionCamera
  cameraChoice: CameraChoice
  cameraSkipped: boolean
  faceMissing: boolean
  gaze: GazeStatus
  cameraToggleRef: RefObject<HTMLButtonElement | null>
  onCameraOn: (on: boolean) => void
  onCheckCamera: () => void
  otherPausedMinutes: number | null // a session paused on another PDF, if there is one
  endedAfterPauseLimit: number | null // minutes of the last session, if it ended after its pause passed the limit
  offer: SessionOffer | null
  canUndoEnd: boolean // after End session, until the end is final
  accepted: { id: string; kind: InterventionKind; at: EpochMs; paragraphIds: string[] } | null // after Yes, until the next offer or Close
  answer: BuddyAnswer | null // the buddy's answer to the accepted offer
  onRetryAnswer: () => void
  onQuizFinished: (correct: number, total: number) => void
  onReviewSection: () => void
  notNow: InterventionKind | null // after Not now, until the next offer or a change of session
  saveFailing: boolean
  logFailing: boolean
  startFailing: boolean
  onYes: (offer: SessionOffer) => void
  onNotNow: (offer: SessionOffer) => void
  onCloseAccepted: () => void
  undoButtonRef: RefObject<HTMLButtonElement | null>
  onUndoEnd: () => void
  chat: ChatTurn | null // the question asked in chat and its answer, until Clear or the next question
  chatPrefill: ChatPrefill | null
  onAsk: (question: string) => void
  onRetryChat: () => void
  onClearChat: () => void
  onSeeSummary: () => void // after End session: opens the summary of the session just ended
  summaryFailing: boolean
}

/** The right column: the buddy on top, then Messages, then the chat box. */
export function BuddyPanel({
  collapsed,
  onToggleCollapsed,
  hasText,
  sections,
  status,
  activeMinutes,
  camera,
  cameraChoice,
  cameraSkipped,
  faceMissing,
  gaze,
  cameraToggleRef,
  onCameraOn,
  onCheckCamera,
  otherPausedMinutes,
  endedAfterPauseLimit,
  offer,
  canUndoEnd,
  accepted,
  answer,
  onRetryAnswer,
  onQuizFinished,
  onReviewSection,
  notNow,
  saveFailing,
  logFailing,
  startFailing,
  onYes,
  onNotNow,
  onCloseAccepted,
  undoButtonRef,
  onUndoEnd,
  chat,
  chatPrefill,
  onAsk,
  onRetryChat,
  onClearChat,
  onSeeSummary,
  summaryFailing,
}: BuddyPanelProps) {
  const [voice, setVoice] = useState<VoiceStatus>('idle')
  const [result, setResult] = useState<boolean | null>(null)
  const reactions = useMemo(() => ({ voice: setVoice, answer: setResult }), [])
  const messagesRef = useRef<HTMLElement>(null)
  const messagesHeadingRef = useRef<HTMLHeadingElement>(null)
  const acceptedRef = useRef<HTMLElement>(null)
  const offerNewsRef = useRef<HTMLParagraphElement>(null)
  const sessionNewsRef = useRef<HTMLParagraphElement>(null)
  const lastStatus = useRef(status)
  const couldUndoEnd = useRef(canUndoEnd)

  // Only the ask is read out when an offer comes; the rest is in the card. Focus never moves to it.
  const offerId = offer?.intervention.id ?? null
  const ask = offer ? offerAsk(offer, sections) : null
  useEffect(() => announce(offerNewsRef.current, ask === null ? '' : `Your buddy, in Messages: ${ask}`), [offerId, ask])

  /** What to read out when the session's status changes from `before`; '' for nothing. */
  const sessionNews = useEffectEvent((before: SessionStatus, undone: boolean): string => {
    if (undone) return status === 'running' ? 'Session resumed.' : 'Session back, still paused.'
    if (status === 'running') return before === 'paused' ? 'Session resumed.' : 'Session started.'
    if (status === 'paused' && before === 'running') return 'Session paused.'
    if (status === 'ended' && (before === 'running' || before === 'paused')) {
      const ended = `Session ended after ${activeMinutes === 0 ? 'less than a minute' : `${activeMinutes} min`}.`
      if (!canUndoEnd) return ended
      const undo = 'Select Reopen session in Messages before leaving the book or starting another session.'
      return `${ended} ${undo}`
    }
    return ''
  })

  useEffect(() => {
    const before = lastStatus.current
    const undone = couldUndoEnd.current && status !== 'ended'
    lastStatus.current = status
    couldUndoEnd.current = canUndoEnd
    if (status === before) return
    const news = sessionNews(before, undone)
    if (news) return announce(sessionNewsRef.current, news)
  }, [status, canUndoEnd])

  /**
   * The button pressed goes away with the card, so focus moves on, but only if it was in Messages. A new offer
   * never moves focus.
   */
  function answerThen(action: () => void, nextFocus: () => HTMLElement | null) {
    const hadFocus = messagesRef.current?.contains(document.activeElement)
    flushSync(action)
    if (hadFocus) nextFocus()?.focus()
  }

  // Seeing the summary makes the end final, as leaving the PDF does, so the summary has the whole session.
  const summaryButton = (
    <button type="button" onClick={onSeeSummary}>
      View summary
    </button>
  )

  function messagesBody() {
    if (offer) {
      return (
        <OfferCard
          offer={offer}
          sections={sections}
          collapsed={collapsed}
          onYes={() => answerThen(() => onYes(offer), () => acceptedRef.current)}
          onNotNow={() => answerThen(() => onNotNow(offer), () => messagesHeadingRef.current)}
        />
      )
    }
    if (accepted) {
      return (
        <AcceptedOfferCard
          key={accepted.id}
          kind={accepted.kind}
          at={accepted.at}
          paragraphIds={accepted.paragraphIds}
          collapsed={collapsed}
          answer={answer}
          cardRef={acceptedRef}
          onRetry={onRetryAnswer}
          onQuizFinished={onQuizFinished}
          onReviewSection={onReviewSection}
          onClose={() => answerThen(onCloseAccepted, () => messagesHeadingRef.current)}
        />
      )
    }
    if (notNow) return <p>{notNowText(notNow)}</p>
    if (canUndoEnd) {
      return (
        <>
          <p id="session-ended">
            You can reopen this session until you leave the book or start another session.
          </p>
          <div className="offer-actions">
            <button ref={undoButtonRef} type="button" aria-describedby="session-ended" onClick={onUndoEnd}>
              Reopen session
            </button>
            {summaryButton}
          </div>
        </>
      )
    }
    return (
      <>
        <p>{noOfferText()}</p>
        {status === 'ended' && <div className="offer-actions">{summaryButton}</div>}
      </>
    )
  }

  function noOfferText() {
    if (!hasText) {
      return "This PDF may be a scan. You can read it here, but study sessions need selectable text."
    }
    if (endedAfterPauseLimit !== null && (status === 'none' || status === 'ended')) {
      return `Your last session ended after ${PAUSE_LIMIT} on pause (${together(endedAfterPauseLimit)}).`
    }
    switch (status) {
      case 'none':
        if (otherPausedMinutes !== null) {
          return `You have a paused session on another document (${together(otherPausedMinutes)}). Starting a session here ends that one.`
        }
        return (
          <>
            Start a session for recaps, explanations and quizzes.
            <span className="buddy-note">
              <strong>What PagePal checks</strong>
              PagePal checks for app switches, inactivity and scrolling back. The camera can also detect when you look away.
            </span>
            <span className="buddy-note">
              <strong>Your privacy</strong>
              Video stays in your browser and logs stay on this device. Groq, an AI service, receives relevant text
              when you ask a question or accept help.
            </span>
          </>
        )
      case 'running':
        return 'Suggestions will appear here as you read.'
      case 'paused':
        return "Tracking is paused. Select Resume to continue."
      case 'ended':
        return 'Session complete.'
    }
  }

  const welcoming = status === 'none' && hasText && otherPausedMinutes === null && endedAfterPauseLimit === null
  const dockBadge = buddyDockBadgeText(collapsed, offer !== null)
  return (
    <aside className={collapsed ? 'buddy-column collapsed' : 'buddy-column'}>
      <div className="buddy-header">
        {!collapsed && (
          <span className="with-icon">
            <ReadingIcon />
            Study buddy
          </span>
        )}
        <button
          type="button"
          className={dockBadge ? 'buddy-collapse-toggle has-offer' : 'buddy-collapse-toggle'}
          aria-expanded={!collapsed}
          aria-controls="buddy-panel-content"
          aria-label={dockBadge ? 'Show buddy, suggestion waiting' : collapsed ? 'Show buddy' : 'Hide buddy'}
          title={collapsed ? 'Show buddy' : 'Hide buddy'}
          onClick={onToggleCollapsed}
        >
          {dockBadge ?? (collapsed ? <><ReadingIcon /> Buddy</> : <NextIcon />)}
        </button>
      </div>
      <BuddyReactions value={reactions}>
      <div id="buddy-panel-content" className="buddy-column-content" hidden={collapsed}>
        <section className="buddy-card" aria-labelledby="buddy-heading">
          {hasText && !collapsed && (
            <StudyCat
              status={status}
              offer={offer?.intervention.kind ?? null}
              offerId={offerId}
              accepted={answer?.status === 'done' ? accepted?.kind ?? null : null}
              writing={answer?.status === 'writing' || chat?.answer.status === 'writing' || voice === 'writing'}
              listening={voice === 'listening'}
              quiz={answer?.status === 'quiz'}
              feedback={result === null ? null : result ? 'correct' : 'encourage'}
            />
          )}
          <h2 id="buddy-heading">{welcoming ? 'Ready to read' : 'Study session'}</h2>
          {!welcoming && <p>{buddyLine(hasText, status, activeMinutes)}</p>}
          <CameraRow
            hasText={hasText}
            status={status}
            camera={camera}
            choice={cameraChoice}
            cameraSkipped={cameraSkipped}
            faceMissing={faceMissing}
            gaze={gaze}
            toggleButtonRef={cameraToggleRef}
            onCameraOn={onCameraOn}
            onCheckCamera={onCheckCamera}
          />
        </section>
        <section ref={messagesRef} className="messages" aria-labelledby="messages-heading">
          <h2 ref={messagesHeadingRef} id="messages-heading" tabIndex={-1}>
            {welcoming ? 'How it works' : 'Messages'}
          </h2>
          {messagesBody()}
          {/* Below the buddy's card, so a notice never pushes its buttons */}
          <div role="status">
            {saveFailing && (
              <p className="notice">
                Your reading position isn’t being saved. Check that PagePal is running and try again.
              </p>
            )}
            {logFailing && (
              <p className="notice">
                Your session isn’t being saved. Check that PagePal is running and try again.
              </p>
            )}
            {summaryFailing && (
              <p className="notice">
                The summary couldn’t open. Check that PagePal is running and try again.
              </p>
            )}
            {startFailing && (
              <p className="notice">
                The session couldn’t start. Check that PagePal is running and try again.
              </p>
            )}
            {status === 'running' && camera === 'blocked' && <p className="notice">{CAMERA_BLOCKED}</p>}
            {status === 'running' && camera === 'failed' && <p className="notice">{CAMERA_FAILED}</p>}
          </div>
        </section>
        {hasText && (
          <ChatBox
            key={chatPrefill?.nonce ?? 0}
            turn={chat}
            prefill={chatPrefill}
            collapsed={collapsed}
            onAsk={onAsk}
            onRetry={onRetryChat}
            onClear={onClearChat}
          />
        )}
      </div>
      </BuddyReactions>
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
  return minutes === 0 ? 'less than a minute' : `${minutes} min`
}

function buddyLine(hasText: boolean, status: SessionStatus, minutes: number): string {
  if (!hasText) return 'Not available for this PDF'
  switch (status) {
    case 'none':
      return 'Ready to read'
    case 'running':
      return minutes === 0 ? 'Just started' : `${minutes} min`
    case 'paused':
      return minutes === 0 ? 'Paused · just started' : `Paused · ${minutes} min`
    case 'ended':
      return `Session ended · ${together(minutes)}`
  }
}
