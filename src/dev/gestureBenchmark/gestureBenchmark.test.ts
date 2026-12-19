import { describe, expect, it } from 'vitest'
import {
  buildGuidedTrials,
  buildNaturalMovementTrials,
  currentIncidentalPrompt,
} from './protocols.ts'
import {
  estimateGestureOnsetMs,
  scoreGuidedTrial,
  summarizeBenchmark,
} from './scoring.ts'
import type {
  FalsePositiveRunResult,
  GuidedTrialPlan,
  HandTelemetrySample,
  RecognizedCommandEvent,
} from './types.ts'

function sample(partial: Partial<HandTelemetrySample> & { at: number }): HandTelemetrySample {
  return {
    count: 1,
    status: 'ready',
    handX: 0.5,
    handY: 0.5,
    palmOpen: true,
    thumbCandidate: null,
    progress: 0,
    delayMs: 25,
    actualHz: 12,
    staleDropped: false,
    ...partial,
  }
}

describe('gesture benchmark protocols', () => {
  it('builds 40 randomized guided trials (10 per gesture) reproducibly', () => {
    const a = buildGuidedTrials('G01_G04_ALL')
    const b = buildGuidedTrials('G01_G04_ALL')
    expect(a).toHaveLength(40)
    expect(a).toEqual(b)
    for (const id of ['G01', 'G02', 'G03', 'G04'] as const) {
      expect(a.filter((t) => t.gestureId === id)).toHaveLength(10)
    }
    expect(buildGuidedTrials('G02')).toHaveLength(10)
  })

  it('builds 12 natural movement trials spanning all 4 gestures and 3 conditions', () => {
    const trials = buildNaturalMovementTrials()
    expect(trials).toHaveLength(12)
    expect(trials.filter((t) => t.condition === 'lean_forward_back')).toHaveLength(4)
    expect(trials.filter((t) => t.condition === 'natural_head_move')).toHaveLength(4)
    expect(trials.filter((t) => t.condition === 'varied_hand_distance')).toHaveLength(4)
    expect(currentIncidentalPrompt(0).id).toBe('glasses')
    expect(currentIncidentalPrompt(55000).id).toBe('mouse_key')
  })
})

