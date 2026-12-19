import {
  AWAY_AFTER_S,
  GAZE_AGREE_SHARE,
  GAZE_BLINK_MAX_SCORE,
  GAZE_CHECK_S,
  GAZE_MARGIN_Y_PX,
  GAZE_MAX_ERROR_PX,
  GAZE_MIN_HIT_SHARE,
  GAZE_MIN_SAMPLES,
  GAZE_MULTI_COL_MARGIN_X_PX,
  GAZE_ONE_EURO_BETA,
  GAZE_ONE_EURO_BETA_Y,
  GAZE_ONE_EURO_MIN_CUTOFF_HZ,
  GAZE_ONE_EURO_MIN_CUTOFF_Y_HZ,
  GAZE_ON_SCREEN_SHARE,
  GAZE_POST_BLINK_HOLD_MS,
  GAZE_SAMPLE_GAP_MS,
  GAZE_SAMPLES_PER_DOT,
  GAZE_SINGLE_COL_MARGIN_X_PX,
  GAZE_WINDOW_MS,
  HEAD_TILT_PITCH_DEG,
  HEAD_TURN_YAW_DEG,
  POSE_BASELINE_S,
  POSE_HOLD_MS,
} from '../../attention/thresholds.ts'
import type {
  BenchmarkConfigSnapshot,
  ExperimentDefinition,
  ExperimentId,
  ExperimentStep,
  NormalizedTarget,
} from './types.ts'

export const BENCHMARK_REPETITIONS = 3

export const EXPERIMENT_DEFINITIONS: Record<ExperimentId, ExperimentDefinition> = {
  E01: {
    id: 'E01',
    title: 'E01 — Baseline gaze accuracy',
    summary: '9 independent viewport targets (750 ms settle + 2 s record each) with stationary head.',
    defaultRepetitions: BENCHMARK_REPETITIONS,
    requiresReadingView: false,
    usesApproximateMovement: false,
  },
  E02: {
    id: 'E02',
    title: 'E02 — Gaze precision',
    summary: 'Stationary central target held for 5 s to measure jitter, dispersion, and tracking gaps.',
    defaultRepetitions: BENCHMARK_REPETITIONS,
    requiresReadingView: false,
    usesApproximateMovement: false,
  },
  E03: {
    id: 'E03',
    title: 'E03 — Head translation',
    summary: 'Fixate central target during approximate ±5/±10 cm horizontal and ±5 cm vertical shifts.',
    defaultRepetitions: BENCHMARK_REPETITIONS,
    requiresReadingView: false,
    usesApproximateMovement: true,
  },
  E04: {
    id: 'E04',
    title: 'E04 — Head rotation',
    summary: 'Fixate central target during approximate ±10°/±15° yaw, pitch, and roll rotations.',
    defaultRepetitions: BENCHMARK_REPETITIONS,
    requiresReadingView: false,
    usesApproximateMovement: true,
  },
  E05: {
    id: 'E05',
    title: 'E05 — Distance variation',
    summary: 'Fixate central target while moving approximately 10 cm closer and 10 cm farther.',
    defaultRepetitions: BENCHMARK_REPETITIONS,
    requiresReadingView: false,
    usesApproximateMovement: true,
  },
  E06: {
    id: 'E06',
    title: 'E06 — Calibration drift',
    summary: 'Baseline E01, followed by 5 minutes of normal reading without recalibration, then repeat E01.',
    defaultRepetitions: BENCHMARK_REPETITIONS,
    requiresReadingView: false,
    usesApproximateMovement: false,
  },
  E07: {
    id: 'E07',
    title: 'E07 — Reading-region identification',
    summary: 'Instructed paragraph fixations in randomized order under stationary and natural-head conditions.',
    defaultRepetitions: BENCHMARK_REPETITIONS,
    requiresReadingView: true,
    usesApproximateMovement: true,
  },
}

// Chosen so none coincide with CALIBRATION_SPOTS ({0.05, 0.35, 0.65, 0.95} and {0.5, 0.5})
// or CHECK_SPOTS ({0.3, 0.3}, {0.7, 0.35}, {0.35, 0.75}) — minimum separation >= 0.08.
export const E01_TARGETS: readonly NormalizedTarget[] = [
  { x: 0.18, y: 0.18 },
  { x: 0.5, y: 0.18 },
  { x: 0.82, y: 0.18 },
  { x: 0.18, y: 0.42 },
  { x: 0.5, y: 0.42 },
  { x: 0.82, y: 0.42 },
  { x: 0.18, y: 0.78 },
  { x: 0.5, y: 0.78 },
  { x: 0.82, y: 0.78 },
]

export const CENTER_TARGET: NormalizedTarget = { x: 0.5, y: 0.5 }

export interface BenchmarkParagraph {
  id: string
  index: number
  label: string
  text: string
}

