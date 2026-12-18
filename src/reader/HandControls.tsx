import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { handDebug, resetHandDebug } from '../attention/handDiag.ts'
import { trackHands, type HandStatus } from '../attention/handTracking.ts'
import type { HandAction } from '../attention/handIntent.ts'
import { stopSpeaking } from '../voice/speech.ts'
import { useHandActions, type HandActions } from './useHandActions.tsx'
import { HandPractice, type PracticeHandle } from './HandPractice.tsx'
import './HandControls.css'

interface Props {
  actions: HandActions
  viewport: RefObject<HTMLDivElement | null>
  blocked: boolean
  turn?: (direction: 1 | -1) => number
}

const labels: Record<HandStatus, string> = {
  loading: 'Starting gesture tracking…',
  waiting: 'Show one relaxed hand',
  neutral: 'Hold still briefly',
  ready: 'Ready for gestures',
  pinch: 'Pinched · move up or down',
  drag: 'Scrolling',
  rest: 'Page turn · relax your hand',
  blocked: 'Gestures paused',
  failed: 'Hand tracking unavailable. Try again or use the keyboard.',
  pair: 'Pinch with both hands to zoom',
  release: 'Open your palm between signs',
  lag: 'Waiting for a fresh frame',
}

export function HandControls({ actions, viewport, blocked, turn }: Props) {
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
  const failed = status === 'failed'
  const { gesture, ui } = useHandActions(actions, mode === 'live' && !blocked && !failed, viewport)

  const handleGesture = useEffectEvent(gesture)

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
    let last = 0
    let turning = false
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
      turning = false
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
      const dt = Math.min(40, Math.max(1, now - last))
      last = now
      // Ease between camera samples without carrying momentum after release.
      const cap = (target.clientHeight * dt) / 1000
      const step = turning
        ? remaining - distance * Math.pow(1 - Math.min(1, (now - started) / 340), 3)
        : Math.sign(remaining) * Math.min(cap, Math.abs(remaining) * (1 - Math.exp(-dt / 42)))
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
      if (!practice) stopSpeaking('reader-narration')
      if ('turn' in command) {
        cancel()
        distance =
          !practice && latestTurn.current
            ? latestTurn.current(command.turn)
            : command.turn * target.clientHeight * 0.85
        if (!distance) return
        turning = true
        started = performance.now()
        remaining = distance
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          scroll(remaining)
          return cancel()
        }
      } else {
        if (turning || remaining * command.drag < 0) cancel()
        const height = target.clientHeight
        remaining = Math.max(-height * 0.15, Math.min(height * 0.15, remaining + command.drag * height))
      }
      if (!raf) {
        last = performance.now()
        raf = requestAnimationFrame(glide)
      }
    }
    return trackHands(
      unavailable,
      setStatus,
      (frame) => practiceRef.current?.feedback(frame),
      (command) => {
        if (dialog.current?.open) practiceRef.current?.recognize(command)
        else handleGesture(command)
      },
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
      {ui}
      {live && (
        <span
          className="hand-feedback"
          role="status"
          data-visible={failed || status === 'drag' || status === 'rest' || status === 'loading'}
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