describe('gesture benchmark scoring and onset estimation', () => {
  it('separates swipe onset from earlier stationary open-palm hold', () => {
    const samples: HandTelemetrySample[] = [
      sample({ at: 1000, handX: 0.65 }),
      sample({ at: 1100, handX: 0.65 }),
      sample({ at: 1200, handX: 0.65 }), // still idle before swipe starts
      sample({ at: 1300, handX: 0.60 }),
      sample({ at: 1400, handX: 0.52 }),
      sample({ at: 1480, handX: 0.42 }),
    ]
    expect(estimateGestureOnsetMs(samples, 1480, 'swipe_left')).toBe(1200)
  })

  it('preserves thumbs onset across a brief <= 320 ms tracking loss', () => {
    const samples: HandTelemetrySample[] = [
      sample({ at: 2000, palmOpen: false, thumbCandidate: 'up', progress: 0.1 }),
      sample({ at: 2100, palmOpen: false, thumbCandidate: 'up', progress: 0.3 }),
      sample({ at: 2250, count: 0, palmOpen: false, thumbCandidate: null, progress: 0.3 }), // dropout
      sample({ at: 2350, palmOpen: false, thumbCandidate: 'up', progress: 0.6 }),
      sample({ at: 2550, palmOpen: false, thumbCandidate: 'up', progress: 1.0 }),
    ]
    expect(estimateGestureOnsetMs(samples, 2550, 'thumbs_up')).toBe(2000)
  })

  it('scores correct, wrong-direction, duplicate, missed, and both latency metrics', () => {
    const plan: GuidedTrialPlan = {
      trialIndex: 0,
      gestureId: 'G01',
      expectedCommand: 'swipe_left',
      condition: 'normal',
      instruction: 'Swipe left',
    }
    const samples: HandTelemetrySample[] = [
      sample({ at: 1100, handX: 0.65 }),
      sample({ at: 1200, handX: 0.57 }),
      sample({ at: 1300, handX: 0.46 }),
    ]
    const dupCorrect: RecognizedCommandEvent[] = [
      { at: 1300, command: 'swipe_left', delayMs: 22, source: 'swipe' },
      { at: 1700, command: 'swipe_left', delayMs: 24, source: 'swipe' },
    ]
    const scoredDup = scoreGuidedTrial('G01', plan, 1000, 2300, dupCorrect, samples, true)
    expect(scoredDup.outcome).toBe('correct')
    expect(scoredDup.wrongDirection).toBe(false)
    expect(scoredDup.duplicateCount).toBe(1)
    expect(scoredDup.instructionToRecognitionMs).toBe(300)
    expect(scoredDup.onsetToRecognitionMs).toBe(200)

    const wrongDir = scoreGuidedTrial(
      'G01',
      plan,
      1000,
      2300,
      [{ at: 1300, command: 'swipe_right', delayMs: 22, source: 'swipe' }],
      samples,
      true,
    )
    expect(wrongDir.outcome).toBe('incorrect')
    expect(wrongDir.wrongDirection).toBe(true)

    const missed = scoreGuidedTrial('G01', plan, 1000, 5000, [], samples, true)
    expect(missed.outcome).toBe('missed')
    expect(missed.instructionToRecognitionMs).toBeNull()
    expect(missed.onsetToRecognitionMs).toBeNull()
  })

  it('summarizes guided, natural movement, false positives, performance, and acceptance', () => {
    const planFor = (gestureId: 'G01' | 'G02' | 'G03' | 'G04', trialIndex: number): GuidedTrialPlan => ({
      trialIndex,
      gestureId,
      expectedCommand:
        gestureId === 'G01'
          ? 'swipe_left'
          : gestureId === 'G02'
            ? 'swipe_right'
            : gestureId === 'G03'
              ? 'thumbs_up'
              : 'thumbs_down',
      condition: 'normal',
      instruction: '',
    })

    const guided = (['G01', 'G02', 'G03', 'G04'] as const).flatMap((gid) =>
      Array.from({ length: 10 }, (_, i) => {
        const plan = planFor(gid, i)
        const isThumb = gid === 'G03' || gid === 'G04'
        const samples = isThumb
          ? [
              sample({ at: 1200, palmOpen: false, thumbCandidate: gid === 'G03' ? 'up' : 'down' }),
              sample({ at: 1850, palmOpen: false, thumbCandidate: gid === 'G03' ? 'up' : 'down' }),
            ]
          : [
              sample({ at: 1200, handX: gid === 'G01' ? 0.7 : 0.3 }),
              sample({ at: 1500, handX: gid === 'G01' ? 0.45 : 0.55 }),
            ]
        const ev: RecognizedCommandEvent[] = [
          {
            at: isThumb ? 1850 : 1500,
            command: plan.expectedCommand,
            delayMs: 30,
            source: isThumb ? 'thumb' : 'swipe',
          },
        ]
        return scoreGuidedTrial('G01_G04_ALL', plan, 1000, 2500, ev, samples, true)
      }),
    )

    const fpRuns: FalsePositiveRunResult[] = [
      { protocolId: 'G05', plannedDurationMs: 60000, actualDurationMs: 60000, completed: true, unintendedCount: 0, events: [] },
      { protocolId: 'G06', plannedDurationMs: 60000, actualDurationMs: 60000, completed: true, unintendedCount: 1, events: [{ at: 5000, elapsedMs: 5000, command: 'thumbs_up', activePrompt: 'chin', pose: 'Thumbs up' }] },
    ]
    const summary = summarizeBenchmark(guided, [], fpRuns, [{ delayMs: 28, actualHz: 11 }, { delayMs: 35, actualHz: 12 }], 0)
    expect(summary.totalGuidedCorrect).toBe(40)
    expect(summary.falsePositive.totalUnintended).toBe(1)
    expect(summary.acceptance.find((a) => a.id === 'per_gesture_accuracy')?.status).toBe('pass')
    expect(summary.acceptance.find((a) => a.id === 'false_positives')?.status).toBe('fail')
    expect(summary.acceptance.find((a) => a.id === 'swipe_latency')?.status).toBe('pass')
    expect(summary.acceptance.find((a) => a.id === 'thumb_latency')?.status).toBe('pass')
    expect(summary.acceptance.find((a) => a.id === 'processing_hz')?.status).toBe('pass')
  })

  it('marks unverified resets and premature commands as invalid without counting premature runs as passes', () => {
    const plan: GuidedTrialPlan = {
      trialIndex: 0,
      gestureId: 'G03',
      expectedCommand: 'thumbs_up',
      condition: 'normal',
      instruction: 'Thumbs up',
    }
    const preSamples: HandTelemetrySample[] = [
      sample({ at: 500, palmOpen: false, thumbCandidate: 'up', progress: 0.1 }),
      sample({ at: 750, palmOpen: false, thumbCandidate: 'up', progress: 0.5 }),
      sample({ at: 1050, palmOpen: false, thumbCandidate: 'up', progress: 1.0 }),
    ]

    const unverified = scoreGuidedTrial(
      'G03',
      plan,
      1000,
      2100,
      [{ at: 1650, command: 'thumbs_up', delayMs: 30, source: 'thumb' }],
      [
        sample({ at: 1100, palmOpen: false, thumbCandidate: 'up', progress: 0.2 }),
        sample({ at: 1650, palmOpen: false, thumbCandidate: 'up', progress: 1.0 }),
      ],
      false,
    )
    expect(unverified.outcome).toBe('invalid')
    expect(unverified.invalidReason).toBe('unverified_reset')

    // Command started during PREP (at 500 ms) and completed just after GO (at 1050 ms)
    const prematureHold = scoreGuidedTrial(
      'G03',
      plan,
      1000,
      2050,
      [{ at: 1050, command: 'thumbs_up', delayMs: 30, source: 'thumb' }],
      preSamples,
      true,
    )
    expect(prematureHold.outcome).toBe('invalid')
    expect(prematureHold.invalidReason).toBe('premature_command')
    expect(prematureHold.onsetToRecognitionMs).toBe(550)

    // Frame captured before executeStartedAt arriving inside execute window
    const preFrame = scoreGuidedTrial(
      'G03',
      plan,
      1000,
      2000,
      [{ at: 940, command: 'thumbs_up', delayMs: 90, source: 'thumb' }],
      preSamples,
      true,
    )
    expect(preFrame.outcome).toBe('invalid')
    expect(preFrame.invalidReason).toBe('premature_command')
    expect(preFrame.instructionToRecognitionMs).toBe(-60)

    const summary = summarizeBenchmark([unverified, prematureHold, preFrame], [], [], [], 0)
    const row = summary.perGesture.find((r) => r.gestureId === 'G03')!
    expect(row.attempts).toBe(3)
    expect(row.validAttempts).toBe(0)
    expect(row.invalid).toBe(3)
    expect(row.unverifiedResetCount).toBe(1)
    expect(row.prematureCount).toBe(2)
    expect(row.correct).toBe(0)
    expect(summary.acceptance.find((a) => a.id === 'per_gesture_accuracy')?.status).toBe('pending')
  })
})
