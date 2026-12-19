import { describe, expect, it } from 'vitest'
import type { Signal } from '../types.ts'
import {
  CALIBRATION_SPOTS,
  CHECK_SPOTS,
  GazeTracker,
  gazeErrorPx,
  gazeCorrection,
  isSingleColumn,
  locateParagraphInLayout,
  type ViewportLayout,
} from './gaze.ts'

const T0 = 1_000_000
const FRAME_MS = 100 // 10 frames a second

/** Feeds a tracker one frame per `frameMs`: each item is a paragraph id, null (on no paragraph) or 'none' (no gaze). */
function run(frames: (string | null | 'none')[], tracker = new GazeTracker(), start = T0, frameMs = FRAME_MS) {
  const signals: Signal[] = []
  frames.forEach((frame, i) => {
    const gaze = frame === 'none' ? null : { paragraphId: frame, onScreen: true }
    const signal = tracker.frame(start + i * frameMs, gaze)
    if (signal) signals.push(signal)
  })
  return signals
}

function paragraphs(signals: Signal[]) {
  return signals.map((signal) => (signal.type === 'gaze' ? signal.paragraphId : 'not gaze'))
}

describe('GazeTracker', () => {
  it('waits for a few frames, then sends the paragraph they agree on', () => {
    expect(run(['p1', 'p1'])).toEqual([])
    expect(run(['p1', 'p1', 'p1'])).toEqual([{ type: 'gaze', at: T0 + 200, paragraphId: 'p1', onScreen: true }])
  })

  it('sends again only when the agreed paragraph changes, straight from one to the next', () => {
    const signals = run([...Array(10).fill('p1'), ...Array(10).fill('p2')])
    expect(paragraphs(signals)).toEqual(['p1', 'p2'])
  })

  it('ignores a stray frame on another paragraph', () => {
    const frames = ['p3', 'p3', 'p3', 'p4', 'p3', 'p3', 'p3', 'p3', 'p5', 'p3', 'p3', 'p3']
    expect(paragraphs(run(frames))).toEqual(['p3'])
  })

  it('stays on its paragraph, never the other one or unsure, when the frames split between two, as on a boundary', () => {
    const frames = [...Array(10).fill('p3'), ...Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 'p4' : 'p3'))]
    expect(paragraphs(run(frames))).toEqual(['p3'])
  })

  it('becomes unsure (null) once the frames scatter and its paragraph falls below 40% of them', () => {
    const scattered = Array.from({ length: 10 }, (_, i) => ['p2', 'p3', 'p4'][i % 3])
    const signals = run([...Array(10).fill('p1'), ...scattered])
    expect(paragraphs(signals)).toEqual(['p1', null])
    expect(signals[1].at).toBe(T0 + 1600) // the 7th scattered frame leaves p1 with 3 of the last 10
  })

  it("doesn't count frames on no paragraph (a margin, the gap between two) against the one being read", () => {
    // 2 in 5 on p2, the rest on none, as in the webcam test while reading one paragraph
    const frames = Array.from({ length: 30 }, (_, i) => (i % 5 === 0 || i % 5 === 2 ? 'p2' : null))
    expect(paragraphs(run(frames))).toEqual([null, 'p2']) // unsure only until 3 frames have landed on p2
  })

  it('needs a quarter of the frames on a paragraph, so a few strays while the eyes are elsewhere count for nothing', () => {
    // 50 frames a second, as in the webcam test: 1 in 5 on p2 is 10 frames a second, yet only a fifth of them.
    const everyFifth = Array.from({ length: 150 }, (_, i) => (i % 5 === 4 ? 'p2' : null))
    expect(paragraphs(run(everyFifth, new GazeTracker(), T0, 20))).toEqual([null])
    const everyThird = Array.from({ length: 150 }, (_, i) => (i % 3 === 0 ? 'p2' : null))
    expect(paragraphs(run(everyThird, new GazeTracker(), T0, 20))).toEqual([null, 'p2'])
  })

  it('counts frames with no gaze as off the screen, and becomes unsure once too few are on a paragraph', () => {
    const signals = run([...Array(10).fill('p1'), ...Array(10).fill('none')])
    expect(signals.slice(1)).toEqual([
      { type: 'gaze', at: T0 + 1500, paragraphId: 'p1', onScreen: false }, // 4 of the last 10 still on p1
      { type: 'gaze', at: T0 + 1700, paragraphId: null, onScreen: false }, // 2 of the last 10
    ])
  })

  it('reports gaze off the screen', () => {
    const tracker = new GazeTracker()
    for (let i = 0; i < 10; i++) tracker.frame(T0 + i * FRAME_MS, { paragraphId: null, onScreen: false })
    expect(tracker.frame(T0 + 1000, { paragraphId: null, onScreen: false })).toBeNull()
    const signals = run(Array(3).fill('none'), new GazeTracker())
    expect(signals).toEqual([{ type: 'gaze', at: T0 + 200, paragraphId: null, onScreen: false }])
  })

  it('sends the same paragraph again after a reset', () => {
    const tracker = new GazeTracker()
    expect(paragraphs(run(Array(5).fill('p2'), tracker))).toEqual(['p2'])
    tracker.reset()
    expect(paragraphs(run(Array(5).fill('p2'), tracker, T0 + 10_000))).toEqual(['p2'])
  })

  it('looks only at the last second of frames', () => {
    const tracker = new GazeTracker()
    run(Array(10).fill('p1'), tracker)
    // After a long gap with no frames (a slow laptop), three new frames decide on their own.
    expect(paragraphs(run(Array(3).fill('p7'), tracker, T0 + 5000))).toEqual(['p7'])
  })

  it('switches promptly after a sustained fixation on a sequential, reread, or jumped paragraph', () => {
    const frameMs = 33 // ~30 Hz webcam stream
    const frames = [
      ...Array(30).fill('p1'), // 1 full window on p1
      ...Array(10).fill('p2'), // sequential advance
      ...Array(10).fill('p1'), // reread backwards
      ...Array(10).fill('p5'), // intentional jump
    ]
    const signals = run(frames, new GazeTracker(), T0, frameMs)
    expect(paragraphs(signals)).toEqual(['p1', 'p2', 'p1', 'p5'])
    // Each transition should happen near ~231 ms (8 frames at 33 ms: 7 * 33 = 231 ms >= 200 ms), well under 600 ms.
    expect(signals[1]!.at - (T0 + 30 * frameMs)).toBeLessThan(300)
    expect(signals[2]!.at - (T0 + 40 * frameMs)).toBeLessThan(300)
    expect(signals[3]!.at - (T0 + 50 * frameMs)).toBeLessThan(300)
  })

  it('does not switch early on a brief glance shorter than the sustained transition threshold', () => {
    const frameMs = 33
    const frames = [
      ...Array(30).fill('p1'),
      ...Array(4).fill('p2'), // 3 * 33 = 99 ms < 200 ms
      ...Array(10).fill('p1'),
    ]
    expect(paragraphs(run(frames, new GazeTracker(), T0, frameMs))).toEqual(['p1'])
  })
})