export const READING_PARAGRAPHS: readonly BenchmarkParagraph[] = [
  {
    id: 'p1',
    index: 0,
    label: 'Paragraph 1',
    text: 'Selective visual attention helps readers sample dense text without processing every letter equally. During quiet reading, the eyes advance in short saccades separated by fixations lasting roughly two hundred to three hundred milliseconds.',
  },
  {
    id: 'p2',
    index: 1,
    label: 'Paragraph 2',
    text: 'Regressive eye movements occur naturally when a sentence introduces an unexpected syntactic structure or an unfamiliar technical term. Distinguishing ordinary comprehension checks from repeated rereading requires stable vertical gaze alignment.',
  },
  {
    id: 'p3',
    index: 2,
    label: 'Paragraph 3',
    text: 'Desktop webcam eye trackers estimate gaze from subtle iris displacement and eyelid shape rather than infrared corneal reflections. Because no chin rest constrains the reader, natural posture shifts alter the camera view of both eyes.',
  },
  {
    id: 'p4',
    index: 3,
    label: 'Paragraph 4',
    text: 'When a student leans closer to inspect a figure or tilts their head while resting on one hand, apparent pupil position in the image frame shifts even while fixation remains locked on the same paragraph.',
  },
  {
    id: 'p5',
    index: 4,
    label: 'Paragraph 5',
    text: 'University textbooks and research papers often organize explanations across sequential paragraphs separated by modest vertical spacing. Reliable paragraph identification therefore depends on consistent vertical accuracy and low drift over time.',
  },
  {
    id: 'p6',
    index: 5,
    label: 'Paragraph 6',
    text: 'Before changing smoothing constants or retraining a gaze mapper, controlled benchmarks measure baseline error, sample loss during blinks, and degradation across known head translations and rotations.',
  },
]

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const result = [...items]
  const rand = mulberry32(seed)
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = result[i]!
    result[i] = result[j]!
    result[j] = tmp
  }
  return result
}

export type E07ConditionMode = 'functional' | 'both' | 'stationary' | 'natural'

export interface BuildExperimentOptions {
  e07Mode?: E07ConditionMode
}

