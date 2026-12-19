import type {
  ConditionSummary,
  ExperimentId,
  FrameRecord,
  GazeBackendId,
  GazeMetricsSummary,
  ParagraphAccuracySummary,
  ParagraphTrialResult,
  RunSummary,
} from './types.ts'

export interface SummarizeRunOptions {
  runId: string
  backend?: GazeBackendId
  experimentId: ExperimentId
  repetition: number
  startedAtIso: string
  endedAtIso: string
  calibrationId: string | null
  calibrationDurationMs?: number | null
  readingIntervalSkipped?: boolean
  notes?: string
  baselineRawMedianPx?: number | null
  baselineFilteredMedianPx?: number | null
}

export function isMeasurementFrame(frame: FrameRecord): boolean {
  return frame.phase === 'record' || frame.phase === 'movement' || frame.phase === 'settled'
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null
  if (sorted.length === 1) return sorted[0]!
  const rank = p * (sorted.length - 1)
  const low = Math.floor(rank)
  const high = Math.ceil(rank)
  if (low === high) return sorted[low]!
  const frac = rank - low
  return sorted[low]! * (1 - frac) + sorted[high]! * frac
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return percentile(sorted, 0.5)
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null
  let sum = 0
  for (const v of values) sum += v
  return sum / values.length
}

function modalLabel(labels: readonly (string | null)[]): string | null {
  const counts = new Map<string, number>()
  for (const label of labels) {
    if (label === null) continue
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  let best: string | null = null
  let bestCount = 0
  for (const [label, count] of counts) {
    if (count > bestCount) {
      best = label
      bestCount = count
    }
  }
  return best
}

function linearFit(xs: readonly number[], ys: readonly number[]): { slope: number | null; r2: number | null } {
  if (xs.length < 2 || xs.length !== ys.length) return { slope: null, r2: null }
  const mx = mean(xs)!
  const my = mean(ys)!
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i]! - mx
    const dy = ys[i]! - my
    sxx += dx * dx
    syy += dy * dy
    sxy += dx * dy
  }
  if (sxx <= 1e-6) return { slope: null, r2: null }
  const slope = sxy / sxx
  const r2 = syy <= 1e-6 ? null : (sxy * sxy) / (sxx * syy)
  return { slope, r2 }
}

function computeStreamSummary(
  frames: readonly FrameRecord[],
  stream: 'raw' | 'processed',
  baselineMedianPx: number | null,
): GazeMetricsSummary {
  const totalFrames = frames.length
  const rejectionCounts: Record<string, number> = {}
  const errors: number[] = []
  const signedX: number[] = []
  const absX: number[] = []
  const signedY: number[] = []
  const absY: number[] = []
  const targetXs: number[] = []
  const predXs: number[] = []
  const targetYs: number[] = []
  const predYs: number[] = []
  const recoveryDurationsMs: number[] = []

  // Group frames by trialIndex+condition+phase for sample-to-sample RMS precision and recovery runs.
  let validFrames = 0
  let missingFrames = 0
  let prevTrialKey = ''
  let prevValidPoint: { x: number; y: number } | null = null
  let sqDisplacementsSum = 0
  let displacementPairs = 0
  let dropStartedAt: number | null = null

  for (const frame of frames) {
    const px = stream === 'raw' ? frame.rawX : frame.filteredX
    const py = stream === 'raw' ? frame.rawY : frame.filteredY

    const trialKey = `${frame.condition}:${frame.trialIndex}:${frame.phase}`
    if (trialKey !== prevTrialKey) {
      prevTrialKey = trialKey
      prevValidPoint = null
      dropStartedAt = null
    }

    if (frame.rejected || px === null || py === null || !Number.isFinite(px) || !Number.isFinite(py)) {
      missingFrames++
      const reason = frame.rejected ? frame.rejectionReason : 'missingPrediction'
      rejectionCounts[reason] = (rejectionCounts[reason] ?? 0) + 1
      prevValidPoint = null
      if (dropStartedAt === null) dropStartedAt = frame.monotonicMs
      continue
    }

    validFrames++
    if (dropStartedAt !== null) {
      const recoveryMs = frame.monotonicMs - dropStartedAt
      if (recoveryMs >= 0) recoveryDurationsMs.push(recoveryMs)
      dropStartedAt = null
    }

    if (prevValidPoint !== null) {
      const dx = px - prevValidPoint.x
      const dy = py - prevValidPoint.y
      sqDisplacementsSum += dx * dx + dy * dy
      displacementPairs++
    }
    prevValidPoint = { x: px, y: py }

    if (frame.targetX !== null && frame.targetY !== null) {
      const ex = px - frame.targetX
      const ey = py - frame.targetY
      errors.push(Math.hypot(ex, ey))
      signedX.push(ex)
      absX.push(Math.abs(ex))
      signedY.push(ey)
      absY.push(Math.abs(ey))
      targetXs.push(frame.targetX)
      predXs.push(px)
      targetYs.push(frame.targetY)
      predYs.push(py)
    }
  }

  const sortedErrors = [...errors].sort((a, b) => a - b)
  const medianErrorPx = percentile(sortedErrors, 0.5)
  const p90ErrorPx = percentile(sortedErrors, 0.9)
  const fitX = linearFit(targetXs, predXs)
  const fitY = linearFit(targetYs, predYs)

  let samplingHz = 0
  if (frames.length >= 2) {
    const spanS = (frames[frames.length - 1]!.monotonicMs - frames[0]!.monotonicMs) / 1000
    if (spanS > 0) samplingHz = validFrames / spanS
  }

  const sortedRecovery = [...recoveryDurationsMs].sort((a, b) => a - b)

  return {
    totalFrames,
    validFrames,
    missingFrames,
    dataLossPct: totalFrames > 0 ? (missingFrames / totalFrames) * 100 : 0,
    rejectionCounts,
    samplingHz,
    medianErrorPx,
    p90ErrorPx,
    meanSignedErrorXPx: mean(signedX),
    medianAbsErrorXPx: median(absX),
    meanSignedErrorYPx: mean(signedY),
    medianAbsErrorYPx: median(absY),
    slopeX: fitX.slope,
    r2X: fitX.r2,
    slopeY: fitY.slope,
    r2Y: fitY.r2,
    precisionRmsPx: displacementPairs > 0 ? Math.sqrt(sqDisplacementsSum / displacementPairs) : null,
    recoveryCount: sortedRecovery.length,
    medianRecoveryMs: percentile(sortedRecovery, 0.5),
    maxRecoveryMs: sortedRecovery.length > 0 ? sortedRecovery[sortedRecovery.length - 1]! : null,
    headMovementDegradationPx:
      medianErrorPx !== null && baselineMedianPx !== null ? medianErrorPx - baselineMedianPx : null,
  }
}

