// Gaze at paragraph level. Each frame's gaze point is matched to the nearest visible paragraph (with wide
// horizontal tolerance in single-column views and tighter tolerance for two-column PDFs), then smoothed by
// windowed majority voting with hysteresis so edge jitter doesn't flicker to unsure.
import type { EpochMs, Signal } from '../types.ts'
import {
  GAZE_AGREE_SHARE,
  GAZE_MARGIN_Y_PX,
  GAZE_MIN_HIT_SHARE,
  GAZE_MIN_SAMPLES,
  GAZE_MULTI_COL_MARGIN_X_PX,
  GAZE_ON_SCREEN_SHARE,
  GAZE_SINGLE_COL_MARGIN_X_PX,
  GAZE_TRANSITION_MS,
  GAZE_WINDOW_MS,
} from './thresholds.ts'

export interface Point {
  x: number
  y: number
}

export interface ParagraphRect {
  id: string
  index: number
  left: number
  right: number
  top: number
  bottom: number
}

export interface ViewportLayout {
  viewport: { left: number; right: number; top: number; bottom: number }
  paragraphs: ParagraphRect[]
}

/**
 * Where the calibration dots go, as fractions of the window: RealEye's exact 17-point grid
 * (4x4 uniform grid from 0.05 to 0.95 plus the centre).
 */
export const CALIBRATION_SPOTS: Point[] = [
  { x: 0.05, y: 0.05 },
  { x: 0.35, y: 0.05 },
  { x: 0.65, y: 0.05 },
  { x: 0.95, y: 0.05 },
  { x: 0.05, y: 0.35 },
  { x: 0.35, y: 0.35 },
  { x: 0.65, y: 0.35 },
  { x: 0.95, y: 0.35 },
  { x: 0.05, y: 0.65 },
  { x: 0.35, y: 0.65 },
  { x: 0.65, y: 0.65 },
  { x: 0.95, y: 0.65 },
  { x: 0.05, y: 0.95 },
  { x: 0.35, y: 0.95 },
  { x: 0.65, y: 0.95 },
  { x: 0.95, y: 0.95 },
  { x: 0.5, y: 0.5 },
]

/**
 * Where the accuracy check's dots go: none on a calibration spot, and not all at the centre, since a model that
 * always guesses the middle of the window would pass a check made only there.
 */
export const CHECK_SPOTS: Point[] = [
  { x: 0.3, y: 0.3 },
  { x: 0.7, y: 0.35 },
  { x: 0.35, y: 0.75 },
]

/** A frame's gaze, located: the paragraph under it (null if none) and whether it was inside the window. */
export interface LocatedGaze {
  paragraphId: string | null
  onScreen: boolean
}

interface Sample extends LocatedGaze {
  at: EpochMs
}

/** True when visible paragraph boxes stack vertically with no side-by-side column overlap. */
export function isSingleColumn(paragraphs: readonly ParagraphRect[]): boolean {
  for (let i = 0; i < paragraphs.length; i++) {
    for (let j = i + 1; j < paragraphs.length; j++) {
      const a = paragraphs[i]!
      const b = paragraphs[j]!
      if (a.id === b.id) continue
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      const disjointX = a.right + 4 <= b.left || b.right + 4 <= a.left
      if (overlapY > 4 && disjointX) return false
    }
  }
  return true
}

/**
 * Finds the paragraph nearest `point` inside the reading viewport. Single-column views tolerate wider horizontal
 * noise so eyes near a margin stay on their paragraph; two-column PDFs use tighter horizontal bounds to separate columns.
 */
export function locateParagraphInLayout(point: Point, layout: ViewportLayout): string | null {
  const { viewport, paragraphs } = layout
  if (
    paragraphs.length === 0 ||
    point.x < viewport.left ||
    point.x > viewport.right ||
    point.y < viewport.top - GAZE_MARGIN_Y_PX ||
    point.y > viewport.bottom + GAZE_MARGIN_Y_PX
  ) {
    return null
  }
  const singleCol = isSingleColumn(paragraphs)
  const maxX = singleCol ? GAZE_SINGLE_COL_MARGIN_X_PX : GAZE_MULTI_COL_MARGIN_X_PX
  const maxY = GAZE_MARGIN_Y_PX

  let bestId: string | null = null
  let bestScore = Infinity
  for (const p of paragraphs) {
    const dx = Math.max(p.left - point.x, 0, point.x - p.right)
    const dy = Math.max(p.top - point.y, 0, point.y - p.bottom)
    if (dx > maxX || dy > maxY) continue
    // In single-column views, paragraphs stack vertically so score primarily by vertical distance.
    const score = singleCol ? dy + dx * 0.05 : Math.hypot(dx, dy)
    if (score < bestScore) {
      bestScore = score
      bestId = p.id
    }
  }
  return bestId
}

export class GazeTracker {
  private samples: Sample[] = []
  private sent: LocatedGaze | null = null

  get currentParagraphId(): string | null {
    return this.sent?.paragraphId ?? null
  }

  /**
   * One frame's gaze; null when the frame had no gaze (no face, for example). Returns a gaze Signal when the
   * paragraph the recent frames agree on, or whether they were on the screen, changes.
   */
  frame(at: EpochMs, gaze: LocatedGaze | null): Signal | null {
    this.samples.push({ at, paragraphId: gaze?.paragraphId ?? null, onScreen: gaze?.onScreen ?? false })
    this.samples = this.samples.filter((sample) => at - sample.at < GAZE_WINDOW_MS)
    if (this.samples.length < GAZE_MIN_SAMPLES) return null
    const now = { paragraphId: this.paragraphNow(), onScreen: onScreenShare(this.samples) >= GAZE_ON_SCREEN_SHARE }
    if (this.sent && this.sent.paragraphId === now.paragraphId && this.sent.onScreen === now.onScreen) return null
    this.sent = now
    return { type: 'gaze', at, ...now }
  }

