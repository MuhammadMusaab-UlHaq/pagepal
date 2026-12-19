import { describe, expect, it } from 'vitest'
import { CALIBRATION_SPOTS, CHECK_SPOTS } from '../../attention/gaze.ts'
import { benchmarkToCsv, benchmarkToJson } from './export.ts'
import { summarizeRun } from './metrics.ts'
import { buildExperimentSteps, E01_TARGETS, READING_PARAGRAPHS, snapshotCurrentConfig } from './protocols.ts'
import type { BenchmarkExport, FrameRecord } from './types.ts'
import { BlinkGuard as V5BlinkGuard } from './v5/blinkGuard.ts'
import { extractGazeFeatures } from './v5/faceFeatures.ts'
import { StableGazeRegressor } from './v5/gazeRegressor.ts'
import { GazeStabilizer } from './v5/gazeStabilizer.ts'
import { pursuitWaypointAt } from './v5/pursuit.ts'

function makeFrame(overrides: Partial<FrameRecord> = {}): FrameRecord {
  return {
    sessionId: 'sess-1',
    backend: 'realeye',
    calibrationId: 'cal-1',
    experimentId: 'E01',
    repetition: 1,
    trialIndex: 0,
    condition: 'baseline',
    phase: 'record',
    monotonicMs: 1000,
    targetX: 500,
    targetY: 400,
    targetParagraphId: null,
    rawX: 510,
    rawY: 400,
    filteredX: 505,
    filteredY: 400,
    headYawDeg: 1.5,
    headPitchDeg: -2.0,
    headRollDeg: 0.5,
    headPlaneYawDeg: 1.2,
    headPlanePitchDeg: -1.8,
    faceDetected: true,
    faceBoxX: 200,
    faceBoxY: 120,
    faceBoxW: 180,
    faceBoxH: 210,
    blinkScore: 0.1,
    headSteady: true,
    rejected: false,
    rejectionReason: 'ok',
    instantParagraphId: null,
    predictedParagraphId: null,
    cameraWidth: 1280,
    cameraHeight: 720,
    fps: 30,
    processingDurationMs: 12.4,
    ...overrides,
  }
}

describe('gaze benchmark protocols', () => {
  it('keeps E01 validation targets disjoint from calibration and check spots', () => {
    expect(E01_TARGETS).toHaveLength(9)
    const taken = [...CALIBRATION_SPOTS, ...CHECK_SPOTS]
    for (const target of E01_TARGETS) {
      for (const spot of taken) {
        const dist = Math.hypot(target.x - spot.x, target.y - spot.y)
        expect(dist).toBeGreaterThan(0.05)
      }
    }
  })

  it('builds deterministic reproducible sequences for all seven experiments', () => {
    const e01a = buildExperimentSteps('E01', 1)
    const e01b = buildExperimentSteps('E01', 1)
    const e01Rep2 = buildExperimentSteps('E01', 2)
    expect(e01a).toEqual(e01b)
    expect(e01a).toHaveLength(18)
    expect(e01a.map((s) => s.target)).not.toEqual(e01Rep2.map((s) => s.target))

    expect(buildExperimentSteps('E02', 1)).toHaveLength(2)
    expect(buildExperimentSteps('E03', 1)).toHaveLength(18)
    expect(buildExperimentSteps('E04', 1)).toHaveLength(36)
    expect(buildExperimentSteps('E05', 1)).toHaveLength(6)
    const e06 = buildExperimentSteps('E06', 1)
    expect(e06.some((s) => s.phase === 'reading' && s.durationMs === 300_000)).toBe(true)
    expect(e06).toHaveLength(37)

    const e07 = buildExperimentSteps('E07', 1)
    expect(e07).toHaveLength(READING_PARAGRAPHS.length * 4)

    const e07Func = buildExperimentSteps('E07', 1, { e07Mode: 'functional' })
    expect(e07Func).toHaveLength(16)
    expect(e07Func.some((s) => s.condition === 'natural_read')).toBe(true)
    expect(e07Func.some((s) => s.condition === 'reread')).toBe(true)
    expect(e07Func.some((s) => s.condition === 'skip_jump')).toBe(true)
  })
})

