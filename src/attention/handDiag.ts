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

export type DebugFrame = { bitmap: ImageBitmap; points: { x: number; y: number }[][] }

export function drawHandFrame(frame?: DebugFrame) {
  const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-hand-preview]')
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  if (!frame) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    return
  }
  const { width, height } = frame.bitmap
  canvas.width = width
  canvas.height = height
  ctx.translate(width, 0)
  ctx.scale(-1, 1)
  ctx.drawImage(frame.bitmap, 0, 0)
  ctx.lineWidth = 2.5
  ctx.shadowColor = '#000'
  ctx.shadowBlur = 3
  for (const [index, hand] of frame.points.entries()) {
    ctx.strokeStyle = index ? '#ffd96a' : '#51ffda'
    for (const chain of [
      [0, 1, 2, 3, 4],
      [0, 5, 6, 7, 8],
      [5, 9, 10, 11, 12],
      [9, 13, 14, 15, 16],
      [13, 17, 18, 19, 20],
      [17, 0],
    ]) {
      ctx.beginPath()
      for (const i of chain) ctx.lineTo(hand[i].x * width, hand[i].y * height)
      ctx.stroke()
    }
    hand.forEach(({ x, y }, i) => {
      ctx.fillStyle = i === 4 || i === 8 ? '#ff537f' : 'white'
      ctx.beginPath()
      ctx.arc(x * width, y * height, i === 4 || i === 8 ? 5 : 3, 0, Math.PI * 2)
      ctx.fill()
    })
  }
}