  /**
   * The paragraph the samples on a paragraph agree on. Samples on none (a margin, the gap between paragraphs,
   * off the window) don't vote: with laptop-camera error, many land there while the student reads. Too few on a
   * paragraph, and the eyes are likely elsewhere (a figure, the side panel), so it's unsure. Without agreement,
   * the paragraph already sent stays while it keeps at least the share another one would need to take over:
   * eyes resting near its edge would otherwise flicker to unsure and back, and each return would look like going
   * back to it again.
   */
  private paragraphNow(): string | null {
    const hitSamples = this.samples.filter((sample): sample is Sample & { paragraphId: string } => sample.paragraphId !== null)
    if (hitSamples.length < Math.max(GAZE_MIN_SAMPLES, GAZE_MIN_HIT_SHARE * this.samples.length)) return null
    const sent = this.sent?.paragraphId ?? null
    if (sent !== null) {
      const transitioned = sustainedTransition(hitSamples, sent)
      if (transitioned !== null) {
        this.samples = this.samples.filter((sample) => sample.at >= transitioned.startedAt)
        return transitioned.paragraphId
      }
    }
    const hits = hitSamples.map((sample) => sample.paragraphId)
    const agreed = agreedParagraph(hits)
    if (agreed !== null) return agreed
    if (sent !== null && share(hits, sent) >= 1 - GAZE_AGREE_SHARE) return sent
    return null
  }

  /** Forgets the recent frames, so the next gaze is sent even if it hasn't changed. */
  reset(): void {
    this.samples = []
    this.sent = null
  }
}

function sustainedTransition(
  hitSamples: readonly (Sample & { paragraphId: string })[],
  currentParagraphId: string,
): { paragraphId: string; startedAt: EpochMs } | null {
  const lastHit = hitSamples[hitSamples.length - 1]
  if (!lastHit || lastHit.paragraphId === currentParagraphId) return null
  let runCount = 0
  let startedAt = lastHit.at
  for (let i = hitSamples.length - 1; i >= 0; i--) {
    const sample = hitSamples[i]!
    if (sample.paragraphId !== lastHit.paragraphId) break
    runCount++
    startedAt = sample.at
  }
  if (runCount < GAZE_MIN_SAMPLES || lastHit.at - startedAt < GAZE_TRANSITION_MS) return null
  return { paragraphId: lastHit.paragraphId, startedAt }
}

/** The paragraph at least GAZE_AGREE_SHARE of the hits are on; null if none is. */
function agreedParagraph(hits: string[]): string | null {
  const counts = new Map<string, number>()
  for (const id of hits) counts.set(id, (counts.get(id) ?? 0) + 1)
  for (const [id, count] of counts) {
    if (count / hits.length >= GAZE_AGREE_SHARE) return id
  }
  return null
}

function share(hits: string[], paragraphId: string): number {
  return hits.filter((id) => id === paragraphId).length / hits.length
}

function onScreenShare(samples: Sample[]): number {
  return samples.filter((sample) => sample.onScreen).length / samples.length
}

/**
 * How far off the gaze is, in pixels: the median distance of the predictions from the dot the student was
 * looking at, across all the check's dots. Null when any dot has too few predictions to tell, since a check
 * made at one dot only could pass a model that always guesses near it.
 */
export function gazeErrorPx(checks: { target: Point; predictions: Point[] }[]): number | null {
  if (checks.length === 0 || checks.some(({ predictions }) => predictions.length < GAZE_MIN_SAMPLES)) return null
  const distances = checks.flatMap(({ target, predictions }) =>
    predictions.map((point) => Math.hypot(point.x - target.x, point.y - target.y)),
  )
  distances.sort((a, b) => a - b)
  const middle = Math.floor(distances.length / 2)
  return distances.length % 2 === 1 ? distances[middle]! : (distances[middle - 1]! + distances[middle]!) / 2
}

const MAX_CORRECTION_PX = 80
const MIN_IMPROVEMENT_PX = 8

export function gazeCorrection(checks: { target: Point; predictions: Point[] }[]): Point {
  const none = { x: 0, y: 0 }
  if (checks.length < 3 || checks.some((c) => c.predictions.length < GAZE_MIN_SAMPLES)) return none
  function median(values: number[]) {
    values.sort((a, b) => a - b)
    return (values[Math.floor((values.length - 1) / 2)]! + values[Math.floor(values.length / 2)]!) / 2
  }
  const offsets = checks.map(({ target, predictions }) => ({
    x: target.x - median(predictions.map((p) => p.x)),
    y: target.y - median(predictions.map((p) => p.y)),
  }))
  function estimate(points: Point[]) {
    const x = median(points.map((p) => p.x)),
      y = median(points.map((p) => p.y))
    const scale = Math.min(1, MAX_CORRECTION_PX / Math.hypot(x, y))
    return { x: x * scale, y: y * scale }
  }
  // Each spot must benefit from the other spots alone. A bad corner mustn't shift the whole page.
  for (const [i, check] of checks.entries()) {
    const delta = estimate(offsets.filter((_, j) => j !== i))
    const corrected = check.predictions.map((p) => ({ x: p.x + delta.x, y: p.y + delta.y }))
    const gain = gazeErrorPx([check])! - gazeErrorPx([{ target: check.target, predictions: corrected }])!
    if (!Number.isFinite(gain) || gain < MIN_IMPROVEMENT_PX) return none
  }
  return estimate(offsets)
}
