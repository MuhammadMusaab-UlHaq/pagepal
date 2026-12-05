// Head pose from the face tracker's landmarks: which way the face points, and whether that is still towards the
// screen. Plain TypeScript with no DOM; the caller passes in the time, so tests can feed it made-up faces.
import type { EpochMs, Signal } from '../types.ts'
import { HEAD_TILT_PITCH_DEG, HEAD_TURN_YAW_DEG, POSE_BASELINE_S, POSE_HOLD_MS } from './thresholds.ts'

export type HeadPose = Extract<Signal, { type: 'headPose' }>['pose']

/**
 * One of the 468 MediaPipe Face Mesh landmarks, [x, y, z] in video pixels: x to the right of the camera's
 * picture (not mirrored), y down, and z away from the camera on about the same scale (the nose tip is the most
 * negative).
 */
export type Landmark = readonly number[]

// Landmark numbers. Right and left are the student's own, so the right eye is on the left of the picture.
const RIGHT_EYE_OUTER_CORNER = 33
const LEFT_EYE_OUTER_CORNER = 263
const FOREHEAD_TOP = 10
const CHIN = 152

export interface HeadAngles {
  yawDeg: number   // positive: turned towards the student's left
  pitchDeg: number // positive: tilted down
}

/** A pose that has held, and when it began. */
export interface HeldPose {
  pose: HeadPose
  since: EpochMs
}

/**
 * Which way the face points: the normal of the plane through the line between the outer eye corners and the
 * line from the top of the forehead to the chin. Yaw is that direction's angle left or right of the camera's
 * axis, and pitch its angle above or below. A face looking straight at the camera doesn't read exactly 0, so
 * compare with the student's own neutral pose.
 */
export function headAngles(points: readonly Landmark[]): HeadAngles {
  const across = minus(points[LEFT_EYE_OUTER_CORNER], points[RIGHT_EYE_OUTER_CORNER])
  const down = minus(points[CHIN], points[FOREHEAD_TOP])
  const [x, y, z] = cross(down, across) // towards the camera: (0, 0, -1) for a face straight on
  return { yawDeg: degrees(Math.atan2(x, -z)), pitchDeg: degrees(Math.atan2(y, Math.hypot(x, z))) }
}

export function classifyPose(angles: HeadAngles, neutral: HeadAngles): 'facing' | 'turnedAway' {
  const turned = Math.abs(angles.yawDeg - neutral.yawDeg) > HEAD_TURN_YAW_DEG
  const tilted = Math.abs(angles.pitchDeg - neutral.pitchDeg) > HEAD_TILT_PITCH_DEG
  return turned || tilted ? 'turnedAway' : 'facing'
}

/**
 * Turns the face tracker's frames into head poses for the context layer, one tracker per camera start. The
 * neutral pose is the median over the first POSE_BASELINE_S of frames with a face, with no gap longer than
 * POSE_HOLD_MS: the student has just started a session or turned the camera on, so is facing the screen, and
 * until then a face counts as facing. A new pose is reported only once it has held for POSE_HOLD_MS, with the
 * time it began.
 */
export class HeadPoseTracker {
  private neutral: HeadAngles | null = null
  private neutralSamples: HeadAngles[] = []
  private neutralFrom: EpochMs | null = null
  private lastFaceAt: EpochMs = 0
  private reported: HeadPose | null = null
  private candidate: HeadPose | null = null
  private candidateSince: EpochMs = 0

  /** Whether the neutral pose has been learnt from POSE_BASELINE_S of face frames. */
  get hasBaseline(): boolean {
    return this.neutral !== null
  }

  /** One frame; `points` is null when it found no face. Returns the pose that has just held long enough, if any. */
  frame(at: EpochMs, points: readonly Landmark[] | null): HeldPose | null {
    // A neutral pose from a few stray frames either side of a gap would be no one's normal pose.
    if (this.neutral === null && this.neutralFrom !== null && at - this.lastFaceAt > POSE_HOLD_MS) this.restartBaseline()
    const pose = points === null ? 'noFace' : this.facePose(headAngles(points), at)
    if (pose !== this.candidate) {
      this.candidate = pose
      this.candidateSince = at
    }
    if (pose === this.reported || at - this.candidateSince < POSE_HOLD_MS) return null
    this.reported = pose
    return { pose, since: this.candidateSince }
  }

  /** Starts over, but keeps the neutral pose, so the next pose that holds is reported even if it is the same. */
  forgetPose(): void {
    this.reported = null
    this.candidate = null
  }

  /** Learns the neutral pose again from the next frames with a face, for when the student has just settled. */
  restartBaseline(): void {
    this.neutral = null
    this.neutralSamples = []
    this.neutralFrom = null
  }

  private facePose(angles: HeadAngles, at: EpochMs): 'facing' | 'turnedAway' {
    this.lastFaceAt = at
    if (this.neutral) return classifyPose(angles, this.neutral)
    this.neutralFrom ??= at
    this.neutralSamples.push(angles)
    if (at - this.neutralFrom >= POSE_BASELINE_S * 1000) {
      this.neutral = {
        yawDeg: median(this.neutralSamples.map((sample) => sample.yawDeg)),
        pitchDeg: median(this.neutralSamples.map((sample) => sample.pitchDeg)),
      }
      this.neutralSamples = []
    }
    return 'facing'
  }
}

function minus(a: Landmark, b: Landmark): number[] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function degrees(radians: number): number {
  return (radians * 180) / Math.PI
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
