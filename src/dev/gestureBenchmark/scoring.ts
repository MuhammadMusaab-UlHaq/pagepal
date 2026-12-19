import { POSE_GAP_MS } from '../../attention/handIntent.ts'
import type { HandFrameTelemetry } from '../../attention/handTracking.ts'
import { ALL_GESTURE_IDS, GESTURE_DEFINITIONS, GUIDED_REPS_PER_GESTURE } from './protocols.ts'
import type {
  AcceptanceCheck,
  FalsePositiveRunResult,
  GestureBenchmarkSummary,
  GestureCommand,
  GestureSummaryRow,
  GuidedTrialPlan,
  GuidedTrialResult,
  HandTelemetrySample,
  BenchmarkProtocolId,
  RecognizedCommandEvent,
} from './types.ts'

const SWIPE_LOOKBACK_MS = 470
const SWIPE_FALLBACK_MS = 320
const THUMB_LOOKBACK_MS = 1200
const MIN_SWIPE_STEP_X = 0.008
const PREMATURE_ONSET_TOLERANCE_MS = 50

export function commandFromTelemetry(frame: HandFrameTelemetry): {
  command: GestureCommand
  source: 'swipe' | 'thumb'
} | null {
  if (frame.swipeCommand) {
    return {
      command: frame.swipeCommand.turn === 1 ? 'swipe_left' : 'swipe_right',
      source: 'swipe',
    }
  }
  if (frame.thumbCommand === 'up') return { command: 'thumbs_up', source: 'thumb' }
  if (frame.thumbCommand === 'down') return { command: 'thumbs_down', source: 'thumb' }
  return null
}

/**
 * Estimates when the recognized gesture physically began inside `samples`, distinct from when
 * the visual instruction started. Returns null when insufficient hand telemetry is available.
 */
export function estimateGestureOnsetMs(
  samples: readonly HandTelemetrySample[],
  recognizedAt: number,
  command: GestureCommand,
): number | null {
  if (command === 'thumbs_up' || command === 'thumbs_down') {
    const sign = command === 'thumbs_up' ? 'up' : 'down'
    const minAt = recognizedAt - THUMB_LOOKBACK_MS
    let earliest: number | null = null
    let lastMatchAt = recognizedAt

    for (let i = samples.length - 1; i >= 0; i--) {
      const s = samples[i]!
      if (s.at > recognizedAt) continue
      if (s.at < minAt) break
      if (s.thumbCandidate === sign) {
        if (earliest !== null && lastMatchAt - s.at > POSE_GAP_MS) break
        earliest = s.at
        lastMatchAt = s.at
      } else if (earliest !== null && s.count > 0) {
        break
      }
    }
    return earliest
  }

  // Swipe onset: trace back through consecutive open-palm frames moving in the recognized direction.
  const dir = command === 'swipe_left' ? -1 : 1
  const minAt = recognizedAt - SWIPE_LOOKBACK_MS
  const openSamples = samples.filter(
    (s) => s.at <= recognizedAt && s.at >= minAt && s.palmOpen && s.handX !== null,
  )
  if (openSamples.length === 0) return null
  if (openSamples.length === 1) return openSamples[0]!.at

  let idx = openSamples.length - 1
  let onsetAt = openSamples[idx]!.at

  while (idx > 0) {
    const cur = openSamples[idx]!
    const prev = openSamples[idx - 1]!
    if (cur.at - prev.at > POSE_GAP_MS) break
    const step = (cur.handX! - prev.handX!) * dir
    if (step >= MIN_SWIPE_STEP_X) {
      onsetAt = prev.at
      idx--
      continue
    }
    const prev2 = idx >= 2 ? openSamples[idx - 2]! : null
    if (
      prev2 &&
      prev.at - prev2.at <= POSE_GAP_MS &&
      step > -MIN_SWIPE_STEP_X &&
      (prev.handX! - prev2.handX!) * dir >= MIN_SWIPE_STEP_X
    ) {
      onsetAt = prev2.at
      idx -= 2
      continue
    }
    break
  }

  if (onsetAt === openSamples[openSamples.length - 1]!.at) {
    const fallback = openSamples.find((s) => recognizedAt - s.at <= SWIPE_FALLBACK_MS)
    return fallback?.at ?? onsetAt
  }
  return onsetAt
}

