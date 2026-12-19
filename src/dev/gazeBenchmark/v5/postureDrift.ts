// Tracks head posture and distance drift relative to calibration posture, without modifying reading UI.
import type { Pose6DoF } from './faceFeatures.ts'

export interface DriftMetrics {
  angleDriftDeg: number
  distDriftNorm: number
}

export class PostureDriftMonitor {
  private samples: Pose6DoF[] = []
  private baseline: Pose6DoF | null = null

  get hasBaseline(): boolean {
    return this.baseline !== null
  }

  recordCalibrationPose(pose: Pose6DoF): void {
    this.samples.push(pose)
  }

  finalizeBaseline(): void {
    if (this.samples.length === 0) {
      this.baseline = null
      return
    }
    this.baseline = {
      yawDeg: median(this.samples.map((s) => s.yawDeg)),
      pitchDeg: median(this.samples.map((s) => s.pitchDeg)),
      rollDeg: median(this.samples.map((s) => s.rollDeg)),
      tx: median(this.samples.map((s) => s.tx)),
      ty: median(this.samples.map((s) => s.ty)),
      tz: median(this.samples.map((s) => s.tz)),
    }
    this.samples = []
  }

  measure(pose: Pose6DoF): DriftMetrics | null {
    if (!this.baseline) return null
    const angleDriftDeg = Math.hypot(pose.yawDeg - this.baseline.yawDeg, pose.pitchDeg - this.baseline.pitchDeg)
    const refDist = Math.max(20, Math.abs(this.baseline.tz))
    const shift3D = Math.hypot(pose.tx - this.baseline.tx, pose.ty - this.baseline.ty, pose.tz - this.baseline.tz)
    return {
      angleDriftDeg,
      distDriftNorm: shift3D / refDist,
    }
  }

  reset(): void {
    this.samples = []
    this.baseline = null
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
