// Feature extraction from MediaPipe Tasks Vision FaceLandmarker (478 landmarks, 10 iris points, ARKit
// blendshapes, and 4x4 facial transformation matrix) distilled into a low-variance 9-D binocular vector:
// - 5-point iris averaging reduces single-landmark sub-pixel noise.
// - Binocular left/right averaging cancels per-eye landmark jitter without adding collinear dimensions.
// - Signed upper-lid offset & openness preserve vertical signal during downward eyelid droop.
import type { Landmark } from '../../../attention/headPose.ts'

export interface NormalizedLandmarkLike {
  x: number
  y: number
  z: number
}

export interface BlendshapeCategoryLike {
  categoryName: string
  score: number
}

export interface FaceResultLike {
  faceLandmarks: readonly (readonly NormalizedLandmarkLike[])[]
  faceBlendshapes?: readonly { categories: readonly BlendshapeCategoryLike[] }[]
  facialTransformationMatrixes?: readonly { data: readonly number[] | Float32Array }[]
}

export interface Pose6DoF {
  yawDeg: number
  pitchDeg: number
  rollDeg: number
  tx: number
  ty: number
  tz: number
}

export interface GazeFeatureSummary {
  irisX: number
  irisY: number
  upperLidY: number
  lookVert: number
  openness: number
  squint: number
  blink: number
  headPitchDeg: number
  headYawDeg: number
}

export interface GazeFeatureSet {
  stable: number[] // compact 9-D binocular feature vector
  blinkScore: number
  headPose: Pose6DoF
  summary: GazeFeatureSummary
}

export const STABLE_FEATURE_NAMES: readonly string[] = [
  'avgIrisX',
  'avgIrisY',
  'lookHoriz',
  'lookVert',
  'upperLidY',
  'openness',
  'squint',
  'headYaw',
  'headPitch',
]

// Physical scale floors prevent near-constant calibration features (especially head pose when sitting still)
// from getting amplified during z-score normalization; 0.25 * 30 deg = 7.5 deg floor on yaw/pitch.
export const STABLE_MIN_SCALES: readonly number[] = [
  0.025, // avgIrisX
  0.025, // avgIrisY
  0.05,  // lookHoriz
  0.05,  // lookVert
  0.025, // upperLidY
  0.04,  // openness
  0.08,  // squint
  0.25,  // headYaw (7.5 deg)
  0.25,  // headPitch (7.5 deg)
]

export const X_FEATURE_INDICES = [0, 2, 7, 1] as const
export const Y_FEATURE_INDICES = [1, 3, 4, 5, 6, 8, 0] as const
export const Y_CURVE_INDICES = [1, 3, 4] as const

// MediaPipe 478 landmark indices (subject perspective: right eye = viewer's left, left eye = viewer's right).
const RIGHT_OUTER = 33
const RIGHT_INNER = 133
const RIGHT_TOP = 159
const RIGHT_TOP_NEIGHBORS = [159, 158, 160] as const
const RIGHT_BOTTOM = 145
const RIGHT_IRIS_POINTS = [468, 469, 470, 471, 472] as const

const LEFT_INNER = 362
const LEFT_OUTER = 263
const LEFT_TOP = 386
const LEFT_TOP_NEIGHBORS = [386, 385, 387] as const
const LEFT_BOTTOM = 374
const LEFT_IRIS_POINTS = [473, 474, 475, 476, 477] as const

/** Converts normalized [0..1] MediaPipe landmarks into video-pixel [x, y, z] coordinates for HeadPoseTracker. */
export function scaleLandmarks(
  normalized: readonly NormalizedLandmarkLike[],
  videoWidth: number,
  videoHeight: number,
): Landmark[] {
  return normalized.map((lm) => [lm.x * videoWidth, lm.y * videoHeight, lm.z * videoWidth])
}