describe('gaze benchmark metrics', () => {
  it('computes raw vs processed metrics, explicit rejections, precision, recovery, and degradation', () => {
    const frames: FrameRecord[] = [
      // Settle phase frame must be excluded from accuracy/loss metrics
      makeFrame({ phase: 'settle', monotonicMs: 500, rawX: 900, filteredX: 900 }),
      // Valid frame 1: raw err = 10 px (+10, 0), filtered err = 5 px (+5, 0)
      makeFrame({ monotonicMs: 1000, rawX: 510, rawY: 400, filteredX: 505, filteredY: 400 }),
      // Rejected blink frame: missing for 100 ms until next valid frame
      makeFrame({
        monotonicMs: 1050,
        rawX: null,
        rawY: null,
        filteredX: null,
        filteredY: null,
        rejected: true,
        rejectionReason: 'blink',
      }),
      // Valid frame 2 (recovered after 100 ms): raw err = 30 px (+30, 0), filtered err = 15 px (0, -15)
      makeFrame({ monotonicMs: 1150, rawX: 530, rawY: 400, filteredX: 500, filteredY: 385 }),
      // Valid frame 3: raw err = 50 px (+50, 0), filtered err = 25 px (+25, 0)
      makeFrame({ monotonicMs: 1250, rawX: 550, rawY: 400, filteredX: 525, filteredY: 400 }),
    ]

    const summary = summarizeRun(frames, {
      runId: 'run-1',
      experimentId: 'E03',
      repetition: 1,
      startedAtIso: '2026-12-18T10:00:00.000Z',
      endedAtIso: '2026-12-18T10:00:05.000Z',
      calibrationId: 'cal-1',
      baselineRawMedianPx: 20,
      baselineFilteredMedianPx: 10,
    })

    expect(summary.raw.totalFrames).toBe(4)
    expect(summary.raw.validFrames).toBe(3)
    expect(summary.raw.missingFrames).toBe(1)
    expect(summary.raw.dataLossPct).toBeCloseTo(25)
    expect(summary.raw.rejectionCounts).toEqual({ blink: 1 })
    expect(summary.raw.medianErrorPx).toBeCloseTo(30)
    expect(summary.raw.p90ErrorPx).toBeCloseTo(46)
    expect(summary.raw.meanSignedErrorXPx).toBeCloseTo(30)
    expect(summary.raw.medianAbsErrorXPx).toBeCloseTo(30)
    expect(summary.raw.recoveryCount).toBe(1)
    expect(summary.raw.medianRecoveryMs).toBeCloseTo(100)
    expect(summary.raw.headMovementDegradationPx).toBeCloseTo(10)

    expect(summary.processed.medianErrorPx).toBeCloseTo(15)
    expect(summary.processed.medianAbsErrorYPx).toBeCloseTo(0)
    expect(summary.processed.meanSignedErrorYPx).toBeCloseTo(-5)
    expect(summary.processed.headMovementDegradationPx).toBeCloseTo(5)
    // Across the rejected blink frame, prevValidPoint resets, so only (500,385)->(525,400)
    // counts as a consecutive pair: sqrt(25^2 + 15^2) = sqrt(850).
    expect(summary.processed.precisionRmsPx).toBeCloseTo(Math.sqrt(850))
  })

  it('evaluates E06 pre/post drift delta and E07 paragraph accuracy', () => {
    const e06 = summarizeRun(
      [
        makeFrame({ experimentId: 'E06', condition: 'pre_drift', monotonicMs: 1000, rawX: 510, filteredX: 510 }),
        makeFrame({ experimentId: 'E06', condition: 'reading_interval', phase: 'reading', monotonicMs: 2000 }),
        makeFrame({ experimentId: 'E06', condition: 'post_drift', monotonicMs: 3000, rawX: 540, filteredX: 535 }),
      ],
      {
        runId: 'run-e06',
        experimentId: 'E06',
        repetition: 1,
        startedAtIso: '2026-12-18T10:00:00.000Z',
        endedAtIso: '2026-12-18T10:05:10.000Z',
        calibrationId: 'cal-1',
      },
    )
    expect(e06.driftDeltaRawPx).toBeCloseTo(30)
    expect(e06.driftDeltaProcessedPx).toBeCloseTo(25)

    const e07 = summarizeRun(
      [
        makeFrame({
          experimentId: 'E07',
          trialIndex: 0,
          condition: 'stationary_head',
          targetX: null,
          targetY: null,
          targetParagraphId: 'p1',
          instantParagraphId: 'p1',
          predictedParagraphId: 'p1',
        }),
        makeFrame({
          experimentId: 'E07',
          trialIndex: 1,
          condition: 'natural_head',
          targetX: null,
          targetY: null,
          targetParagraphId: 'p2',
          instantParagraphId: 'p3',
          predictedParagraphId: null,
        }),
      ],
      {
        runId: 'run-e07',
        experimentId: 'E07',
        repetition: 1,
        startedAtIso: '2026-12-18T10:06:00.000Z',
        endedAtIso: '2026-12-18T10:06:30.000Z',
        calibrationId: 'cal-1',
      },
    )
    expect(e07.paragraphAccuracy).not.toBeNull()
    expect(e07.paragraphAccuracy?.rawCorrect).toBe(1)
    expect(e07.paragraphAccuracy?.rawIncorrect).toBe(1)
    expect(e07.paragraphAccuracy?.rawAccuracyPct).toBeCloseTo(50)
    expect(e07.paragraphAccuracy?.processedCorrect).toBe(1)
    expect(e07.paragraphAccuracy?.processedMissing).toBe(1)
    expect(e07.paragraphAccuracy?.processedAccuracyPct).toBeCloseTo(50)
    expect(e07.paragraphAccuracy?.trials[0]?.availabilityPct).toBeCloseTo(100)
    expect(e07.paragraphAccuracy?.trials[0]?.processedSelectionDelayMs).toBe(0)
  })
})