export function buildExperimentSteps(
  experimentId: ExperimentId,
  repetition: number,
  options: BuildExperimentOptions = {},
): ExperimentStep[] {
  const rep = Math.max(1, Math.floor(repetition))
  switch (experimentId) {
    case 'E01':
      return buildNinePointSteps('baseline', 100 + rep, 'Keep your head comfortable and stationary.')
    case 'E02':
      return [
        {
          index: 0,
          condition: 'stationary_center',
          phase: 'settle',
          durationMs: 750,
          record: false,
          target: CENTER_TARGET,
          targetParagraphId: null,
          instruction: 'Look at the center target and keep your head still (settling).',
          movementCue: null,
          approximateMovement: false,
        },
        {
          index: 0,
          condition: 'stationary_center',
          phase: 'record',
          durationMs: 5000,
          record: true,
          target: CENTER_TARGET,
          targetParagraphId: null,
          instruction: 'Hold fixation steadily on the center target for 5 seconds.',
          movementCue: null,
          approximateMovement: false,
        },
      ]
    case 'E03':
      return buildMotionSteps([
        { condition: 'trans_left_5cm', cue: 'Move head ~5 cm LEFT while fixating center' },
        { condition: 'trans_right_5cm', cue: 'Move head ~5 cm RIGHT while fixating center' },
        { condition: 'trans_left_10cm', cue: 'Move head ~10 cm LEFT while fixating center' },
        { condition: 'trans_right_10cm', cue: 'Move head ~10 cm RIGHT while fixating center' },
        { condition: 'trans_up_5cm', cue: 'Move head ~5 cm UP while fixating center' },
        { condition: 'trans_down_5cm', cue: 'Move head ~5 cm DOWN while fixating center' },
      ])
    case 'E04':
      return buildMotionSteps([
        { condition: 'rot_yaw_left_10deg', cue: 'Turn head (yaw) ~10° LEFT while fixating center' },
        { condition: 'rot_yaw_right_10deg', cue: 'Turn head (yaw) ~10° RIGHT while fixating center' },
        { condition: 'rot_yaw_left_15deg', cue: 'Turn head (yaw) ~15° LEFT while fixating center' },
        { condition: 'rot_yaw_right_15deg', cue: 'Turn head (yaw) ~15° RIGHT while fixating center' },
        { condition: 'rot_pitch_up_10deg', cue: 'Tilt head (pitch) ~10° UP while fixating center' },
        { condition: 'rot_pitch_down_10deg', cue: 'Tilt head (pitch) ~10° DOWN while fixating center' },
        { condition: 'rot_pitch_up_15deg', cue: 'Tilt head (pitch) ~15° UP while fixating center' },
        { condition: 'rot_pitch_down_15deg', cue: 'Tilt head (pitch) ~15° DOWN while fixating center' },
        { condition: 'rot_roll_left_10deg', cue: 'Tilt ear (roll) ~10° LEFT while fixating center' },
        { condition: 'rot_roll_right_10deg', cue: 'Tilt ear (roll) ~10° RIGHT while fixating center' },
        { condition: 'rot_roll_left_15deg', cue: 'Tilt ear (roll) ~15° LEFT while fixating center' },
        { condition: 'rot_roll_right_15deg', cue: 'Tilt ear (roll) ~15° RIGHT while fixating center' },
      ])
    case 'E05':
      return buildMotionSteps([
        { condition: 'dist_closer_10cm', cue: 'Lean ~10 cm CLOSER to camera while fixating center' },
        { condition: 'dist_farther_10cm', cue: 'Lean ~10 cm FARTHER from camera while fixating center' },
      ])
    case 'E06': {
      const pre = buildNinePointSteps('pre_drift', 600 + rep, 'Pre-reading accuracy check: keep head stationary.')
      const reading: ExperimentStep = {
        index: pre.length,
        condition: 'reading_interval',
        phase: 'reading',
        durationMs: 300_000,
        record: false,
        target: null,
        targetParagraphId: null,
        instruction: 'Read the passage naturally for 5 minutes without recalibrating.',
        movementCue: 'Normal reading posture (5 minutes)',
        approximateMovement: false,
      }
      const post = buildNinePointSteps('post_drift', 650 + rep, 'Post-reading accuracy check: keep head stationary.').map(
        (step, idx) => ({ ...step, index: Math.floor(idx / 2) + pre.length / 2 + 1 }),
      )
      return [...pre, reading, ...post]
    }
    case 'E07': {
      const mode = options.e07Mode ?? 'both'
      const steps: ExperimentStep[] = []
      let trialIdx = 0
      if (mode === 'functional') {
        const sequence: readonly { id: string; condition: string; cue: string }[] = [
          { id: 'p1', condition: 'natural_read', cue: 'Natural reading: read Paragraph 1 with natural head posture' },
          { id: 'p2', condition: 'natural_read', cue: 'Natural reading: continue to Paragraph 2' },
          { id: 'p3', condition: 'natural_read', cue: 'Natural reading: continue to Paragraph 3' },
          { id: 'p1', condition: 'reread', cue: 'Reread: return your eyes to Paragraph 1' },
          { id: 'p2', condition: 'reread', cue: 'Reread: return to Paragraph 2' },
          { id: 'p5', condition: 'skip_jump', cue: 'Skip/jump: jump ahead to Paragraph 5' },
          { id: 'p6', condition: 'skip_jump', cue: 'Skip/jump: read Paragraph 6' },
          { id: 'p4', condition: 'skip_jump', cue: 'Skip/jump: jump back to Paragraph 4' },
        ]
        for (const item of sequence) {
          steps.push(
            {
              index: trialIdx,
              condition: item.condition,
              phase: 'settle',
              durationMs: 750,
              record: false,
              target: null,
              targetParagraphId: item.id,
              instruction: `${item.cue} (settling).`,
              movementCue: 'Allow natural head movement',
              approximateMovement: true,
            },
            {
              index: trialIdx,
              condition: item.condition,
              phase: 'record',
              durationMs: 3000,
              record: true,
              target: null,
              targetParagraphId: item.id,
              instruction: item.cue,
              movementCue: 'Allow natural head movement',
              approximateMovement: true,
            },
          )
          trialIdx++
        }
        return steps
      }
      if (mode === 'both' || mode === 'stationary') {
        const order = seededShuffle(READING_PARAGRAPHS, 700 + rep)
        for (const p of order) {
          steps.push(
            {
              index: trialIdx,
              condition: 'stationary_head',
              phase: 'settle',
              durationMs: 750,
              record: false,
              target: null,
              targetParagraphId: p.id,
              instruction: `Stationary head: move gaze to ${p.label}.`,
              movementCue: 'Keep head stationary',
              approximateMovement: false,
            },
            {
              index: trialIdx,
              condition: 'stationary_head',
              phase: 'record',
              durationMs: 3000,
              record: true,
              target: null,
              targetParagraphId: p.id,
              instruction: `Stationary head: read ${p.label} steadily.`,
              movementCue: 'Keep head stationary',
              approximateMovement: false,
            },
          )
          trialIdx++
        }
      }
      if (mode === 'both' || mode === 'natural') {
        const order = seededShuffle(READING_PARAGRAPHS, 750 + rep)
        for (const p of order) {
          steps.push(
            {
              index: trialIdx,
              condition: 'natural_head',
              phase: 'settle',
              durationMs: 750,
              record: false,
              target: null,
              targetParagraphId: p.id,
              instruction: `Natural head movement: move gaze to ${p.label}.`,
              movementCue: 'Allow natural head movement while reading',
              approximateMovement: true,
            },
            {
              index: trialIdx,
              condition: 'natural_head',
              phase: 'record',
              durationMs: 3000,
              record: true,
              target: null,
              targetParagraphId: p.id,
              instruction: `Natural head movement: read ${p.label} naturally.`,
              movementCue: 'Allow natural head movement while reading',
              approximateMovement: true,
            },
          )
          trialIdx++
        }
      }
      return steps
    }
  }
}

