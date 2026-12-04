import { useEffect, useState } from 'react'

const TIME_TOGETHER_UPDATE_MS = 60_000
const MS_PER_MINUTE = 60_000

interface BuddyPanelProps {
  hasText: boolean
  saveFailing: boolean
}

/** The right column: the buddy on top, then Messages. Text only for now, and nothing in it moves. */
export function BuddyPanel({ hasText, saveFailing }: BuddyPanelProps) {
  const [minutes, setMinutes] = useState(0) // whole minutes since the reader opened

  useEffect(() => {
    const openedAt = Date.now()
    const timer = setInterval(
      () => setMinutes(Math.floor((Date.now() - openedAt) / MS_PER_MINUTE)),
      TIME_TOGETHER_UPDATE_MS,
    )
    return () => clearInterval(timer)
  }, [])

  return (
    <aside className="buddy-column">
      <section className="buddy-card" aria-labelledby="buddy-heading">
        <h2 id="buddy-heading">Studying with you</h2>
        <p>{minutes === 0 ? 'Just started' : `${minutes} min together`}</p>
      </section>
      <section className="messages" aria-labelledby="messages-heading">
        <h2 id="messages-heading">Messages</h2>
        <div role="status">
          {saveFailing && (
            <p className="notice">
              PagePal on this laptop isn't responding, so your place isn't being saved. Check that it's still
              running.
            </p>
          )}
        </div>
        <p>
          {hasText
            ? 'Nothing yet. When your buddy has a suggestion, it will show here with the reason why.'
            : "Your buddy can't help with this PDF, because PagePal found no readable text in it. It may be a scan. You can still read it here."}
        </p>
      </section>
    </aside>
  )
}
