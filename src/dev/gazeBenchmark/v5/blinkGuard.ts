// Blink and rapid head-motion guard for live gaze frames.
// Relies strictly on ARKit eyeBlink blendshape score + onset spike + short post-blink holdover
// so downward gaze on laptop/keyboard webcams (which naturally narrows eyelid aperture) never triggers false skips.

export type BlinkGuardReason = 'ok' | 'blink' | 'postBlink' | 'headMotion'

export interface BlinkGuardMetrics {
  blinkScore: number
  headSteady: boolean
}

export interface BlinkGuardOptions {
  blinkThreshold?: number
  blinkSpikeDelta?: number
  postBlinkHoldMs?: number
}

export class BlinkGuard {
  private readonly blinkThreshold: number
  private readonly blinkSpikeDelta: number
  private readonly postBlinkHoldMs: number

  private prevBlinkScore: number | null = null
  private holdUntilMs = 0

  constructor(options: BlinkGuardOptions = {}) {
    this.blinkThreshold = options.blinkThreshold ?? 0.5
    this.blinkSpikeDelta = options.blinkSpikeDelta ?? 0.22
    this.postBlinkHoldMs = options.postBlinkHoldMs ?? 80
  }

  check(atMs: number, metrics: BlinkGuardMetrics): BlinkGuardReason {
    const spike =
      this.prevBlinkScore !== null && metrics.blinkScore - this.prevBlinkScore > this.blinkSpikeDelta
    const isBlink = metrics.blinkScore > this.blinkThreshold || spike
    this.prevBlinkScore = metrics.blinkScore

    if (isBlink) {
      this.holdUntilMs = atMs + this.postBlinkHoldMs
      return 'blink'
    }
    if (atMs < this.holdUntilMs) return 'postBlink'
    if (!metrics.headSteady) return 'headMotion'
    return 'ok'
  }

  reset(): void {
    this.prevBlinkScore = null
    this.holdUntilMs = 0
  }
}
