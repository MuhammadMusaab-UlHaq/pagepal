// One Euro (1€) low-pass filter (Casiez et al., CHI 2012) intended for normalized [0..1] gaze coordinates.
// Smooths fixation jitter without Kalman saccade overshoot, caps dt across blink gaps so reopening frames
// never spike alpha, and uses a small sliding median pre-filter to reject 1-frame spikes without overshoot.

export interface OneEuroOptions {
  minCutoff?: number // Hz at zero speed; lower smooths steady fixations more
  beta?: number // speed coefficient (in coordinate units/s); higher reduces lag on saccades
  dCutoff?: number // Hz for smoothing the speed derivative
}

export interface OneEuro2DOptions extends OneEuroOptions {
  minCutoffY?: number
  betaY?: number
  medianWindow?: number // odd spike pre-filter length (3 rejects 1-frame spikes)
}

// Cap dt across blink or head-motion gaps so the first frame back doesn't get excessive low-pass weight.
const MAX_DT_S = 0.1

export class OneEuroFilter {
  private readonly minCutoff: number
  private readonly beta: number
  private readonly dCutoff: number
  private lastAtMs: number | null = null
  private lastValue = 0
  private lastDerivative = 0

  constructor({ minCutoff = 0.6, beta = 0.4, dCutoff = 1.0 }: OneEuroOptions = {}) {
    this.minCutoff = minCutoff
    this.beta = beta
    this.dCutoff = dCutoff
  }

  filter(atMs: number, value: number): number {
    if (this.lastAtMs === null) {
      this.lastAtMs = atMs
      this.lastValue = value
      this.lastDerivative = 0
      return value
    }
    const dt = Math.min(MAX_DT_S, Math.max((atMs - this.lastAtMs) / 1000, 1e-3))
    this.lastAtMs = atMs
    const rawDerivative = (value - this.lastValue) / dt
    const filteredDerivative = lowPass(rawDerivative, this.lastDerivative, smoothingAlpha(dt, this.dCutoff))
    this.lastDerivative = filteredDerivative
    const cutoff = this.minCutoff + this.beta * Math.abs(filteredDerivative)
    const next = lowPass(value, this.lastValue, smoothingAlpha(dt, cutoff))
    this.lastValue = next
    return next
  }

  reset(): void {
    this.lastAtMs = null
    this.lastValue = 0
    this.lastDerivative = 0
  }
}

export class OneEuroFilter2D {
  private readonly filterX: OneEuroFilter
  private readonly filterY: OneEuroFilter
  private readonly medianWindow: number
  private readonly ringX: number[] = []
  private readonly ringY: number[] = []

  constructor(options: OneEuro2DOptions = {}) {
    this.filterX = new OneEuroFilter(options)
    this.filterY = new OneEuroFilter({
      minCutoff: options.minCutoffY ?? options.minCutoff,
      beta: options.betaY ?? options.beta,
      dCutoff: options.dCutoff,
    })
    this.medianWindow = Math.max(1, Math.round(options.medianWindow ?? 3))
  }

  filter(atMs: number, x: number, y: number): { x: number; y: number } {
    let sx = x
    let sy = y
    if (this.medianWindow > 1) {
      this.ringX.push(x)
      this.ringY.push(y)
      if (this.ringX.length > this.medianWindow) {
        this.ringX.shift()
        this.ringY.shift()
      }
      sx = medianOf(this.ringX)
      sy = medianOf(this.ringY)
    }
    return { x: this.filterX.filter(atMs, sx), y: this.filterY.filter(atMs, sy) }
  }

  /** Flushes stale pre-blink median samples while keeping the smoothed gaze position anchored across a blink. */
  clearWindow(): void {
    this.ringX.length = 0
    this.ringY.length = 0
  }

  reset(): void {
    this.filterX.reset()
    this.filterY.reset()
    this.ringX.length = 0
    this.ringY.length = 0
  }
}

function medianOf(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) * 0.5
}

function smoothingAlpha(dt: number, cutoffHz: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz)
  return 1 / (1 + tau / dt)
}

function lowPass(value: number, prev: number, alpha: number): number {
  return alpha * value + (1 - alpha) * prev
}