function summarizeParagraphTrials(frames: readonly FrameRecord[]): ParagraphAccuracySummary | null {
  const byTrial = new Map<string, FrameRecord[]>()
  for (const frame of frames) {
    if (frame.targetParagraphId === null) continue
    const key = `${frame.condition}:${frame.trialIndex}:${frame.targetParagraphId}`
    const bucket = byTrial.get(key)
    if (bucket) bucket.push(frame)
    else byTrial.set(key, [frame])
  }
  if (byTrial.size === 0) return null

  const trials: ParagraphTrialResult[] = []
  let rawCorrect = 0
  let rawIncorrect = 0
  let rawMissing = 0
  let processedCorrect = 0
  let processedIncorrect = 0
  let processedMissing = 0

  for (const trialFrames of byTrial.values()) {
    const first = trialFrames[0]!
    const targetId = first.targetParagraphId!
    const startMs = first.monotonicMs
    const validFramesCount = trialFrames.filter((f) => !f.rejected).length
    const rawLabels = trialFrames.map((f) => (!f.rejected ? f.instantParagraphId : null))
    const processedLabels = trialFrames.map((f) => (!f.rejected ? f.predictedParagraphId : null))
    const rawClass = modalLabel(rawLabels)
    const processedClass = modalLabel(processedLabels)
    const rawOutcome = rawClass === null ? 'missing' : rawClass === targetId ? 'correct' : 'incorrect'
    const processedOutcome =
      processedClass === null ? 'missing' : processedClass === targetId ? 'correct' : 'incorrect'

    const firstRawAnyIdx = rawLabels.findIndex((id) => id !== null)
    const firstRawOkIdx = rawLabels.findIndex((id) => id === targetId)
    const firstProcAnyIdx = processedLabels.findIndex((id) => id !== null)
    const firstProcOkIdx = processedLabels.findIndex((id) => id === targetId)

    if (rawOutcome === 'correct') rawCorrect++
    else if (rawOutcome === 'incorrect') rawIncorrect++
    else rawMissing++

    if (processedOutcome === 'correct') processedCorrect++
    else if (processedOutcome === 'incorrect') processedIncorrect++
    else processedMissing++

    trials.push({
      trialIndex: first.trialIndex,
      condition: first.condition,
      targetParagraphId: targetId,
      totalFrames: trialFrames.length,
      availabilityPct: trialFrames.length > 0 ? (validFramesCount / trialFrames.length) * 100 : 0,
      rawCorrectFrames: rawLabels.filter((id) => id === targetId).length,
      rawClassification: rawClass,
      rawOutcome,
      rawSelectionDelayMs: firstRawAnyIdx >= 0 ? trialFrames[firstRawAnyIdx]!.monotonicMs - startMs : null,
      rawCorrectDelayMs: firstRawOkIdx >= 0 ? trialFrames[firstRawOkIdx]!.monotonicMs - startMs : null,
      processedCorrectFrames: processedLabels.filter((id) => id === targetId).length,
      processedClassification: processedClass,
      processedOutcome,
      processedSelectionDelayMs: firstProcAnyIdx >= 0 ? trialFrames[firstProcAnyIdx]!.monotonicMs - startMs : null,
      processedCorrectDelayMs: firstProcOkIdx >= 0 ? trialFrames[firstProcOkIdx]!.monotonicMs - startMs : null,
    })
  }

  return {
    totalTrials: trials.length,
    rawCorrect,
    rawIncorrect,
    rawMissing,
    rawAccuracyPct: trials.length > 0 ? (rawCorrect / trials.length) * 100 : null,
    processedCorrect,
    processedIncorrect,
    processedMissing,
    processedAccuracyPct: trials.length > 0 ? (processedCorrect / trials.length) * 100 : null,
    trials,
  }
}

