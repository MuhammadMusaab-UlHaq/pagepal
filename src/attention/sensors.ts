// Browser only: turns page and input events into Signals for the context layer. The reader reports paragraph
// changes itself (through the session), since only it knows which paragraph is on the reading line.
import type { Signal } from '../types.ts'
import { ACTIVITY_THROTTLE_MS } from './thresholds.ts'

const ACTIVITY_EVENTS = ['keydown', 'pointermove', 'pointerdown', 'wheel', 'scroll'] as const

/** Sends the current visibility and focus at once, then every change, until `signal` is aborted. */
export function startSensors(onSignal: (signal: Signal) => void, signal: AbortSignal): void {
  const now = Date.now()
  onSignal({ type: 'pageVisibility', at: now, visible: document.visibilityState === 'visible' })
  onSignal({ type: 'windowFocus', at: now, focused: document.hasFocus() })

  document.addEventListener(
    'visibilitychange',
    () => onSignal({ type: 'pageVisibility', at: Date.now(), visible: document.visibilityState === 'visible' }),
    { signal },
  )
  // Only the window's own blur and focus: focus moving between elements on the page is not leaving it.
  window.addEventListener(
    'blur',
    (event) => {
      if (event.target === window) onSignal({ type: 'windowFocus', at: Date.now(), focused: false })
    },
    { signal },
  )
  window.addEventListener(
    'focus',
    (event) => {
      if (event.target === window) onSignal({ type: 'windowFocus', at: Date.now(), focused: true })
    },
    { signal },
  )

  let lastActivityAt = -Infinity
  const onActivity = () => {
    const at = Date.now()
    if (at - lastActivityAt < ACTIVITY_THROTTLE_MS) return
    lastActivityAt = at
    onSignal({ type: 'activity', at })
  }
  // Capture, because scroll events from the PDF's own scrolling area don't bubble up to the window.
  for (const type of ACTIVITY_EVENTS) window.addEventListener(type, onActivity, { capture: true, passive: true, signal })
}