function buildNinePointSteps(condition: string, seed: number, instructionPrefix: string): ExperimentStep[] {
  const ordered = seededShuffle(E01_TARGETS, seed)
  const steps: ExperimentStep[] = []
  ordered.forEach((target, trialIdx) => {
    steps.push(
      {
        index: trialIdx,
        condition,
        phase: 'settle',
        durationMs: 750,
        record: false,
        target,
        targetParagraphId: null,
        instruction: `${instructionPrefix} Target ${trialIdx + 1} of ${ordered.length} (settling).`,
        movementCue: null,
        approximateMovement: false,
      },
      {
        index: trialIdx,
        condition,
        phase: 'record',
        durationMs: 2000,
        record: true,
        target,
        targetParagraphId: null,
        instruction: `${instructionPrefix} Target ${trialIdx + 1} of ${ordered.length} (recording).`,
        movementCue: null,
        approximateMovement: false,
      },
    )
  })
  return steps
}

function buildMotionSteps(items: readonly { condition: string; cue: string }[]): ExperimentStep[] {
  const steps: ExperimentStep[] = []
  items.forEach((item, idx) => {
    steps.push(
      {
        index: idx,
        condition: item.condition,
        phase: 'movement',
        durationMs: 2500,
        record: true,
        target: CENTER_TARGET,
        targetParagraphId: null,
        instruction: `${item.cue} — moving into position.`,
        movementCue: `${item.cue} (approximate)`,
        approximateMovement: true,
      },
      {
        index: idx,
        condition: item.condition,
        phase: 'settled',
        durationMs: 2500,
        record: true,
        target: CENTER_TARGET,
        targetParagraphId: null,
        instruction: `Hold approximate pose while fixating center.`,
        movementCue: `${item.cue} — hold settled`,
        approximateMovement: true,
      },
      {
        index: idx,
        condition: item.condition,
        phase: 'return',
        durationMs: 1500,
        record: false,
        target: CENTER_TARGET,
        targetParagraphId: null,
        instruction: 'Return comfortably to neutral reading posture.',
        movementCue: 'Return to neutral',
        approximateMovement: false,
      },
    )
  })
  return steps
}

export function snapshotCurrentConfig(): BenchmarkConfigSnapshot {
  // Keep reference to AWAY_AFTER_S so thresholds remain explicitly tracked if needed.
  void AWAY_AFTER_S
  return {
    gazeSamplesPerDot: GAZE_SAMPLES_PER_DOT,
    gazeSampleGapMs: GAZE_SAMPLE_GAP_MS,
    gazeCheckS: GAZE_CHECK_S,
    gazeMaxErrorPx: GAZE_MAX_ERROR_PX,
    gazeWindowMs: GAZE_WINDOW_MS,
    gazeMinSamples: GAZE_MIN_SAMPLES,
    gazeMinHitShare: GAZE_MIN_HIT_SHARE,
    gazeAgreeShare: GAZE_AGREE_SHARE,
    gazeOnScreenShare: GAZE_ON_SCREEN_SHARE,
    gazeMarginYPx: GAZE_MARGIN_Y_PX,
    gazeSingleColMarginXPx: GAZE_SINGLE_COL_MARGIN_X_PX,
    gazeMultiColMarginXPx: GAZE_MULTI_COL_MARGIN_X_PX,
    gazeBlinkMaxScore: GAZE_BLINK_MAX_SCORE,
    gazePostBlinkHoldMs: GAZE_POST_BLINK_HOLD_MS,
    oneEuroMinCutoffHz: GAZE_ONE_EURO_MIN_CUTOFF_HZ,
    oneEuroMinCutoffYHz: GAZE_ONE_EURO_MIN_CUTOFF_Y_HZ,
    oneEuroBeta: GAZE_ONE_EURO_BETA,
    oneEuroBetaY: GAZE_ONE_EURO_BETA_Y,
    poseBaselineS: POSE_BASELINE_S,
    headTurnYawDeg: HEAD_TURN_YAW_DEG,
    headTiltPitchDeg: HEAD_TILT_PITCH_DEG,
    poseHoldMs: POSE_HOLD_MS,
  }
}