/** Extracts 6-DoF rotation (degrees) and translation from MediaPipe's 4x4 facial transformation matrix. */
export function matrixToPose6DoF(data: readonly number[] | Float32Array): Pose6DoF {
  if (data.length < 16) {
    return { yawDeg: 0, pitchDeg: 0, rollDeg: 0, tx: 0, ty: 0, tz: 0 }
  }
  const colMajorBottom = Math.abs(data[3]!) + Math.abs(data[7]!) + Math.abs(data[11]!)
  const rowMajorBottom = Math.abs(data[12]!) + Math.abs(data[13]!) + Math.abs(data[14]!)
  const isColumnMajor = colMajorBottom <= rowMajorBottom
  const at = (r: number, c: number) => (isColumnMajor ? data[c * 4 + r]! : data[r * 4 + c]!)

  const r00 = at(0, 0)
  const r10 = at(1, 0)
  const r20 = at(2, 0)
  const r21 = at(2, 1)
  const r22 = at(2, 2)
  const yawRad = Math.atan2(-r20, Math.hypot(r00, r10))
  const pitchRad = Math.atan2(r21, r22)
  const rollRad = Math.atan2(r10, r00)
  const radToDeg = 180 / Math.PI
  return {
    yawDeg: yawRad * radToDeg,
    pitchDeg: pitchRad * radToDeg,
    rollDeg: rollRad * radToDeg,
    tx: at(0, 3),
    ty: at(1, 3),
    tz: at(2, 3),
  }
}

export function extractGazeFeatures(
  result: FaceResultLike,
  videoWidth: number,
  videoHeight: number,
): GazeFeatureSet | null {
  const lms = result.faceLandmarks[0]
  if (!lms || lms.length < 478 || videoWidth <= 0 || videoHeight <= 0) return null

  const right = irisMetrics(
    lms,
    RIGHT_OUTER,
    RIGHT_INNER,
    RIGHT_TOP,
    RIGHT_BOTTOM,
    RIGHT_TOP_NEIGHBORS,
    RIGHT_IRIS_POINTS,
    videoWidth,
    videoHeight,
  )
  const left = irisMetrics(
    lms,
    LEFT_INNER,
    LEFT_OUTER,
    LEFT_TOP,
    LEFT_BOTTOM,
    LEFT_TOP_NEIGHBORS,
    LEFT_IRIS_POINTS,
    videoWidth,
    videoHeight,
  )
  if (!right || !left) return null

  const avgIrisX = (left.irisX + right.irisX) / 2
  const avgIrisY = (left.irisY + right.irisY) / 2
  const upperLidY = (left.upperLidY + right.upperLidY) / 2
  const openness = (left.openness + right.openness) / 2

  const blends = blendshapeMap(result.faceBlendshapes?.[0]?.categories)
  const blinkScore = Math.max(blends.get('eyeBlinkLeft') ?? 0, blends.get('eyeBlinkRight') ?? 0)
  const lookHorizL = (blends.get('eyeLookOutLeft') ?? 0) - (blends.get('eyeLookInLeft') ?? 0)
  const lookHorizR = (blends.get('eyeLookInRight') ?? 0) - (blends.get('eyeLookOutRight') ?? 0)
  const lookHorizAvg = (lookHorizL + lookHorizR) / 2
  const lookVertL = (blends.get('eyeLookDownLeft') ?? 0) - (blends.get('eyeLookUpLeft') ?? 0)
  const lookVertR = (blends.get('eyeLookDownRight') ?? 0) - (blends.get('eyeLookUpRight') ?? 0)
  const lookVertAvg = (lookVertL + lookVertR) / 2
  const squintAvg = ((blends.get('eyeSquintLeft') ?? 0) + (blends.get('eyeSquintRight') ?? 0)) / 2

  const matrix = result.facialTransformationMatrixes?.[0]?.data
  const headPose = matrix ? matrixToPose6DoF(matrix) : fallbackPoseFromLandmarks(lms, videoWidth, videoHeight)
  const yaw = headPose.yawDeg / 30
  const pitch = headPose.pitchDeg / 30

  const stable = [
    avgIrisX,
    avgIrisY,
    lookHorizAvg,
    lookVertAvg,
    upperLidY,
    openness,
    squintAvg,
    yaw,
    pitch,
  ]

  return {
    stable,
    blinkScore,
    headPose,
    summary: {
      irisX: avgIrisX,
      irisY: avgIrisY,
      upperLidY,
      lookVert: lookVertAvg,
      openness,
      squint: squintAvg,
      blink: blinkScore,
      headPitchDeg: headPose.pitchDeg,
      headYawDeg: headPose.yawDeg,
    },
  }
}