export function summarizeRun(allFrames: readonly FrameRecord[], options: SummarizeRunOptions): RunSummary {
  const frames = allFrames.filter(isMeasurementFrame)
  const baselineRaw = options.baselineRawMedianPx ?? null
  const baselineProcessed = options.baselineFilteredMedianPx ?? null

  const raw = computeStreamSummary(frames, 'raw', baselineRaw)
  const processed = computeStreamSummary(frames, 'processed', baselineProcessed)

  const byConditionMap = new Map<string, FrameRecord[]>()
  for (const frame of frames) {
    const condKey =
      options.experimentId === 'E03' || options.experimentId === 'E04' || options.experimentId === 'E05'
        ? `${frame.condition}:${frame.phase}`
        : frame.condition
    const list = byConditionMap.get(condKey)
    if (list) list.push(frame)
    else byConditionMap.set(condKey, [frame])
  }

  const byCondition: ConditionSummary[] = []
  for (const [condition, condFrames] of byConditionMap) {
    byCondition.push({
      condition,
      raw: computeStreamSummary(condFrames, 'raw', baselineRaw),
      processed: computeStreamSummary(condFrames, 'processed', baselineProcessed),
    })
  }

  let driftDeltaRawPx: number | null = null
  let driftDeltaProcessedPx: number | null = null
  if (options.experimentId === 'E06') {
    const pre = byCondition.find((c) => c.condition === 'pre_drift')
    const post = byCondition.find((c) => c.condition === 'post_drift')
    if (
      pre?.raw.medianErrorPx !== null &&
      pre?.raw.medianErrorPx !== undefined &&
      post?.raw.medianErrorPx !== null &&
      post?.raw.medianErrorPx !== undefined
    ) {
      driftDeltaRawPx = post.raw.medianErrorPx - pre.raw.medianErrorPx
    }
    if (
      pre?.processed.medianErrorPx !== null &&
      pre?.processed.medianErrorPx !== undefined &&
      post?.processed.medianErrorPx !== null &&
      post?.processed.medianErrorPx !== undefined
    ) {
      driftDeltaProcessedPx = post.processed.medianErrorPx - pre.processed.medianErrorPx
    }
  }

  const durationMs =
    allFrames.length >= 2 ? allFrames[allFrames.length - 1]!.monotonicMs - allFrames[0]!.monotonicMs : 0

  return {
    runId: options.runId,
    backend: options.backend ?? 'realeye',
    experimentId: options.experimentId,
    repetition: options.repetition,
    startedAtIso: options.startedAtIso,
    endedAtIso: options.endedAtIso,
    durationMs,
    calibrationId: options.calibrationId,
    calibrationDurationMs: options.calibrationDurationMs ?? null,
    readingIntervalSkipped: options.readingIntervalSkipped ?? false,
    notes: options.notes ?? '',
    raw,
    processed,
    byCondition,
    driftDeltaRawPx,
    driftDeltaProcessedPx,
    paragraphAccuracy: options.experimentId === 'E07' ? summarizeParagraphTrials(frames) : null,
  }
}
