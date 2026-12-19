import type { Hand, HandAction } from './handIntent.ts'
import type { HandStatus } from './handTracking.ts'

// Keep only the latest measurements in memory. No camera frames or landmark arrays.
export interface HandDebug {
  status: HandStatus
  count: number
  pose: string
  palmOpen: boolean
  latencyMs: number | null
  actualHz: number | null
  targetHz: number
  lastAction: string
  lastReaderAction: string
  movedPx: number
}

export let handDebug: HandDebug | null = null

export function resetHandDebug(status?: HandStatus) {
  handDebug = status
    ? {
        status,
        count: 0,
        pose: '',
        palmOpen: false,
        latencyMs: null,
        actualHz: null,
        targetHz: 12,
        lastAction: '',
        lastReaderAction: '',
        movedPx: 0,
      }
    : null
}

export function reportReaderAction(action: string) {
  if (!handDebug) return
  handDebug.lastReaderAction = action
}

export function reportHand(hand: Hand | null, count: number, latencyMs: number, command?: HandAction) {
  if (!handDebug) return
  handDebug.count = count
  handDebug.palmOpen = hand?.open ?? false
  handDebug.latencyMs = Math.round(latencyMs)
  if (command) {
    const action = command.turn === 1 ? 'Swipe left' : 'Swipe right'
    handDebug.movedPx = 0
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
