// Guided 13-point dwell-glide calibration sweep: glides smoothly between anchors so the eyes track without
// searching, pauses to let saccade/camera latency settle, and records samples only while the dot is still.

export interface PursuitWaypoint {
  x: number // fraction of window width [0..1]
  y: number // fraction of window height [0..1]
  cluster: number // anchor index [0..12] for LOGO cross-validation
  settle: boolean // true while gliding or waiting for eyes to settle
  record: boolean // true only during zero-velocity dwell at the anchor
  anchorIndex: number
  anchorCount: number
}

const ANCHORS: readonly [number, number][] = [
  // Top row
  [0.14, 0.12],
  [0.5, 0.12],
  [0.86, 0.12],
  // Upper-mid row
  [0.82, 0.36],
  [0.5, 0.36],
  [0.18, 0.36],
  // Center-reading row
  [0.18, 0.62],
  [0.5, 0.62],
  [0.82, 0.62],
  // Bottom row (4 anchors where downward eyelid occlusion compresses Y signal)
  [0.86, 0.88],
  [0.62, 0.88],
  [0.38, 0.88],
  [0.14, 0.88],
]

const FIRST_SETTLE_MS = 680
const GLIDE_MS = 350
const SETTLE_MS = 320
const DWELL_MS = 560

interface Slot {
  from: [number, number]
  to: [number, number]
  startMs: number
  glideEndMs: number
  settleEndMs: number
  endMs: number
  index: number
}

const SLOTS: Slot[] = (() => {
  const list: Slot[] = []
  let t = 0
  for (let i = 0; i < ANCHORS.length; i++) {
    const glide = i === 0 ? 0 : GLIDE_MS
    const settle = i === 0 ? FIRST_SETTLE_MS : SETTLE_MS
    const from = i === 0 ? ANCHORS[0] : ANCHORS[i - 1]
    const to = ANCHORS[i]
    list.push({
      from,
      to,
      startMs: t,
      glideEndMs: t + glide,
      settleEndMs: t + glide + settle,
      endMs: t + glide + settle + DWELL_MS,
      index: i,
    })
    t += glide + settle + DWELL_MS
  }
  return list
})()

const TOTAL_MS = SLOTS[SLOTS.length - 1].endMs // 16,000 ms

/** Returns the target waypoint at normalized progress [0..1]. */
export function pursuitWaypointAt(progress: number): PursuitWaypoint {
  const clamped = Math.max(0, Math.min(1, progress))
  const ms = clamped * TOTAL_MS
  for (const slot of SLOTS) {
    if (ms > slot.endMs && slot.index < SLOTS.length - 1) continue
    if (ms < slot.glideEndMs && slot.glideEndMs > slot.startMs) {
      const localT = (ms - slot.startMs) / (slot.glideEndMs - slot.startMs)
      const eased = 0.5 - 0.5 * Math.cos(Math.PI * localT)
      return {
        x: slot.from[0] + (slot.to[0] - slot.from[0]) * eased,
        y: slot.from[1] + (slot.to[1] - slot.from[1]) * eased,
        cluster: slot.index,
        settle: true,
        record: false,
        anchorIndex: slot.index,
        anchorCount: ANCHORS.length,
      }
    }
    const recording = ms >= slot.settleEndMs
    return {
      x: slot.to[0],
      y: slot.to[1],
      cluster: slot.index,
      settle: !recording,
      record: recording,
      anchorIndex: slot.index,
      anchorCount: ANCHORS.length,
    }
  }
  const last = ANCHORS[ANCHORS.length - 1]
  return {
    x: last[0],
    y: last[1],
    cluster: ANCHORS.length - 1,
    settle: false,
    record: true,
    anchorIndex: ANCHORS.length - 1,
    anchorCount: ANCHORS.length,
  }
}
