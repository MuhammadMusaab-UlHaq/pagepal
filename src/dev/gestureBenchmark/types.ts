export type GestureId = 'G01' | 'G02' | 'G03' | 'G04'

export type GestureCommand = 'swipe_left' | 'swipe_right' | 'thumbs_up' | 'thumbs_down'

export type BenchmarkProtocolId = 'G01_G04_ALL' | GestureId | 'G05' | 'G06' | 'G07'

export type TrialCondition =
  | 'normal'
  | 'lean_forward_back'
  | 'natural_head_move'
  | 'varied_hand_distance'

export type TrialPhase = 'idle' | 'reset' | 'prep' | 'execute' | 'reading' | 'incidental'

export interface GestureDefinition {
  id: GestureId
  name: string
  expectedCommand: GestureCommand
  instruction: string
}

export interface GuidedTrialPlan {
  trialIndex: number
  gestureId: GestureId
  expectedCommand: GestureCommand
  condition: TrialCondition
  instruction: string
}

export interface IncidentalPrompt {
  id: string
  label: string
  durationMs: number
}

export interface HandTelemetrySample {
  at: number
  count: number
  status: string
  handX: number | null
  handY: number | null
  palmOpen: boolean
  thumbCandidate: 'up' | 'down' | null
  progress: number
  delayMs: number
  actualHz: number | null
  staleDropped: boolean
}

export interface RecognizedCommandEvent {
  at: number
  command: GestureCommand
  delayMs: number
  source: 'swipe' | 'thumb'
}

export type TrialOutcome = 'correct' | 'incorrect' | 'missed' | 'invalid'

export type InvalidReason = 'unverified_reset' | 'premature_command' | null

export interface GuidedTrialResult {
  protocolId: BenchmarkProtocolId
  trialIndex: number
  gestureId: GestureId
  expectedCommand: GestureCommand
  condition: TrialCondition
  executeStartedAt: number
  executeEndedAt: number
  resetVerified: boolean
  outcome: TrialOutcome
  invalidReason: InvalidReason
  firstCommand: GestureCommand | null
  commands: RecognizedCommandEvent[]
  wrongDirection: boolean
  duplicateCount: number
  instructionToRecognitionMs: number | null
  onsetToRecognitionMs: number | null
}

export interface FalsePositiveEvent {
  at: number
  elapsedMs: number
  command: GestureCommand
  activePrompt: string | null
  pose: string
}

export interface FalsePositiveRunResult {
  protocolId: 'G05' | 'G06'
  plannedDurationMs: number
  actualDurationMs: number
  completed: boolean
  unintendedCount: number
  events: FalsePositiveEvent[]
}

export interface GestureSummaryRow {
  gestureId: GestureId
  name: string
  attempts: number
  validAttempts: number
  correct: number
  incorrect: number
  missed: number
  invalid: number
  unverifiedResetCount: number
  prematureCount: number
  wrongDirectionCount: number
  duplicateCount: number
  accuracyPct: number | null
  medianInstructionLatencyMs: number | null
  medianOnsetLatencyMs: number | null
  p90OnsetLatencyMs: number | null
}

export interface PerformanceSummary {
  sampleCount: number
  staleDroppedCount: number
  medianDelayMs: number | null
  p90DelayMs: number | null
  medianActualHz: number | null
  minActualHz: number | null
}

export type AcceptanceStatus = 'pass' | 'fail' | 'pending'

export interface AcceptanceCheck {
  id: string
  label: string
  target: string
  measured: string
  status: AcceptanceStatus
}

export interface GestureBenchmarkSummary {
  perGesture: GestureSummaryRow[]
  totalGuidedAttempts: number
  totalGuidedCorrect: number
  totalWrongDirection: number
  totalDuplicates: number
  naturalMovement: {
    attempts: number
    validAttempts: number
    correct: number
    incorrect: number
    missed: number
    invalid: number
    wrongDirectionCount: number
    duplicateCount: number
    accuracyPct: number | null
    medianOnsetLatencyMs: number | null
  }
  falsePositive: {
    g05Completed: boolean
    g05DurationS: number
    g05Count: number
    g06Completed: boolean
    g06DurationS: number
    g06Count: number
    totalUnintended: number
  }
  performance: PerformanceSummary
  acceptance: AcceptanceCheck[]
}

export interface GestureBenchmarkConfigSnapshot {
  sampleRatesHz: { normal: number; low: number }
  frameWidthPx: number
  swipe: {
    staleMs: number
    poseGapMs: number
    swipeWindowMs: number
    swipeDistanceNorm: number
    returnCooldownMs: number
    settledDistanceNorm: number
    minFingerGap: number
  }
  thumbs: {
    holdMs: number
    maxReturnDistanceNorm: number
  }
  protocolTimingMs: {
    resetMinMs: number
    prepMs: number
    executeMs: number
    postRecognitionHoldMs: number
    falsePositiveDurationMs: number
  }
}

export interface GestureBenchmarkMetadata {
  sessionId: string
  exportedAtIso: string
  gitCommit: string
  userAgent: string
  viewportWidth: number
  viewportHeight: number
  config: GestureBenchmarkConfigSnapshot
}

export interface GestureBenchmarkExport {
  format: 'pagepal-gesture-benchmark'
  version: 1
  metadata: GestureBenchmarkMetadata
  summary: GestureBenchmarkSummary
  guidedTrials: GuidedTrialResult[]
  naturalMovementTrials: GuidedTrialResult[]
  falsePositiveRuns: FalsePositiveRunResult[]
}
