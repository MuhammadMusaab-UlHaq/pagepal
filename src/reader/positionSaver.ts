// Saves the student's place in a doc: once they have stopped moving for a moment, and at once when they
// leave. Only the latest place is sent.
import { savePosition } from '../api.ts'
import type { ReadingPosition } from '../types.ts'

export const POSITION_SAVE_DELAY_MS = 2000

interface PendingSave {
  docId: string
  position: ReadingPosition
  onFail: (error: unknown) => void
  onSaved?: () => void
}

let pending: PendingSave | null = null
let timer: ReturnType<typeof setTimeout> | undefined

/**
 * Saves `position` once POSITION_SAVE_DELAY_MS pass without a newer one. `onFail` gets the ApiError if the
 * save fails; `onSaved` runs when it works, for example to take down a notice about an earlier failure.
 */
export function savePositionSoon(
  docId: string,
  position: ReadingPosition,
  onFail: (error: unknown) => void,
  onSaved?: () => void,
): void {
  pending = { docId, position, onFail, onSaved }
  clearTimeout(timer)
  timer = setTimeout(() => void savePositionNow(), POSITION_SAVE_DELAY_MS)
}

/** Sends a waiting save straight away. Resolves once it is done; it never rejects. */
export async function savePositionNow(): Promise<void> {
  clearTimeout(timer)
  const save = pending
  pending = null
  if (!save) return
  try {
    await savePosition(save.docId, save.position)
  } catch (error) {
    save.onFail(error)
    return
  }
  save.onSaved?.()
}