interface EyeMetrics {
  irisX: number
  irisY: number
  openness: number
  upperLidY: number
}

function nearbyMeanPoint(
  lms: readonly NormalizedLandmarkLike[],
  anchorIdx: number,
  indices: readonly number[],
  width: number,
  height: number,
  maxRadiusPx: number,
): { x: number; y: number } {
  const anchor = lms[anchorIdx]!
  const anchorX = anchor.x * width
  const anchorY = anchor.y * height
  let sumX = 0
  let sumY = 0
  let count = 0
  for (const idx of indices) {
    const lm = lms[idx]
    if (!lm) continue
    const lx = lm.x * width
    const ly = lm.y * height
    if (Math.hypot(lx - anchorX, ly - anchorY) <= maxRadiusPx) {
      sumX += lx
      sumY += ly
      count += 1
    }
  }
  if (count === 0) return { x: anchorX, y: anchorY }
  return { x: sumX / count, y: sumY / count }
}

/**
 * Computes roll- and scale-invariant iris and upper-lid geometry inside an eye.
 * `aIdx` is the leftmost corner in image coordinates (outer right eye, inner left eye), `bIdx` is rightmost.
 */
function irisMetrics(
  lms: readonly NormalizedLandmarkLike[],
  aIdx: number,
  bIdx: number,
  topIdx: number,
  bottomIdx: number,
  topNeighbors: readonly number[],
  irisPoints: readonly number[],
  width: number,
  height: number,
): EyeMetrics | null {
  const ax = lms[aIdx]!.x * width
  const ay = lms[aIdx]!.y * height
  const bx = lms[bIdx]!.x * width
  const by = lms[bIdx]!.y * height
  const dx = bx - ax
  const dy = by - ay
  const eyeWidth = Math.hypot(dx, dy)
  if (eyeWidth < 2) return null

  const ux = dx / eyeWidth
  const uy = dy / eyeWidth
  const vx = -uy
  const vy = ux
  const cx = (ax + bx) / 2
  const cy = (ay + by) / 2

  const irisCenter = nearbyMeanPoint(lms, irisPoints[0]!, irisPoints, width, height, eyeWidth * 0.48)
  const ix = irisCenter.x - cx
  const iy = irisCenter.y - cy
  const irisX = (ix * ux + iy * uy) / eyeWidth
  const irisY = (ix * vx + iy * vy) / eyeWidth

  const topPt = nearbyMeanPoint(lms, topIdx, topNeighbors, width, height, eyeWidth * 0.45)
  const upperLidY = ((topPt.x - cx) * vx + (topPt.y - cy) * vy) / eyeWidth

  const lidGap = Math.hypot((lms[topIdx]!.x - lms[bottomIdx]!.x) * width, (lms[topIdx]!.y - lms[bottomIdx]!.y) * height)
  const openness = lidGap / eyeWidth
  return { irisX, irisY, openness, upperLidY }
}

function blendshapeMap(categories: readonly BlendshapeCategoryLike[] | undefined): Map<string, number> {
  const map = new Map<string, number>()
  if (!categories) return map
  for (const cat of categories) map.set(cat.categoryName, cat.score)
  return map
}

function fallbackPoseFromLandmarks(
  lms: readonly NormalizedLandmarkLike[],
  width: number,
  height: number,
): Pose6DoF {
  const cx = ((lms[RIGHT_OUTER]!.x + lms[LEFT_OUTER]!.x) / 2 - 0.5) * 20
  const cy = ((lms[RIGHT_OUTER]!.y + lms[LEFT_OUTER]!.y) / 2 - 0.5) * 20
  const iodPx = Math.hypot((lms[LEFT_OUTER]!.x - lms[RIGHT_OUTER]!.x) * width, (lms[LEFT_OUTER]!.y - lms[RIGHT_OUTER]!.y) * height)
  const rollRad = Math.atan2((lms[LEFT_OUTER]!.y - lms[RIGHT_OUTER]!.y) * height, (lms[LEFT_OUTER]!.x - lms[RIGHT_OUTER]!.x) * width)
  return {
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: (rollRad * 180) / Math.PI,
    tx: cx,
    ty: cy,
    tz: iodPx > 1 ? -width / (iodPx * 0.15) : -50,
  }
}
