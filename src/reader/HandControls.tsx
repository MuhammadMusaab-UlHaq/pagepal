import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { handDebug, reportReaderAction, resetHandDebug } from '../attention/handDiag.ts'
import { trackHands, type HandStatus } from '../attention/handTracking.ts'
import type { HandAction } from '../attention/handIntent.ts'
import { stopSpeaking } from '../voice/speech.ts'
import { createPortal } from 'react-dom'
import { HandPractice, type PracticeHandle } from './HandPractice.tsx'
import './HandControls.css'

interface Props {
  actions: { offer?: { id: string }; respond: (yes: boolean) => void }
  viewport: RefObject<HTMLDivElement | null>
  blocked: boolean
  turn?: (direction: 1 | -1) => number
  onNavigate?: () => void
}

const labels: Record<HandStatus, string> = {
  loading: 'Starting gesture tracking…',
  waiting: 'Hold one hand steady',
  ready: 'Ready for gestures',
  rest: 'Page turn · relax your hand',
  blocked: 'Gestures paused',
  failed: 'Hand tracking unavailable. Try again or use the keyboard.',
  pair: 'Show one hand at a time',
  lag: 'Waiting for a fresh frame',
}

export function HandControls({ actions, viewport, blocked, turn, onNavigate }: Props) {
  const [mode, setMode] = useState<'off' | 'practice' | 'live'>('off')
  const [status, setStatus] = useState<HandStatus>('loading')
  const dialog = useRef<HTMLDialogElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const practiceRef = useRef<PracticeHandle>(null)
  const [retry, setRetry] = useState(0)
  const enabled = mode !== 'off'
  const latestTurn = useRef(turn)
  useLayoutEffect(() => {
    latestTurn.current = turn
  }, [turn])
  const notifyNavigate = useEffectEvent(() => onNavigate?.())
  const failed = status === 'failed'
  const [hold, setHold] = useState<{ id: string; pose: string; value: number } | null>(null)
  const offerId = actions.offer?.id
  const thumbTarget = useEffectEvent(() => mode === 'practice' ? 'practice' : offerId)
  const respond = useEffectEvent((yes: boolean) => {
    if (mode === 'live' && offerId) actions.respond(yes)
  })
  const progressTarget = mode === 'live' && !blocked && hold && hold.id === offerId
    ? document.querySelector(hold.pose === 'Thumbs up' ? '[data-thumb="up"]' : '[data-thumb="down"]')
    : null

  useLayoutEffect(() => {
    const panel = dialog.current!
    if (mode !== 'practice') return
    panel.showModal()
    const sample = strip.current!
    sample.scrollTop = (sample.scrollHeight - sample.clientHeight) / 2
    return () => panel.close()
  }, [mode])

  useEffect(() => {
    if (!enabled || blocked) return
    const reader = viewport.current
    if (!reader) return
    let target = reader
    let raf = 0
    let remaining = 0
    let started = 0
    let distance = 0
    const unavailable = () =>
      !!document.querySelector(
        'dialog[open]:not(.hand-practice), [role="dialog"]:not([hidden]), .account-popover:not([hidden])',
      ) || !!document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')

    function cancel() {
      cancelAnimationFrame(raf)
      raf = 0
      remaining = 0
    }
    function scroll(delta: number) {
      const before = target.scrollTop
      target.scrollTop += delta
      if (import.meta.env.DEV && handDebug) handDebug.movedPx += target.scrollTop - before
    }
    function glide(now: number) {
      if (
        (target !== reader) !== !!dialog.current?.open ||
        unavailable() ||
        document.hidden ||
        !document.hasFocus()
      )
        return cancel()
      const step = remaining - distance * Math.pow(1 - Math.min(1, (now - started) / 280), 3)
      scroll(step)
      remaining -= step
      if (Math.abs(remaining) < 0.75) cancel()
      else raf = requestAnimationFrame(glide)
    }
    function move(command: HandAction | null) {
      if (!command) return cancel()
      const practice = !!dialog.current?.open
      const sample = strip.current
      if (practice && !sample) return
      if (practice) practiceRef.current?.recognize(command)
      target = practice ? sample! : reader!
      if (!practice) {
        stopSpeaking('reader-narration')
        notifyNavigate()
        if (import.meta.env.DEV) {
          reportReaderAction(command.turn > 0 ? 'Page forward' : 'Page backward')
        }
      }
      cancel()
      distance = !practice && latestTurn.current
        ? latestTurn.current(command.turn)
        : command.turn * target.clientHeight * 0.85
      if (!distance) return
      started = performance.now()
      remaining = distance
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        scroll(distance)
        return cancel()
      }
      raf = requestAnimationFrame(glide)
    }
    return trackHands(
      unavailable,
      setStatus,
      (frame) => {
        if (dialog.current?.open) return practiceRef.current?.feedback(frame)
        const id = thumbTarget()
        if (id) setHold(frame.progress > 0 ? { id, pose: frame.pose, value: frame.progress } : null)
      },
      (command) => {
        if (dialog.current?.open) return practiceRef.current?.recognize(command)
        setHold(null)
        if (command.kind !== 'clear') {
          if (import.meta.env.DEV) {
            const active = !!thumbTarget()
            reportReaderAction(
              active ? (command.kind === 'up' ? 'Accepted offer' : 'Dismissed offer') : 'Ignored (no offer)',
            )
          }
          respond(command.kind === 'up')
        }
      },
      () => thumbTarget(),
      move,
    )
  }, [enabled, viewport, blocked, retry])

  const [returnToLive, setReturnToLive] = useState(false)
  const live = mode === 'live'
  const label = blocked ? labels.blocked : labels[status]
  return (
    <>
      <button
        type="button"
        className="hand-toggle"
        aria-label="Gestures"
        aria-pressed={live && !failed}
        disabled={!live && blocked}
        title={
          live ? label + ' · Turn gestures off' : blocked ? 'Close reader panels first' : 'Practice gestures'
        }
        onClick={() => {
          setStatus('loading')
          setReturnToLive(false)
          setMode(live ? 'off' : 'practice')
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M7 13V6a1.5 1.5 0 0 1 3 0v5-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-13 4l-4-6a1.6 1.6 0 0 1 2.5-2Z" />
        </svg>
        <span>Gestures</span>
      </button>
      {live && (
        <button
          className="hand-toggle"
          type="button"
          disabled={blocked}
          onClick={() => {
            setReturnToLive(true)
            setMode('practice')
          }}
        >
          Practice
        </button>
      )}
      {progressTarget && hold && createPortal(
        <progress className="thumb-progress" aria-label={hold.pose} value={hold.value} max={1} />,
        progressTarget,
      )}
      {live && (
        <span
          className="hand-feedback"
          role="status"
          data-visible={failed || status === 'rest' || status === 'loading'}
        >
          {label}
        </span>
      )}
      <dialog
        ref={dialog}
        className="hand-practice"
        aria-labelledby="hand-title"
        onCancel={() => setMode(returnToLive ? 'live' : 'off')}
      >
        <h2 id="hand-title">Practice gestures</h2>
        <p>Choose a gesture for instructions. Practice won’t change your book. Video stays on this device.</p>
        {mode === 'practice' && <HandPractice ref={practiceRef} strip={strip} label={label} />}
        <div className="actions">
          {failed && (
            <button
              type="button"
              onClick={() => {
                setStatus('loading')
                setRetry((n) => n + 1)
              }}
            >
              Retry tracking
            </button>
          )}
          <button type="button" onClick={() => setMode('off')}>
            {returnToLive ? 'Turn gestures off' : 'Cancel'}
          </button>
          <button
            type="button"
            className="primary"
            disabled={failed || blocked || status === 'loading'}
            onClick={() => {
              if (import.meta.env.DEV) resetHandDebug('waiting')
              setMode('live')
            }}
          >
            {returnToLive ? 'Back to reading' : 'Enable gestures'}
          </button>
        </div>
      </dialog>
    </>
  )
}
