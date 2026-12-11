// Blink and rapid head-motion guard for live gaze frames.
// Relies on ARKit eyeBlink blendshape score + onset spike + post-blink holdover so natural downward gaze
// (which narrows eyelid aperture slightly) isn't rejected while closing/reopening blink frames are skipped.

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
    this.postBlinkHoldMs = options.postBlinkHoldMs ?? 250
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
