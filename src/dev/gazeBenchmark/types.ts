import type { GazeSkipReason } from '../../attention/gazeDiag.ts'

declare global {
  const __PAGEPAL_GIT_COMMIT__: string | undefined
}

export function getGitCommit(): string {
  return typeof __PAGEPAL_GIT_COMMIT__ === 'string' ? __PAGEPAL_GIT_COMMIT__ : 'unknown'
}

export type ExperimentId = 'E01' | 'E02' | 'E03' | 'E04' | 'E05' | 'E06' | 'E07'

export type GazeBackendId = 'realeye' | 'v5'

export type StepPhase = 'settle' | 'record' | 'movement' | 'settled' | 'return' | 'reading'

export interface NormalizedTarget {
  x: number
  y: number
}

export interface ExperimentStep {
  index: number
  condition: string
  phase: StepPhase
  durationMs: number
  record: boolean
  target: NormalizedTarget | null
  targetParagraphId: string | null
  instruction: string
  movementCue: string | null
  approximateMovement: boolean
}

export interface ExperimentDefinition {
  id: ExperimentId
  title: string
  summary: string
  defaultRepetitions: number
  requiresReadingView: boolean
  usesApproximateMovement: boolean
}

export interface BenchmarkConfigSnapshot {
  gazeSamplesPerDot: number
  gazeSampleGapMs: number
  gazeCheckS: number
  gazeMaxErrorPx: number
  gazeWindowMs: number
  gazeMinSamples: number
  gazeMinHitShare: number
  gazeAgreeShare: number
  gazeOnScreenShare: number
  gazeMarginYPx: number
  gazeSingleColMarginXPx: number
  gazeMultiColMarginXPx: number
  gazeBlinkMaxScore: number
  gazePostBlinkHoldMs: number
  oneEuroMinCutoffHz: number
  oneEuroMinCutoffYHz: number
  oneEuroBeta: number
  oneEuroBetaY: number
  poseBaselineS: number
  headTurnYawDeg: number
  headTiltPitchDeg: number
  poseHoldMs: number
}

export interface BenchmarkMetadata {
  sessionId: string
  backend: GazeBackendId
  backendLabel: string
  calibrationId: string | null
  startedAtIso: string
  gitCommit: string
  userAgent: string
  devicePixelRatio: number
  viewportWidth: number
  viewportHeight: number
  screenWidth: number
  screenHeight: number
  cameraWidth: number | null
  cameraHeight: number | null
  calibrationErrorPx: number | null
  calibrationDurationMs: number | null
  calibrationDotErrorsPx: (number | null)[]
  calibrationSampleCount: number | null
  calibrationPassedPagePalThreshold: boolean | null
  calibrationConfig: Record<string, unknown>
  config: BenchmarkConfigSnapshot
}

export interface FrameRecord {
  sessionId: string
  backend: GazeBackendId
  calibrationId: string | null
  experimentId: ExperimentId
  repetition: number
  trialIndex: number
  condition: string
  phase: StepPhase
  monotonicMs: number
  targetX: number | null
  targetY: number | null
  targetParagraphId: string | null
  rawX: number | null
  rawY: number | null
  filteredX: number | null
  filteredY: number | null
  headYawDeg: number | null
  headPitchDeg: number | null
  headRollDeg: number | null
  headPlaneYawDeg: number | null
  headPlanePitchDeg: number | null
  faceDetected: boolean
  faceBoxX: number | null
  faceBoxY: number | null
  faceBoxW: number | null
  faceBoxH: number | null
  blinkScore: number | null
  headSteady: boolean | null
  rejected: boolean
  rejectionReason: GazeSkipReason | 'missingPrediction'
  instantParagraphId: string | null
  predictedParagraphId: string | null
  cameraWidth: number
  cameraHeight: number
  fps: number
  processingDurationMs: number
}

export interface GazeMetricsSummary {
  totalFrames: number
  validFrames: number
  missingFrames: number
  dataLossPct: number
  rejectionCounts: Record<string, number>
  samplingHz: number
  medianErrorPx: number | null
  p90ErrorPx: number | null
  meanSignedErrorXPx: number | null
  medianAbsErrorXPx: number | null
  meanSignedErrorYPx: number | null
  medianAbsErrorYPx: number | null
  slopeX: number | null
  r2X: number | null
  slopeY: number | null
  r2Y: number | null
  precisionRmsPx: number | null
  recoveryCount: number
  medianRecoveryMs: number | null
  maxRecoveryMs: number | null
  headMovementDegradationPx: number | null
}

export interface ParagraphTrialResult {
  trialIndex: number
  condition: string
  targetParagraphId: string
  totalFrames: number
  availabilityPct: number
  rawCorrectFrames: number
  rawClassification: string | null
  rawOutcome: 'correct' | 'incorrect' | 'missing'
  rawSelectionDelayMs: number | null
  rawCorrectDelayMs: number | null
  processedCorrectFrames: number
  processedClassification: string | null
  processedOutcome: 'correct' | 'incorrect' | 'missing'
  processedSelectionDelayMs: number | null
  processedCorrectDelayMs: number | null
}

export interface ParagraphAccuracySummary {
  totalTrials: number
  rawCorrect: number
  rawIncorrect: number
  rawMissing: number
  rawAccuracyPct: number | null
  processedCorrect: number
  processedIncorrect: number
  processedMissing: number
  processedAccuracyPct: number | null
  trials: ParagraphTrialResult[]
}

export interface ConditionSummary {
  condition: string
  raw: GazeMetricsSummary
  processed: GazeMetricsSummary
}

export interface RunSummary {
  runId: string
  backend: GazeBackendId
  experimentId: ExperimentId
  repetition: number
  startedAtIso: string
  endedAtIso: string
  durationMs: number
  calibrationId: string | null
  calibrationDurationMs: number | null
  readingIntervalSkipped: boolean
  notes: string
  raw: GazeMetricsSummary
  processed: GazeMetricsSummary
  byCondition: ConditionSummary[]
  driftDeltaRawPx: number | null
  driftDeltaProcessedPx: number | null
  paragraphAccuracy: ParagraphAccuracySummary | null
}

export interface BenchmarkRun {
  summary: RunSummary
  frames: FrameRecord[]
}

export interface BenchmarkExport {
  format: 'pagepal-gaze-benchmark'
  version: 1
  exportedAtIso: string
  metadata: BenchmarkMetadata
  summaries: RunSummary[]
  frames: FrameRecord[]
}