describe('gazeErrorPx', () => {
  it('is the median distance across all the dots', () => {
    const error = gazeErrorPx([
      { target: { x: 100, y: 100 }, predictions: [{ x: 130, y: 140 }, { x: 100, y: 110 }, { x: 100, y: 140 }] }, // 50, 10, 40
      { target: { x: 500, y: 300 }, predictions: [{ x: 500, y: 330 }, { x: 800, y: 700 }, { x: 520, y: 300 }] }, // 30, 500, 20
      { target: { x: 300, y: 600 }, predictions: [{ x: 320, y: 600 }, { x: 300, y: 625 }, { x: 335, y: 600 }] }, // 20, 25, 35
    ])
    expect(error).toBe(30)
  })

  it('averages the middle two of an even count', () => {
    const error = gazeErrorPx([{ target: { x: 0, y: 0 }, predictions: [{ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 }, { x: 40, y: 0 }] }])
    expect(error).toBe(25)
  })

  it('is null when any dot has too few predictions to tell', () => {
    expect(gazeErrorPx([{ target: { x: 0, y: 0 }, predictions: [{ x: 1, y: 1 }] }])).toBeNull()
    expect(gazeErrorPx([])).toBeNull()
    const near = { target: { x: 0, y: 0 }, predictions: Array(20).fill({ x: 5, y: 0 }) }
    expect(gazeErrorPx([near, near, { target: { x: 900, y: 500 }, predictions: [{ x: 900, y: 500 }, { x: 900, y: 500 }] }])).toBeNull()
  })

  it('fails a model that always guesses the middle of the window', () => {
    const width = 1366
    const height = 660
    const middle = { x: width / 2, y: height / 2 }
    const checks = CHECK_SPOTS.map((spot) => ({
      target: { x: spot.x * width, y: spot.y * height },
      predictions: Array(10).fill(middle),
    }))
    expect(gazeErrorPx(checks)).toBeGreaterThan(150)
  })
})