describe('gaze benchmark exports', () => {
  it('exports formula-safe CSV rows and full JSON structure', () => {
    const frame = makeFrame({ condition: '=FORMULA_TEST' })
    const csv = benchmarkToCsv([frame])
    const lines = csv.split('\r\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('processingDurationMs')
    expect(lines[1]).toContain("'=FORMULA_TEST")

    const summary = summarizeRun([frame], {
      runId: 'r1',
      backend: 'v5',
      experimentId: 'E01',
      repetition: 1,
      startedAtIso: '2026-12-18T10:00:00.000Z',
      endedAtIso: '2026-12-18T10:00:02.000Z',
      calibrationId: 'cal-1',
      calibrationDurationMs: 22500,
    })
    const payload: BenchmarkExport = {
      format: 'pagepal-gaze-benchmark',
      version: 1,
      exportedAtIso: '2026-12-18T10:01:00.000Z',
      metadata: {
        sessionId: 'sess-1',
        backend: 'v5',
        backendLabel: 'Candidate B: Historical v5 (exp/gaze-v5-diag-fix)',
        calibrationId: 'cal-1',
        startedAtIso: '2026-12-18T10:00:00.000Z',
        gitCommit: '15b10a9',
        userAgent: 'test',
        devicePixelRatio: 1,
        viewportWidth: 1366,
        viewportHeight: 768,
        screenWidth: 1366,
        screenHeight: 768,
        cameraWidth: 1280,
        cameraHeight: 720,
        calibrationErrorPx: 92,
        calibrationDurationMs: 22500,
        calibrationDotErrorsPx: [80, 92, 105],
        calibrationSampleCount: 150,
        calibrationPassedPagePalThreshold: true,
        calibrationConfig: { branch: 'exp/gaze-v5-diag-fix' },
        config: snapshotCurrentConfig(),
      },
      summaries: [summary],
      frames: [frame],
    }
    const parsed = JSON.parse(benchmarkToJson(payload)) as BenchmarkExport
    expect(parsed.format).toBe('pagepal-gaze-benchmark')
    expect(parsed.metadata.backend).toBe('v5')
    expect(parsed.metadata.calibrationDurationMs).toBe(22500)
    expect(parsed.summaries[0]?.backend).toBe('v5')
    expect(parsed.frames).toHaveLength(1)
    expect(parsed.summaries).toHaveLength(1)
  })
})

describe('gaze benchmark slopes and v5 backend isolation', () => {
  it('computes X and Y response slopes and R^2 across multi-target frames', () => {
    const frames = [
      makeFrame({ targetX: 200, targetY: 200, rawX: 200, rawY: 300, filteredX: 200, filteredY: 300 }),
      makeFrame({ targetX: 600, targetY: 400, rawX: 520, rawY: 350, filteredX: 520, filteredY: 350 }),
      makeFrame({ targetX: 1000, targetY: 600, rawX: 840, rawY: 400, filteredX: 840, filteredY: 400 }),
    ]
    const summary = summarizeRun(frames, {
      runId: 'slope-test',
      backend: 'realeye',
      experimentId: 'E01',
      repetition: 1,
      startedAtIso: '2026-12-18T10:00:00.000Z',
      endedAtIso: '2026-12-18T10:00:05.000Z',
      calibrationId: 'cal-1',
    })
    expect(summary.processed.slopeX).toBeCloseTo(0.8)
    expect(summary.processed.r2X).toBeCloseTo(1.0)
    expect(summary.processed.slopeY).toBeCloseTo(0.25)
    expect(summary.processed.r2Y).toBeCloseTo(1.0)
  })

  it('runs extracted v5 pursuit, feature extraction, regressor, blink guard, and stabilizer', () => {
    const wp0 = pursuitWaypointAt(0)
    expect(wp0.anchorCount).toBe(13)
    expect(wp0.settle).toBe(true)
    const wpEnd = pursuitWaypointAt(1)
    expect(wpEnd.anchorIndex).toBe(12)
    expect(wpEnd.record).toBe(true)

    const landmarks = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }))
    landmarks[33] = { x: 0.38, y: 0.45, z: 0 }
    landmarks[133] = { x: 0.44, y: 0.45, z: 0 }
    landmarks[159] = { x: 0.41, y: 0.43, z: 0 }
    landmarks[145] = { x: 0.41, y: 0.47, z: 0 }
    landmarks[468] = { x: 0.41, y: 0.45, z: 0 }
    landmarks[362] = { x: 0.56, y: 0.45, z: 0 }
    landmarks[263] = { x: 0.62, y: 0.45, z: 0 }
    landmarks[386] = { x: 0.59, y: 0.43, z: 0 }
    landmarks[374] = { x: 0.59, y: 0.47, z: 0 }
    landmarks[473] = { x: 0.59, y: 0.45, z: 0 }
    const feat = extractGazeFeatures({ faceLandmarks: [landmarks] }, 1280, 720)
    expect(feat).not.toBeNull()
    expect(feat!.stable).toHaveLength(9)

    const guard = new V5BlinkGuard()
    expect(guard.check(0, { blinkScore: 0.35, headSteady: true })).toBe('ok')
    expect(guard.check(33, { blinkScore: 0.65, headSteady: true })).toBe('blink')

    const regressor = new StableGazeRegressor()
    const samples = Array.from({ length: 18 }, (_, i) => {
      const gx = (i % 3) * 0.4 + 0.1
      const gy = Math.floor(i / 3) * 0.15 + 0.1
      return {
        features: [gx - 0.5, gy - 0.5, gx - 0.5, gy - 0.5, gy - 0.5, 0.2, 0.1, 0, 0],
        target: { x: gx, y: gy },
        group: i % 6,
      }
    })
    regressor.fit(samples)
    const pred = regressor.predict([0, 0, 0, 0, 0, 0.2, 0.1, 0, 0])
    expect(pred).not.toBeNull()

    const stab = new GazeStabilizer()
    const s = stab.update(100, 500, 300)
    expect(s.x).toBe(500)
    expect(s.y).toBe(300)
  })
})
