import { useRef, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import type { SessionStatus } from '../attention/session.ts'
import { OffButton } from './OffButton.tsx'

interface SessionControlsProps {
  status: SessionStatus // of this PDF's session; 'none' when the open session is on another PDF
  hasText: boolean
  onStart: () => void
  onPause: () => void
  onResume: () => void
  onEnd: () => void
}

/**
 * Start session, or Pause / Resume and End session, at the right end of the control bar. The first button is
 * one element whatever its label, so keyboard focus stays on it after Pause or Resume.
 */
export function SessionControls({ status, hasText, onStart, onPause, onResume, onEnd }: SessionControlsProps) {
  const firstButtonRef = useRef<HTMLButtonElement>(null)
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

  function onFirstClick(event: MouseEvent) {
    if (event.detail > 1) return // the second click of a double-click would undo the first, as Start then Pause
    onClick()
  }

  function end() {
    // End session goes away with the session, so focus moves to the button that now says Start session.
    const hadFocus = document.activeElement === endButtonRef.current
    flushSync(onEnd)
    if (hadFocus) firstButtonRef.current?.focus()
  }

  return (
    <div className="session-controls" role="group" aria-label="Study session">
      <button
        ref={firstButtonRef}
        type="button"
        className={status === 'running' ? undefined : 'primary'}
        onClick={onFirstClick}
      >
        {label}
      </button>
      {open && (
        <button ref={endButtonRef} type="button" onClick={end}>
          End session
        </button>
      )}
    </div>
  )
}
