import { describe, expect, it } from 'vitest'
import { classifyPose, headAngles, HeadPoseTracker, type HeadPose, type Landmark } from './headPose.ts'

// From the face tracker, for a real photo of a face looking at the camera: nose tip, the outer corners of the
// student's right and left eyes, the top of the forehead and the chin.
const FRONTAL: Record<number, Landmark> = {
  1: [383.8, 284.3, -54.1],
  33: [295.6, 214.2, -0.9],
  263: [446.4, 205.5, 18.6],
  10: [369.8, 121.3, -36.9],
  152: [383.3, 390.2, 25.4],
}
const CENTRE = [0, 1, 2].map((axis) => {
  const values = Object.values(FRONTAL).map((point) => point[axis])
  return values.reduce((sum, value) => sum + value, 0) / values.length
})

/**
 * The frontal face, tilted down by `pitchDeg` and then turned towards the student's left (the right of the
 * picture) by `yawDeg`, around its centre.
 */
function face({ yawDeg = 0, pitchDeg = 0 } = {}): Landmark[] {
  const yaw = (yawDeg * Math.PI) / 180
  const pitch = (pitchDeg * Math.PI) / 180
  const points: Landmark[] = Array.from({ length: 468 }, () => CENTRE)
  for (const [index, point] of Object.entries(FRONTAL)) {
    const [x, y, z] = point.map((value, axis) => value - CENTRE[axis])
    const tiltedY = y * Math.cos(pitch) - z * Math.sin(pitch)
    const tiltedZ = y * Math.sin(pitch) + z * Math.cos(pitch)
    const turnedX = x * Math.cos(yaw) - tiltedZ * Math.sin(yaw)
    const turnedZ = x * Math.sin(yaw) + tiltedZ * Math.cos(yaw)
    points[Number(index)] = [turnedX + CENTRE[0], tiltedY + CENTRE[1], turnedZ + CENTRE[2]]
  }
  return points
}

describe('headAngles', () => {
  const frontal = headAngles(face())

  it('reads how far a face has turned or tilted, to within a degree', () => {
    for (const yawDeg of [-45, -30, -15, 15, 30, 45]) {
      const angles = headAngles(face({ yawDeg }))
      expect(Math.abs(angles.yawDeg - frontal.yawDeg - yawDeg), `yaw ${yawDeg}`).toBeLessThan(1)
      expect(Math.abs(angles.pitchDeg - frontal.pitchDeg), `yaw ${yawDeg}`).toBeLessThan(1)
    }
    for (const pitchDeg of [-40, -20, 20, 40]) {
      const angles = headAngles(face({ pitchDeg }))
      expect(Math.abs(angles.pitchDeg - frontal.pitchDeg - pitchDeg), `pitch ${pitchDeg}`).toBeLessThan(1)
      // The frontal face isn't quite straight on, so a big tilt reads as a little turn as well.
      expect(Math.abs(angles.yawDeg - frontal.yawDeg), `pitch ${pitchDeg}`).toBeLessThan(5)
    }
  })

  it('reads a turn and a tilt together, to within 3 degrees', () => {
    const angles = headAngles(face({ yawDeg: -35, pitchDeg: 25 }))
    expect(Math.abs(angles.yawDeg - frontal.yawDeg + 35)).toBeLessThan(3)
    expect(Math.abs(angles.pitchDeg - frontal.pitchDeg - 25)).toBeLessThan(3)
  })
})

describe('classifyPose', () => {
  const neutral = { yawDeg: 8, pitchDeg: 12 }

  it('counts more than 30 degrees of turn or 25 of tilt from the neutral pose as turned away', () => {
    expect(classifyPose({ yawDeg: 37, pitchDeg: 12 }, neutral)).toBe('facing')
    expect(classifyPose({ yawDeg: 39, pitchDeg: 12 }, neutral)).toBe('turnedAway')
    expect(classifyPose({ yawDeg: -23, pitchDeg: 12 }, neutral)).toBe('turnedAway')
    expect(classifyPose({ yawDeg: 8, pitchDeg: -12 }, neutral)).toBe('facing')
    expect(classifyPose({ yawDeg: 8, pitchDeg: 38 }, neutral)).toBe('turnedAway')
    expect(classifyPose({ yawDeg: 8, pitchDeg: -14 }, neutral)).toBe('turnedAway')
  })
})

