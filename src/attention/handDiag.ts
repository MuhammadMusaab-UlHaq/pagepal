import type { Hand, HandAction } from './handIntent.ts'
import type { HandStatus } from './handTracking.ts'

// Keep only the latest measurements in memory. No camera frames or landmark arrays.
export interface HandDebug {
  status: HandStatus
  count: number
  pinch: number | null
  palmOpen: boolean
  latencyMs: number | null
  lastAction: string
  movedPx: number
}

export let handDebug: HandDebug | null = null

export function resetHandDebug(status?: HandStatus) {
  handDebug = status
    ? {
        status,
        count: 0,
        pinch: null,
        palmOpen: false,
        latencyMs: null,
        lastAction: '',
        movedPx: 0,
      }
    : null
}

export function reportHand(hand: Hand | null, count: number, latencyMs: number, command?: HandAction) {
  if (!handDebug) return
  handDebug.count = count
  handDebug.pinch = hand?.pinch ?? null
  handDebug.palmOpen = hand?.open ?? false
  handDebug.latencyMs = Math.round(latencyMs)
  if (command) {
    const action =
      'turn' in command
        ? command.turn === 1
          ? 'Swipe left'
          : 'Swipe right'
        : command.drag > 0
          ? 'Drag up'
          : 'Drag down'
    if ('turn' in command || action !== handDebug.lastAction) handDebug.movedPx = 0
    handDebug.lastAction = action
  }
}
