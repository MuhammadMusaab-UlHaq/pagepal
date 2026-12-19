import { getGitCommit } from '../gazeBenchmark/types.ts'
import { EXECUTE_MS, FALSE_POSITIVE_DURATION_MS, POST_RECOG_HOLD_MS, PREP_MS, RESET_MIN_MS } from './protocols.ts'
import type {
  FalsePositiveRunResult,
  GestureBenchmarkConfigSnapshot,
  GestureBenchmarkExport,
  GestureBenchmarkSummary,
  GuidedTrialResult,
} from './types.ts'

export function snapshotGestureConfig(): GestureBenchmarkConfigSnapshot {
  return {
    sampleRatesHz: { normal: 12, low: 10 },
    frameWidthPx: 480,
    swipe: {
      staleMs: 200,
      poseGapMs: 320,
      swipeWindowMs: 450,
      swipeDistanceNorm: 0.15,
      returnCooldownMs: 650,
      settledDistanceNorm: 0.045,
      minFingerGap: 0.43,
    },
    thumbs: {
      holdMs: 550,
      maxReturnDistanceNorm: 0.19,
    },
    protocolTimingMs: {
      resetMinMs: RESET_MIN_MS,
      prepMs: PREP_MS,
      executeMs: EXECUTE_MS,
      postRecognitionHoldMs: POST_RECOG_HOLD_MS,
      falsePositiveDurationMs: FALSE_POSITIVE_DURATION_MS,
    },
  }
}

export function buildGestureBenchmarkExport(args: {
  sessionId: string
  summary: GestureBenchmarkSummary
  guidedTrials: readonly GuidedTrialResult[]
  naturalMovementTrials: readonly GuidedTrialResult[]
  falsePositiveRuns: readonly FalsePositiveRunResult[]
}): GestureBenchmarkExport {
  return {
    format: 'pagepal-gesture-benchmark',
    version: 1,
    metadata: {
      sessionId: args.sessionId,
      exportedAtIso: new Date().toISOString(),
      gitCommit: getGitCommit(),
      userAgent: typeof navigator === 'undefined' ? 'node' : navigator.userAgent,
      viewportWidth: typeof window === 'undefined' ? 0 : window.innerWidth,
      viewportHeight: typeof window === 'undefined' ? 0 : window.innerHeight,
      config: snapshotGestureConfig(),
    },
    summary: args.summary,
    guidedTrials: [...args.guidedTrials],
    naturalMovementTrials: [...args.naturalMovementTrials],
    falsePositiveRuns: [...args.falsePositiveRuns],
  }
}