export function scoreGuidedTrial(
  protocolId: BenchmarkProtocolId,
  plan: GuidedTrialPlan,
  executeStartedAt: number,
  executeEndedAt: number,
  events: readonly RecognizedCommandEvent[],
  samples: readonly HandTelemetrySample[],
  resetVerified: boolean,
  prepCommandSeen = false,
): GuidedTrialResult {
  const first = events[0] ?? null
  const isSwipeTrial = plan.expectedCommand === 'swipe_left' || plan.expectedCommand === 'swipe_right'
  const wrongDirection = isSwipeTrial
    ? events.some(
        (e) =>
          (e.command === 'swipe_left' || e.command === 'swipe_right') &&
          e.command !== plan.expectedCommand,
      )
    : false
  const onsetAt = first ? estimateGestureOnsetMs(samples, first.at, first.command) : null
  const instructionToRecognitionMs = first ? Math.round(first.at - executeStartedAt) : null
  const onsetToRecognitionMs =
    first && onsetAt !== null ? Math.max(0, Math.round(first.at - onsetAt)) : null
  const premature =
    prepCommandSeen ||
    events.some((e) => e.at < executeStartedAt) ||
    (first !== null && onsetAt !== null && onsetAt < executeStartedAt - PREMATURE_ONSET_TOLERANCE_MS)

  let outcome: GuidedTrialResult['outcome']
  let invalidReason: GuidedTrialResult['invalidReason'] = null
  if (!resetVerified) {
    outcome = 'invalid'
    invalidReason = 'unverified_reset'
  } else if (premature) {
    outcome = 'invalid'
    invalidReason = 'premature_command'
  } else if (!first) {
    outcome = 'missed'
  } else {
    outcome = first.command === plan.expectedCommand ? 'correct' : 'incorrect'
  }

  return {
    protocolId,
    trialIndex: plan.trialIndex,
    gestureId: plan.gestureId,
    expectedCommand: plan.expectedCommand,
    condition: plan.condition,
    executeStartedAt,
    executeEndedAt,
    resetVerified,
    outcome,
    invalidReason,
    firstCommand: first?.command ?? null,
    commands: [...events],
    wrongDirection,
    duplicateCount: Math.max(0, events.length - 1),
    instructionToRecognitionMs,
    onsetToRecognitionMs,
  }
}

