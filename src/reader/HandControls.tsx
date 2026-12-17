import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { handDebug, resetHandDebug } from '../attention/handDiag.ts'
import { trackHands, type HandStatus } from '../attention/handTracking.ts'
import type { HandAction } from '../attention/handIntent.ts'
import { stopSpeaking } from '../voice/speech.ts'
import { useHandActions, type HandActions } from './useHandActions.tsx'
import './HandControls.css'

interface Props {
  actions: HandActions
  viewport: RefObject<HTMLDivElement | null>
  blocked: boolean
  turn?: (direction: 1 | -1) => number
}

const labels: Record<HandStatus, string> = {
  loading: 'Preparing hands…',
  waiting: 'Show one relaxed hand',
  neutral: 'Hold still briefly',
  ready: 'Hands ready',
  pinch: 'Pinched · move up or down',
  drag: 'Scrolling',
  rest: 'Page turn · relax your hand',
  blocked: 'Hands paused',
  failed: 'Hand tracking unavailable. Try again or use the keyboard.',
  slow: 'Hands stopped to keep the camera responsive.',
}

export function HandControls({ actions, viewport, blocked, turn }: Props) {
  const [mode, setMode] = useState<'off' | 'practice' | 'live'>('off')
  const [status, setStatus] = useState<HandStatus>('loading')
  const dialog = useRef<HTMLDialogElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const enabled = mode !== 'off'
  const latestTurn = useRef(turn)
  useLayoutEffect(() => {
    latestTurn.current = turn
  }, [turn])
  const failed = status === 'failed' || status === 'slow'
  const { gesture, ui } = useHandActions(actions, mode === 'live' && !blocked && !failed, viewport)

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
    const sample = strip.current
    const reader = viewport.current
    if (!sample || !reader) return
    let target = reader
    setStatus('loading')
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
        (target === sample) !== !!dialog.current?.open ||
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
    return trackHands(unavailable, setStatus, gesture, move)
  }, [enabled, viewport, blocked])

  const live = mode === 'live'
  const label = blocked ? labels.blocked : labels[status]
  return (
    <>
      <button
        type="button"
        className="hand-toggle"
        aria-pressed={live && !failed}
        title={live ? label + ' · Turn hands off' : 'Practice hand controls'}
        onClick={() => {
          setStatus('loading')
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
        {live ? 'Hands off' : 'Hands'}
      </button>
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
        onCancel={() => setMode('off')}
      >
        <h2 id="hand-title">Try hand controls</h2>
        <p>
          Rest your elbow and show one hand. Wait for “Hands ready” before moving. Only the sample will move.
          Video stays in this browser.
        </p>
        <div className="hand-sample" ref={strip} tabIndex={0} aria-label="Practice scrolling">
          {['Dawn', 'Morning', 'Noon', 'Afternoon', 'Dusk', 'Evening', 'Midnight'].map((word, i) => (
            <div key={word}>
              <span>0{i + 1}</span>
              {word}
            </div>
          ))}
        </div>
        <strong role="status">{label}</strong>
        {import.meta.env.DEV && <div id="hand-debug-slot" />}
        <p>
          <b>Scroll</b> · Pinch thumb and index finger, then pull up or down. Release to stop.
        </p>
        <p>
          <b>Turn</b> · Swipe an open hand left to advance or right to go back. Relax between turns.
        </p>
        <details>
          <summary>More gestures in the reader</summary>
          <p>
            Choose Point and aim with your index finger, select text by clicking a paragraph, or use
            calibrated gaze. Hold a pinch still to explain, or show a V to bookmark. Relax your hand between
            gestures.
          </p>
          <p>
            Thumbs up previews a buddy offer. Relax and repeat to confirm. Thumbs down cancels or dismisses.
            In PDF view, show two open hands, pinch both and spread or bring them together to zoom. In Point
            mode, stroke the cat sideways.
          </p>
        </details>
        <div className="actions">
          <button type="button" onClick={() => setMode('off')}>
            Skip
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
            Enable for this session
          </button>
        </div>
      </dialog>
    </>
  )
}
