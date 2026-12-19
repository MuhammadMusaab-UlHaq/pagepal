// Responsive 3-stage reading gaze stabilizer:
// 1. 3-sample sliding median spike filter (rejects 1-frame outliers with zero overshoot).
// 2. Asymmetric One Euro filter (stronger vertical jitter damping while reacting fast to saccades).
// 3. Gentle micro-deadzone (6x8 px) with direct pass-through outside so gaze never locks up or sticks.
import { OneEuroFilter } from '../../../attention/oneEuro.ts'

// Exact v5 thresholds from exp/gaze-v5-diag-fix:src/attention/thresholds.ts
const GAZE_ONE_EURO_MIN_CUTOFF_HZ = 0.75
const GAZE_ONE_EURO_MIN_CUTOFF_Y_HZ = 0.55
const GAZE_ONE_EURO_BETA = 0.015
const GAZE_ONE_EURO_BETA_Y = 0.012

export type FixationState = 'locked' | 'gliding' | 'saccade'

export interface StabilityStats {
  fixationState: FixationState
  jitterXPx: number
  jitterYPx: number
}

export interface StabilizerOutput {
  x: number
  y: number
  fixationState: FixationState
}

const MEDIAN_WINDOW = 3
const DEADZONE_X_PX = 6
const DEADZONE_Y_PX = 8
const DEADZONE_BLEND_ALPHA = 0.2
const GLIDE_MAX_DIST_PX = 55
const JITTER_WINDOW_MS = 1000

function medianOf(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) * 0.5
}

export class GazeStabilizer {
  private readonly euroX: OneEuroFilter
  private readonly euroY: OneEuroFilter
  private readonly bufX: number[] = []
  private readonly bufY: number[] = []

  private outX: number | null = null
  private outY: number | null = null
  private fixationState: FixationState = 'locked'
  private deltas: { atMs: number; dx: number; dy: number }[] = []

  constructor(options?: {
    minCutoffX?: number
    betaX?: number
    minCutoffY?: number
    betaY?: number
  }) {
    this.euroX = new OneEuroFilter({
      minCutoff: options?.minCutoffX ?? GAZE_ONE_EURO_MIN_CUTOFF_HZ,
      beta: options?.betaX ?? GAZE_ONE_EURO_BETA,
      dCutoff: 1.0,
    })
    this.euroY = new OneEuroFilter({
      minCutoff: options?.minCutoffY ?? GAZE_ONE_EURO_MIN_CUTOFF_Y_HZ,
      beta: options?.betaY ?? GAZE_ONE_EURO_BETA_Y,
      dCutoff: 1.0,
    })
  }

  update(atMs: number, rawX: number, rawY: number): StabilizerOutput {
    this.bufX.push(rawX)
    this.bufY.push(rawY)
    if (this.bufX.length > MEDIAN_WINDOW) this.bufX.shift()
    if (this.bufY.length > MEDIAN_WINDOW) this.bufY.shift()

    const mx = medianOf(this.bufX)
    const my = medianOf(this.bufY)
    const ux = this.euroX.filter(atMs, mx)
    const uy = this.euroY.filter(atMs, my)

    if (this.outX === null || this.outY === null) {
      this.outX = ux
      this.outY = uy
      this.fixationState = 'locked'
      return { x: ux, y: uy, fixationState: 'locked' }
    }

    const prevOutX = this.outX
    const prevOutY = this.outY
    const dx = ux - this.outX
    const dy = uy - this.outY
    const dist = Math.hypot(dx, dy)

    if (Math.abs(dx) <= DEADZONE_X_PX && Math.abs(dy) <= DEADZONE_Y_PX) {
      this.outX += dx * DEADZONE_BLEND_ALPHA
      this.outY += dy * DEADZONE_BLEND_ALPHA
      this.fixationState = 'locked'
    } else {
      // Direct pass-through outside the micro-deadzone prevents stalling or sticking near corners.
      this.outX = ux
      this.outY = uy
      this.fixationState = dist <= GLIDE_MAX_DIST_PX ? 'gliding' : 'saccade'
    }

    const stepDx = this.outX - prevOutX
    const stepDy = this.outY - prevOutY
    const cutoffAt = atMs - JITTER_WINDOW_MS
    this.deltas.push({ atMs, dx: stepDx, dy: stepDy })
    while (this.deltas.length > 0 && this.deltas[0]!.atMs < cutoffAt) {
      this.deltas.shift()
    }

    return { x: this.outX, y: this.outY, fixationState: this.fixationState }
  }

  getStats(): StabilityStats {
    if (this.deltas.length === 0) {
      return { fixationState: this.fixationState, jitterXPx: 0, jitterYPx: 0 }
    }
    let sumSqX = 0
    let sumSqY = 0
    for (const d of this.deltas) {
      sumSqX += d.dx * d.dx
      sumSqY += d.dy * d.dy
    }
    return {
      fixationState: this.fixationState,
      jitterXPx: Math.sqrt(sumSqX / this.deltas.length),
      jitterYPx: Math.sqrt(sumSqY / this.deltas.length),
    }
  }

  reset(): void {
    this.euroX.reset()
    this.euroY.reset()
    this.bufX.length = 0
    this.bufY.length = 0
    this.outX = null
    this.outY = null
    this.fixationState = 'locked'
    this.deltas = []
  }
}
