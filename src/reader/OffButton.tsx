import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'

interface OffButtonProps {
  children: ReactNode // the button's label
  reason: string      // why it's off, shown on hover and keyboard focus
  tipId: string
  pressed?: boolean   // for an option in a switch
}

/**
 * A button that's off, with the reason on hover and keyboard focus. Escape hides the reason without moving
 * the pointer or focus (WCAG 1.4.13), and does nothing else while the reason shows. Hovering or focusing the
 * button again brings it back.
 */
export function OffButton({ children, reason, tipId, pressed }: OffButtonProps) {
  const anchorRef = useRef<HTMLSpanElement>(null)
  const [dismissed, setDismissed] = useState(false)

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || dismissed || !anchorRef.current?.matches(':hover, :focus-within')) return
    event.stopPropagation() // the reader would also close the outline
    setDismissed(true)
  })

  // Listening as the key goes down to the page, before the reader hears it, and wherever focus is, since the
  // reason also shows on hover.
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [])

  return (
    <span
      ref={anchorRef}
      className={dismissed ? 'tip-anchor tip-dismissed' : 'tip-anchor'}
      onMouseEnter={() => setDismissed(false)}
      onFocus={() => setDismissed(false)}
    >
      <button type="button" aria-pressed={pressed} aria-disabled="true" aria-describedby={tipId}>
        {children}
      </button>
      <span className="tip" role="tooltip" id={tipId}>
        {reason}
      </span>
    </span>
  )
}