describe('dot spots', () => {
  it('puts 17 distinct calibration dots on RealEye’s grid, and no check dot on one of them', () => {
    expect(CALIBRATION_SPOTS).toHaveLength(17)
    expect(new Set(CALIBRATION_SPOTS.map((spot) => `${spot.x},${spot.y}`)).size).toBe(17)
    for (const check of CHECK_SPOTS) {
      expect(CALIBRATION_SPOTS.some((spot) => spot.x === check.x && spot.y === check.y)).toBe(false)
    }
  })
})

describe('locateParagraphInLayout', () => {
  const singleColLayout: ViewportLayout = {
    viewport: { left: 60, right: 960, top: 40, bottom: 720 },
    paragraphs: [
      { id: 'p0', index: 0, left: 260, right: 760, top: 80, bottom: 200 },
      { id: 'p1', index: 1, left: 260, right: 760, top: 230, bottom: 360 },
      { id: 'p2', index: 2, left: 260, right: 760, top: 390, bottom: 520 },
    ],
  }

  const twoColLayout: ViewportLayout = {
    viewport: { left: 60, right: 960, top: 40, bottom: 720 },
    paragraphs: [
      { id: 'left0', index: 0, left: 100, right: 460, top: 100, bottom: 300 },
      { id: 'right0', index: 1, left: 520, right: 880, top: 100, bottom: 300 },
    ],
  }

  it('distinguishes single-column from two-column layouts', () => {
    expect(isSingleColumn(singleColLayout.paragraphs)).toBe(true)
    expect(isSingleColumn(twoColLayout.paragraphs)).toBe(false)
  })

  it('tolerates horizontal margin drift in single-column views but returns null outside the viewport', () => {
    // 140 px left of the text column, still inside the reading viewport
    expect(locateParagraphInLayout({ x: 120, y: 290 }, singleColLayout)).toBe('p1')
    // Over the BuddyPanel on the right (outside viewport)
    expect(locateParagraphInLayout({ x: 1050, y: 290 }, singleColLayout)).toBeNull()
    // Far below the last paragraph (beyond vertical margin)
    expect(locateParagraphInLayout({ x: 500, y: 650 }, singleColLayout)).toBeNull()
  })

  it('keeps side-by-side columns separate in two-column PDFs', () => {
    expect(locateParagraphInLayout({ x: 250, y: 200 }, twoColLayout)).toBe('left0')
    expect(locateParagraphInLayout({ x: 700, y: 200 }, twoColLayout)).toBe('right0')
    // Far outside right column beyond multi-column horizontal margin
    expect(locateParagraphInLayout({ x: 940, y: 200 }, twoColLayout)).toBeNull()
  })

  it('applies vertical tolerance across top and bottom viewport edges without loosening horizontal bounds', () => {
    const edgeLayout: ViewportLayout = {
      viewport: { left: 60, right: 960, top: 40, bottom: 720 },
      paragraphs: [
        { id: 'pTop', index: 0, left: 260, right: 760, top: 50, bottom: 180 },
        { id: 'pBottom', index: 1, left: 260, right: 760, top: 560, bottom: 710 },
      ],
    }
    expect(locateParagraphInLayout({ x: 500, y: 10 }, edgeLayout)).toBe('pTop')
    expect(locateParagraphInLayout({ x: 500, y: 750 }, edgeLayout)).toBe('pBottom')
    // Beyond GAZE_MARGIN_Y_PX (48 px) past the viewport/paragraph edge returns null
    expect(locateParagraphInLayout({ x: 500, y: 769 }, edgeLayout)).toBeNull()
    // Outside horizontal viewport still returns null even inside vertical tolerance
    expect(locateParagraphInLayout({ x: 970, y: 750 }, edgeLayout)).toBeNull()
  })
})

describe('gaze bias correction', () => {
  function checks(offsets: number[]) {
    return offsets.map((offset, i) => ({
      target: { x: i * 250, y: 200 },
      predictions: [-2, 0, 2].map(jitter => ({ x: i * 250 + offset + jitter, y: 200 })),
    }))
  }

  it('corrects consistent bias without letting one spot dominate', () => {
    expect(gazeCorrection(checks([40, 42, 41]))).toEqual({ x: -41, y: 0 })
    expect(gazeCorrection(checks([0, 0, 90]))).toEqual({ x: 0, y: 0 })
    expect(gazeCorrection(checks([70, 72, -50]))).toEqual({ x: 0, y: 0 })
  })
  it('requires all check dots and caps the shift', () => {
    expect(gazeCorrection(checks([40, 40]))).toEqual({ x: 0, y: 0 })
    expect(gazeCorrection(checks([120, 120, 120])).x).toBe(-80)
  })
})