export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]!
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export function summarizeBenchmark(
  guidedTrials: readonly GuidedTrialResult[],
  naturalTrials: readonly GuidedTrialResult[],
  fpRuns: readonly FalsePositiveRunResult[],
  perfSamples: readonly { delayMs: number; actualHz: number | null }[],
  staleDroppedCount: number,
): GestureBenchmarkSummary {
  const perGesture: GestureSummaryRow[] = ALL_GESTURE_IDS.map((gestureId) => {
    const rows = guidedTrials.filter((t) => t.gestureId === gestureId)
    const correct = rows.filter((t) => t.outcome === 'correct').length
    const incorrect = rows.filter((t) => t.outcome === 'incorrect').length
    const missed = rows.filter((t) => t.outcome === 'missed').length
    const invalid = rows.filter((t) => t.outcome === 'invalid').length
    const validAttempts = rows.length - invalid
    const unverifiedResetCount = rows.filter((t) => t.invalidReason === 'unverified_reset').length
    const prematureCount = rows.filter((t) => t.invalidReason === 'premature_command').length
    const wrongDirectionCount = rows.filter((t) => t.wrongDirection).length
    const duplicateCount = rows.reduce((sum, t) => sum + t.duplicateCount, 0)
    const correctInst = rows
      .filter((t) => t.outcome === 'correct' && t.instructionToRecognitionMs !== null)
      .map((t) => t.instructionToRecognitionMs!)
    const correctOnset = rows
      .filter((t) => t.outcome === 'correct' && t.onsetToRecognitionMs !== null)
      .map((t) => t.onsetToRecognitionMs!)

    return {
      gestureId,
      name: GESTURE_DEFINITIONS[gestureId].name,
      attempts: rows.length,
      validAttempts,
      correct,
      incorrect,
      missed,
      invalid,
      unverifiedResetCount,
      prematureCount,
      wrongDirectionCount,
      duplicateCount,
      accuracyPct: validAttempts > 0 ? Math.round((1000 * correct) / validAttempts) / 10 : null,
      medianInstructionLatencyMs: median(correctInst),
      medianOnsetLatencyMs: median(correctOnset),
      p90OnsetLatencyMs: percentile(correctOnset, 90),
    }
  })

  const totalGuidedAttempts = guidedTrials.length
  const totalGuidedCorrect = guidedTrials.filter((t) => t.outcome === 'correct').length
  const allDeliberate = [...guidedTrials, ...naturalTrials]
  const totalWrongDirection = allDeliberate.filter((t) => t.wrongDirection).length
  const totalDuplicates = allDeliberate.reduce((sum, t) => sum + t.duplicateCount, 0)

  const natInvalid = naturalTrials.filter((t) => t.outcome === 'invalid').length
  const natValidAttempts = naturalTrials.length - natInvalid
  const natCorrect = naturalTrials.filter((t) => t.outcome === 'correct').length
  const natOnset = naturalTrials
    .filter((t) => t.outcome === 'correct' && t.onsetToRecognitionMs !== null)
    .map((t) => t.onsetToRecognitionMs!)

  const g05Runs = fpRuns.filter((r) => r.protocolId === 'G05' && r.completed)
  const g06Runs = fpRuns.filter((r) => r.protocolId === 'G06' && r.completed)
  const latestG05 = g05Runs[g05Runs.length - 1]
  const latestG06 = g06Runs[g06Runs.length - 1]
  const g05Count = latestG05?.unintendedCount ?? 0
  const g06Count = latestG06?.unintendedCount ?? 0

  const delays = perfSamples.map((s) => s.delayMs)
  const hzValues = perfSamples.map((s) => s.actualHz).filter((v): v is number => v !== null)
  const medianDelayMs = median(delays)
  const p90DelayMs = percentile(delays, 90)
  const medianActualHz = median(hzValues)
  const minActualHz = hzValues.length > 0 ? Math.min(...hzValues) : null

  const swipeOnsets = guidedTrials
    .filter(
      (t) =>
        (t.gestureId === 'G01' || t.gestureId === 'G02') &&
        t.outcome === 'correct' &&
        t.onsetToRecognitionMs !== null,
    )
    .map((t) => t.onsetToRecognitionMs!)
  const thumbOnsets = guidedTrials
    .filter(
      (t) =>
        (t.gestureId === 'G03' || t.gestureId === 'G04') &&
        t.outcome === 'correct' &&
        t.onsetToRecognitionMs !== null,
    )
    .map((t) => t.onsetToRecognitionMs!)
  const medianSwipeOnset = median(swipeOnsets)
  const medianThumbOnset = median(thumbOnsets)

  const allFourComplete = perGesture.every((row) => row.validAttempts >= GUIDED_REPS_PER_GESTURE)
  const allNineOfTen =
    allFourComplete && perGesture.every((row) => row.accuracyPct !== null && row.accuracyPct >= 90)
  const bothFpComplete = Boolean(latestG05 && latestG06)

  const acceptance: AcceptanceCheck[] = [
    {
      id: 'per_gesture_accuracy',
      label: 'Guided recognition accuracy (G01–G04)',
      target: '>= 9/10 (90%) per gesture',
      measured:
        perGesture.some((r) => r.attempts > 0)
          ? perGesture
              .map((r) => `${r.gestureId}: ${r.correct}/${r.validAttempts}${r.invalid > 0 ? ` (inv:${r.invalid})` : ''}`)
              .join(', ')
          : 'No completed trials',
      status: allFourComplete ? (allNineOfTen ? 'pass' : 'fail') : 'pending',
    },
    {
      id: 'wrong_direction',
      label: 'Wrong-direction navigation commands',
      target: '0',
      measured: allDeliberate.length > 0 ? String(totalWrongDirection) : 'No trials',
      status: allDeliberate.length > 0 ? (totalWrongDirection === 0 ? 'pass' : 'fail') : 'pending',
    },
    {
      id: 'duplicates',
      label: 'Duplicate commands during deliberate attempts',
      target: '0',
      measured: allDeliberate.length > 0 ? String(totalDuplicates) : 'No trials',
      status: allDeliberate.length > 0 ? (totalDuplicates === 0 ? 'pass' : 'fail') : 'pending',
    },
    {
      id: 'false_positives',
      label: 'Unintended commands in 2-minute screening (G05 + G06)',
      target: '0',
      measured: bothFpComplete
        ? `${g05Count + g06Count} (G05: ${g05Count}, G06: ${g06Count})`
        : `Incomplete (G05: ${latestG05 ? 'done' : 'pending'}, G06: ${latestG06 ? 'done' : 'pending'})`,
      status: bothFpComplete ? (g05Count + g06Count === 0 ? 'pass' : 'fail') : 'pending',
    },
    {
      id: 'swipe_latency',
      label: 'Median swipe onset-to-recognition latency',
      target: '< 600 ms',
      measured: medianSwipeOnset !== null ? `${Math.round(medianSwipeOnset)} ms` : 'Unavailable',
      status: medianSwipeOnset !== null ? (medianSwipeOnset < 600 ? 'pass' : 'fail') : 'pending',
    },
    {
      id: 'thumb_latency',
      label: 'Median thumbs onset-to-recognition latency (incl. hold)',
      target: '< 900 ms',
      measured: medianThumbOnset !== null ? `${Math.round(medianThumbOnset)} ms` : 'Unavailable',
      status: medianThumbOnset !== null ? (medianThumbOnset < 900 ? 'pass' : 'fail') : 'pending',
    },
    {
      id: 'processing_hz',
      label: 'Sustained hand processing frequency',
      target: '>= 8 Hz',
      measured: medianActualHz !== null ? `${medianActualHz.toFixed(1)} Hz` : 'Unavailable',
      status: medianActualHz !== null ? (medianActualHz >= 8 ? 'pass' : 'fail') : 'pending',
    },
  ]

  return {
    perGesture,
    totalGuidedAttempts,
    totalGuidedCorrect,
    totalWrongDirection,
    totalDuplicates,
    naturalMovement: {
      attempts: naturalTrials.length,
      validAttempts: natValidAttempts,
      correct: natCorrect,
      incorrect: naturalTrials.filter((t) => t.outcome === 'incorrect').length,
      missed: naturalTrials.filter((t) => t.outcome === 'missed').length,
      invalid: natInvalid,
      wrongDirectionCount: naturalTrials.filter((t) => t.wrongDirection).length,
      duplicateCount: naturalTrials.reduce((sum, t) => sum + t.duplicateCount, 0),
      accuracyPct:
        natValidAttempts > 0 ? Math.round((1000 * natCorrect) / natValidAttempts) / 10 : null,
      medianOnsetLatencyMs: median(natOnset),
    },
    falsePositive: {
      g05Completed: Boolean(latestG05),
      g05DurationS: latestG05 ? Math.round(latestG05.actualDurationMs / 100) / 10 : 0,
      g05Count,
      g06Completed: Boolean(latestG06),
      g06DurationS: latestG06 ? Math.round(latestG06.actualDurationMs / 100) / 10 : 0,
      g06Count,
      totalUnintended: g05Count + g06Count,
    },
    performance: {
      sampleCount: perfSamples.length,
      staleDroppedCount,
      medianDelayMs,
      p90DelayMs,
      medianActualHz,
      minActualHz,
    },
    acceptance,
  }
}
