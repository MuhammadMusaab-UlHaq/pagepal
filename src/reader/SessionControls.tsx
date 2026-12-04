import { useRef, type MouseEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { SessionStatus } from '../attention/session.ts'
import { OffButton } from './OffButton.tsx'

interface SessionControlsProps {
  status: SessionStatus // of this PDF's session; 'none' when the open session is on another PDF
  hasText: boolean
  mainButtonRef: RefObject<HTMLButtonElement | null> // Start session, Pause or Resume
  undoButtonRef: RefObject<HTMLButtonElement | null> // in Messages, where focus goes after End session
  onStart: () => void
  onPause: () => void
  onResume: () => void
  onEnd: () => void
}

/**
 * Start session, or End session and Pause / Resume, at the right end of the control bar. The main button is
 * one element whatever its label, and always last, so it never moves from under the pointer: keyboard focus
 * stays on it after Pause or Resume, and End session comes and goes to its left.
 */
export function SessionControls({
  status,
  hasText,
  mainButtonRef,
  undoButtonRef,
  onStart,
  onPause,
  onResume,
  onEnd,
}: SessionControlsProps) {
  const endButtonRef = useRef<HTMLButtonElement>(null)

  if (!hasText) {
    return (
      <div className="session-controls" role="group" aria-label="Study session">
        <OffButton tipId="session-off" reason="Your buddy needs readable text, and PagePal found none in this PDF.">
          Start session
        </OffButton>
      </div>
    )
  }

  const open = status === 'running' || status === 'paused'
  let label = 'Start session'
  let onClick = onStart
  if (status === 'running') {
    label = 'Pause'
    onClick = onPause
  } else if (status === 'paused') {
    label = 'Resume'
    onClick = onResume
  }

  function onMainClick(event: MouseEvent) {
    if (event.detail > 1) return // the second click of a double-click would undo the first, as Start then Pause
    onClick()
  }

  function end(event: MouseEvent) {
    if (event.detail > 1) return
    // End session goes away with the session, so focus moves to Undo end session, in Messages.
    const hadFocus = document.activeElement === endButtonRef.current
    flushSync(onEnd)
    if (hadFocus) undoButtonRef.current?.focus()
  }

  return (
    <div className="session-controls" role="group" aria-label="Study session">
      {open && (
        <button ref={endButtonRef} type="button" onClick={end}>
          End session
        </button>
      )}
      <button
        ref={mainButtonRef}
        type="button"
        className={status === 'running' ? 'session-main' : 'session-main primary'}
        onClick={onMainClick}
      >
        {label}
      </button>
    </div>
  )
}