describe('HeadPoseTracker', () => {
  /** Frames every 50 ms from `from` up to `to` ms; returns each pose reported: when, the pose, and since when. */
  function feed(tracker: HeadPoseTracker, from: number, to: number, points: Landmark[] | null) {
    const reported: [number, HeadPose, number][] = []
    for (let at = from; at <= to; at += 50) {
      const held = tracker.frame(at, points)
      if (held) reported.push([at, held.pose, held.since])
    }
    return reported
  }

  it('reports facing once a face has been seen for 1 s, from when it was first seen, while it learns the neutral pose', () => {
    const tracker = new HeadPoseTracker()
    expect(feed(tracker, 0, 2000, face())).toEqual([[1000, 'facing', 0]])
  })

  it('judges turning away from the neutral pose of the first 3 s, not from straight at the camera', () => {
    const tracker = new HeadPoseTracker()
    // This student sits turned 20 degrees to the camera, with one stray frame while the neutral pose is learnt.
    expect(feed(tracker, 0, 1450, face({ yawDeg: 20 }))).toEqual([[1000, 'facing', 0]])
    tracker.frame(1500, face({ yawDeg: -40 }))
    feed(tracker, 1550, 3500, face({ yawDeg: 20 }))

    expect(feed(tracker, 4000, 6000, face())).toEqual([]) // 20 degrees from their neutral pose
    expect(feed(tracker, 7000, 9000, face({ yawDeg: -15 }))).toEqual([[8000, 'turnedAway', 7000]])
    expect(feed(tracker, 10_000, 12_000, face({ yawDeg: 20, pitchDeg: 30 }))).toEqual([])
    expect(feed(tracker, 13_000, 15_000, face({ yawDeg: 20 }))).toEqual([[14_000, 'facing', 13_000]])
    expect(feed(tracker, 16_000, 18_000, face({ yawDeg: 20, pitchDeg: -30 }))).toEqual([[17_000, 'turnedAway', 16_000]])
  })

  it('reports a new pose only once it has held for 1 s, so a blink or a hand passing changes nothing', () => {
    const tracker = new HeadPoseTracker()
    feed(tracker, 0, 5000, face())
    expect(feed(tracker, 5050, 5900, null)).toEqual([])
    expect(feed(tracker, 5950, 7000, face())).toEqual([])
    expect(feed(tracker, 7050, 9000, null)).toEqual([[8050, 'noFace', 7050]])
    expect(feed(tracker, 9050, 9500, null)).toEqual([]) // only changes are reported
  })

  it('after forgetPose, reports the next pose that holds even if it is the same', () => {
    const tracker = new HeadPoseTracker()
    feed(tracker, 0, 5000, face())
    feed(tracker, 5050, 7000, null)
    tracker.forgetPose()
    expect(feed(tracker, 60_000, 62_000, null)).toEqual([[61_000, 'noFace', 60_000]])
    expect(feed(tracker, 62_050, 64_000, face({ yawDeg: 45 }))).toEqual([[63_050, 'turnedAway', 62_050]]) // neutral pose kept
  })

  it('learns the neutral pose only from 3 s of face without a long gap', () => {
    const tracker = new HeadPoseTracker()
    tracker.frame(0, face({ yawDeg: 40 })) // a stray frame, then no face for 4 s
    feed(tracker, 50, 4000, null)
    expect(tracker.hasBaseline).toBe(false)
    feed(tracker, 4050, 7500, face()) // the student's real pose
    expect(tracker.hasBaseline).toBe(true)
    expect(feed(tracker, 8000, 10_000, face({ yawDeg: 40 }))).toEqual([[9000, 'turnedAway', 8000]])

    // Also when no frames arrive during the gap (for example while the tab was hidden).
    const hiddenGap = new HeadPoseTracker()
    hiddenGap.frame(0, face({ yawDeg: 40 }))
    hiddenGap.frame(4000, face())
    expect(hiddenGap.hasBaseline).toBe(false)
    feed(hiddenGap, 4050, 7000, face())
    expect(hiddenGap.hasBaseline).toBe(true)
  })

  it('after restartBaseline, learns the neutral pose again from the next frames', () => {
    const tracker = new HeadPoseTracker()
    feed(tracker, 0, 3500, face({ yawDeg: 40 })) // turned to the side while settling in
    expect(tracker.hasBaseline).toBe(true)
    tracker.restartBaseline()
    expect(tracker.hasBaseline).toBe(false)
    feed(tracker, 3550, 7000, face())
    expect(tracker.hasBaseline).toBe(true)
    expect(feed(tracker, 7500, 9500, face({ yawDeg: 40 }))).toEqual([[8500, 'turnedAway', 7500]])
  })
})
