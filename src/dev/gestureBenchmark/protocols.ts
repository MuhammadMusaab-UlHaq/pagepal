import type {
  BenchmarkProtocolId,
  GestureDefinition,
  GestureId,
  GuidedTrialPlan,
  IncidentalPrompt,
  TrialCondition,
} from './types.ts'

export const RESET_MIN_MS = 1500
export const RESET_MAX_WAIT_MS = 4500
export const PREP_MS = 1500
export const EXECUTE_MS = 4000
export const POST_RECOG_HOLD_MS = 1000
export const FALSE_POSITIVE_DURATION_MS = 60_000
export const GUIDED_REPS_PER_GESTURE = 10
export const NATURAL_REPS_PER_GESTURE = 3

export const GESTURE_DEFINITIONS: Record<GestureId, GestureDefinition> = {
  G01: {
    id: 'G01',
    name: 'Open-palm swipe left',
    expectedCommand: 'swipe_left',
    instruction: 'Hold an open palm facing the camera, then sweep left across your view.',
  },
  G02: {
    id: 'G02',
    name: 'Open-palm swipe right',
    expectedCommand: 'swipe_right',
    instruction: 'Hold an open palm facing the camera, then sweep right across your view.',
  },
  G03: {
    id: 'G03',
    name: 'Thumbs-up hold',
    expectedCommand: 'thumbs_up',
    instruction: 'Fold fingers with thumb pointing straight up and hold steady until recognized.',
  },
  G04: {
    id: 'G04',
    name: 'Thumbs-down hold',
    expectedCommand: 'thumbs_down',
    instruction: 'Fold fingers with thumb pointing straight down and hold steady until recognized.',
  },
}

export const ALL_GESTURE_IDS: readonly GestureId[] = ['G01', 'G02', 'G03', 'G04']

export const PROTOCOL_LABELS: Record<BenchmarkProtocolId, string> = {
  G01_G04_ALL: 'G01–G04 — All 4 gestures randomized (40 trials)',
  G01: 'G01 — Open-palm swipe left (10 trials)',
  G02: 'G02 — Open-palm swipe right (10 trials)',
  G03: 'G03 — Thumbs-up hold (10 trials)',
  G04: 'G04 — Thumbs-down hold (10 trials)',
  G05: 'G05 — Natural quiet reading (60 s false-positive test)',
  G06: 'G06 — Incidental movements (60 s false-positive test)',
  G07: 'Natural movement tolerance (12 trials, G01–G04)',
}

export const CONDITION_INSTRUCTIONS: Record<TrialCondition, string> = {
  normal: 'Normal comfortable sitting posture.',
  lean_forward_back: 'Lean slightly forward or backward while performing the gesture.',
  natural_head_move: 'Move or turn your head naturally while performing the gesture.',
  varied_hand_distance: 'Hold your hand noticeably closer or farther within comfortable reach.',
}

export const G06_INCIDENTAL_PROMPTS: readonly IncidentalPrompt[] = [
  { id: 'glasses', label: 'Adjust glasses or rub eyebrows briefly', durationMs: 8500 },
  { id: 'face', label: 'Touch cheek or face naturally', durationMs: 8500 },
  { id: 'head', label: 'Scratch head or adjust hair', durationMs: 8500 },
  { id: 'chin', label: 'Rest chin on one hand while looking at text', durationMs: 9000 },
  { id: 'posture', label: 'Shift sitting posture or lean back in chair', durationMs: 8500 },
  { id: 'hand_pass', label: 'Move one hand slowly into and back out of camera view', durationMs: 8500 },
  { id: 'mouse_key', label: 'Move mouse or press arrow keys while reading', durationMs: 8500 },
]

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(items: T[], seed: number): T[] {
  const copy = [...items]
  const rand = mulberry32(seed)
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}

export function buildGuidedTrials(
  protocolId: 'G01_G04_ALL' | GestureId,
  seed = 202605,
): GuidedTrialPlan[] {
  const ids: GestureId[] = protocolId === 'G01_G04_ALL' ? [...ALL_GESTURE_IDS] : [protocolId]
  const expanded: GestureId[] = []
  for (const id of ids) {
    for (let i = 0; i < GUIDED_REPS_PER_GESTURE; i++) expanded.push(id)
  }
  const ordered = ids.length > 1 ? shuffle(expanded, seed) : expanded
  return ordered.map((gestureId, trialIndex) => ({
    trialIndex,
    gestureId,
    expectedCommand: GESTURE_DEFINITIONS[gestureId].expectedCommand,
    condition: 'normal',
    instruction: GESTURE_DEFINITIONS[gestureId].instruction,
  }))
}

const NATURAL_CONDITIONS: readonly TrialCondition[] = [
  'lean_forward_back',
  'natural_head_move',
  'varied_hand_distance',
]

export function buildNaturalMovementTrials(seed = 202606): GuidedTrialPlan[] {
  const pairs: { gestureId: GestureId; condition: TrialCondition }[] = []
  for (const gestureId of ALL_GESTURE_IDS) {
    for (const condition of NATURAL_CONDITIONS) {
      pairs.push({ gestureId, condition })
    }
  }
  return shuffle(pairs, seed).map(({ gestureId, condition }, trialIndex) => ({
    trialIndex,
    gestureId,
    expectedCommand: GESTURE_DEFINITIONS[gestureId].expectedCommand,
    condition,
    instruction: `${GESTURE_DEFINITIONS[gestureId].instruction} ${CONDITION_INSTRUCTIONS[condition]}`,
  }))
}

export function currentIncidentalPrompt(elapsedMs: number): IncidentalPrompt {
  let cursor = 0
  for (const prompt of G06_INCIDENTAL_PROMPTS) {
    cursor += prompt.durationMs
    if (elapsedMs < cursor) return prompt
  }
  return G06_INCIDENTAL_PROMPTS[G06_INCIDENTAL_PROMPTS.length - 1]!
}
