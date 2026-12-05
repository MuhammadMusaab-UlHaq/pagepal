// Browser only: the camera, through WebGazer's face tracker. Each frame becomes a head pose, and a headPose Signal
// goes to the context layer when the pose changes. Once the camera check has calibrated it, each frame's gaze
// is matched to a paragraph too, and a gaze Signal goes out when that changes. Frames go only to the face
// tracker, which runs in this browser. Nothing is recorded, saved or sent: the calibration samples stay in
// WebGazer's memory until resetGaze() or the page closes.
import type { WebGazer } from 'webgazer/dist/webgazer.commonjs2.js'
import type { Signal } from '../types.ts'
import { CHECK_SPOTS, GazeTracker, gazeErrorPx, type LocatedGaze, type Point } from './gaze.ts'
import { HeadPoseTracker, type HeadPose } from './headPose.ts'
import { GAZE_CHECK_S, GAZE_SAMPLE_GAP_MS, GAZE_SAMPLES_PER_DOT } from './thresholds.ts'

export type CameraStatus = 'starting' | 'on' | 'stopping' | 'off' | 'blocked' | 'failed'

export interface CameraCheckState {
  pose: HeadPose | null // null until a pose has held
  baselineSet: boolean
}

const VIDEO_ELEMENT_ID = 'webgazerVideoFeed' // WebGazer's own hidden video, which holds the camera's stream
// WebGazer's end() can't stop a frame already being read, and its next begin() would let that frame's loop carry
// on beside the new one. A frame takes well under this, even on a slow laptop.
const RESTART_GAP_MS = 500
// With the tab showing, frames come many times a second. None for this long means WebGazer's loop has died,
// which it does without a word if its face tracker fails (for example when the graphics card resets).
const NO_FRAMES_LIMIT_MS = 5000
const WATCHDOG_INTERVAL_MS = 1000
// A calibration dot gives up after this long without enough frames with a face, so the student can try again.
const DOT_TIMEOUT_MS = 3000
// The eyes take a moment to reach an accuracy-check dot after it appears, and WebGazer's Kalman filter
// overshoots a long jump for about 25 frames before its predictions settle there.
const GAZE_LAND_MS = 800

let loading: Promise<WebGazer> | null = null
let lastRun: Promise<void> = Promise.resolve() // there is one WebGazer per page, so each start waits for the last to stop
let stream: MediaStream | null = null // while the camera is on
let poseTracker: HeadPoseTracker | null = null // while the camera is on
let checkState: CameraCheckState = { pose: null, baselineSet: false }
let onCheckChange: ((state: CameraCheckState) => void) | null = null
let holdingPoses = false // from Check camera until the check shows, so no pose slips in between
let loaded: WebGazer | null = null
let gazeOn = false // calibrated and accurate enough to use; kept while the page is open, as WebGazer's samples are
let gazeTracker: GazeTracker | null = null // while the camera is on
let dot: { point: Point; left: number; nextAt: number; finish: (recorded: boolean) => void } | null = null
let measuring: Point[] | null = null // gaze predictions for the accuracy check, while it collects them
let calibrationRun = 0 // goes up with each resetGaze(), so an accuracy check still running ends with nothing

/**
 * Turns the camera on. `onStatus` hears 'starting', then 'on', 'blocked' or 'failed' ('failed' also when the
 * camera stops by itself, for example when it's unplugged), and `onSignal` hears each head pose that holds.
 * Aborting `signal` stops everything: `onStatus` hears 'stopping', then 'off' once the camera's light is off,
 * and nothing else.
 */
export function startCamera(
  onSignal: (signal: Signal) => void,
  onStatus: (status: CameraStatus) => void,
  locate: (clientX: number, clientY: number) => string | null, // the paragraph under a point in the window
  signal: AbortSignal,
): void {
  onStatus('starting')
  signal.addEventListener('abort', () => onStatus('stopping'), { once: true })
  lastRun = lastRun.then(async () => {
    try {
      await run(onSignal, onStatus, locate, signal)
    } catch (error) {
      console.error(error)
      if (!signal.aborted) onStatus('failed')
    }
    if (signal.aborted) onStatus('off')
    await new Promise((resolve) => setTimeout(resolve, RESTART_GAP_MS))
  })
}

/** The student wants to set their reading posture again in the camera check. */
export function restartPoseBaseline(): void {
  poseTracker?.restartBaseline()
  setCheckState({ pose: checkState.pose, baselineSet: false })
}

/** The context layer has forgotten what the camera told it (after the laptop slept), so the next pose and gaze are sent. */
export function forgetPose(): void {
  poseTracker?.forgetPose()
  gazeTracker?.reset()
}

/** Check camera was pressed: no pose goes to the context layer until the check closes. */
export function holdPoses(): void {
  holdingPoses = true
}

/**
 * For the camera check dialog, and nothing else: the reader and the buddy only get states from the context layer.
 * Shows the camera's stream in `video` and reports live pose + baseline state (holding Signals back from the
 * context layer while the student frames and tests the camera), until the returned function is called.
 */
export function showCameraCheck(video: HTMLVideoElement, onChange: (state: CameraCheckState) => void): () => void {
  video.srcObject = stream
  onCheckChange = onChange
  onChange(checkState)
  return () => {
    video.srcObject = null
    if (onCheckChange === onChange) {
      onCheckChange = null
      holdingPoses = false
      poseTracker?.forgetPose()
      gazeTracker?.reset()
    }
  }
}

/** Whether gaze goes to the context layer: only once calibrated and accurate enough. */
export function setGazeOn(on: boolean): void {
  gazeOn = on
  gazeTracker?.reset()
}

/**
 * Forgets every calibration sample, so gaze is off until calibrated again, and ends a dot or accuracy check still
 * running. Not WebGazer's clearData(), which also clears what it keeps in the browser's storage (nothing, since
 * saving is off, but it opens the storage).
 */
export function resetGaze(): void {
  setGazeOn(false)
  dot?.finish(false) // else its next samples would go into the new calibration, at the old dot's place
  measuring = null
  calibrationRun += 1
  for (const regression of loaded?.getRegression() ?? []) regression.init()
}

/**
 * For the camera check's calibration only. The student is looking at `point` (client pixels): it becomes
 * GAZE_SAMPLES_PER_DOT calibration samples, from frames with a face, GAZE_SAMPLE_GAP_MS apart. Resolves true
 * once they're taken, or false if the face wasn't found in time or the camera stopped.
 */
export function recordDot(point: Point): Promise<boolean> {
  dot?.finish(false)
  if (!stream) return Promise.resolve(false)
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), DOT_TIMEOUT_MS)
    const finish = (recorded: boolean) => {
      clearTimeout(timer)
      if (dot === request) dot = null
      resolve(recorded)
    }
    const request = { point, left: GAZE_SAMPLES_PER_DOT, nextAt: Date.now() + GAZE_SAMPLE_GAP_MS, finish }
    dot = request
  })
}

/**
 * For the camera check's accuracy check only. Calls `onDot` with each of CHECK_SPOTS in turn, for the dialog to
 * show, and resolves with how far off the gaze was in pixels (see gazeErrorPx). Null if there was too little to
 * tell, or the camera stopped or the calibration was reset on the way.
 */
export async function checkGazeAccuracy(onDot: (index: number) => void): Promise<number | null> {
  const run = calibrationRun
  const checks: { target: Point; predictions: Point[] }[] = []
  for (const [index, spot] of CHECK_SPOTS.entries()) {
    if (run !== calibrationRun || !stream) return null
    onDot(index)
    const target = { x: spot.x * window.innerWidth, y: spot.y * window.innerHeight }
    checks.push({ target, predictions: await measureGaze() })
  }
  if (run !== calibrationRun || !stream) return null
  return gazeErrorPx(checks)
}

/**
 * The student is looking at a dot that has just appeared: resolves with the gaze predictions from GAZE_CHECK_S,
 * after GAZE_LAND_MS for the eyes to get there.
 */
function measureGaze(): Promise<Point[]> {
  return new Promise((resolve) => {
    setTimeout(() => {
      const predictions: Point[] = []
      measuring = predictions
      setTimeout(() => {
        if (measuring === predictions) measuring = null
        resolve(predictions)
      }, GAZE_CHECK_S * 1000)
    }, GAZE_LAND_MS)
  })
}

async function run(
  onSignal: (signal: Signal) => void,
  onStatus: (status: CameraStatus) => void,
  locate: (clientX: number, clientY: number) => string | null,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return
  const webgazer = await loadWebGazer()
  if (signal.aborted) return

  const tracker = new HeadPoseTracker()
  const gaze = new GazeTracker()
  const listeners = new AbortController()
  // Settles when the camera should stop: turned off, or it stopped working (`failed`).
  let failed = false
  let stop = () => {}
  const stopped = new Promise<void>((resolve) => (stop = resolve))
  const fail = () => {
    failed = true
    stop()
  }
  signal.addEventListener('abort', () => stop(), { once: true, signal: listeners.signal })
  // A hidden tab gets no frames and the context layer forgets the pose, so the next pose and gaze are sent even
  // if they're the same.
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState !== 'hidden') return
      tracker.forgetPose()
      gaze.reset()
    },
    { signal: listeners.signal },
  )
  let lastFrameAt = Date.now()
  webgazer.setGazeListener((prediction) => {
    if (signal.aborted || failed) return
    const now = Date.now()
    lastFrameAt = now
    // An error here would end WebGazer's loop without a word, with the camera still on.
    try {
      const faceTracker = webgazer.getTracker()
      const points = faceTracker.getPositions()
      // WebGazer keeps the last face's landmarks after the face has gone, so they're cleared once read: null
      // next time means that frame had no face.
      faceTracker.positionsArray = null
      // A frame that finishes after the tab hides would set a pose the context layer never hears about.
      if (document.visibilityState === 'hidden') return
      if (points && dot && now >= dot.nextAt) {
        // This frame's eyes, which WebGazer has just measured, belong with the dot.
        webgazer.recordScreenPosition(dot.point.x, dot.point.y, 'click')
        dot.left -= 1
        dot.nextAt = now + GAZE_SAMPLE_GAP_MS
        if (dot.left === 0) dot.finish(true)
      }
      if (prediction) measuring?.push({ x: prediction.x, y: prediction.y })
      const held = tracker.frame(now, points)
      setCheckState({ pose: held ? held.pose : checkState.pose, baselineSet: tracker.hasBaseline })
      if (onCheckChange !== null || holdingPoses) return
      if (held !== null) onSignal({ type: 'headPose', at: held.since, pose: held.pose })
      if (!gazeOn) return
      const gazeSignal = gaze.frame(now, prediction ? locateGaze(prediction, locate) : null)
      if (gazeSignal) onSignal(gazeSignal)
    } catch (error) {
      console.error(error)
      fail()
    }
  })

  try {
    await webgazer.begin()
    // begin() adds them to learn gaze from clicks and mouse moves. Off: while reading, the eyes don't follow the
    // mouse, and learning from it would make the measured accuracy untrue.
    webgazer.removeMouseEventListeners()
  } catch (error) {
    listeners.abort()
    stopWebGazer(webgazer)
    if (signal.aborted) return
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      onStatus('blocked')
    } else {
      console.error(error)
      onStatus('failed')
    }
    return
  }

  const video = document.getElementById(VIDEO_ELEMENT_ID)
  const opened = video instanceof HTMLVideoElement && video.srcObject instanceof MediaStream ? video.srcObject : null
  const tracks = opened?.getTracks() ?? []
  // A track can end before this is reached, and then fires no 'ended'.
  if (tracks.length === 0 || tracks.some((track) => track.readyState === 'ended')) fail()
  for (const track of tracks) track.addEventListener('ended', fail, { once: true, signal: listeners.signal })
  if (!failed && !signal.aborted) {
    stream = opened
    poseTracker = tracker
    gazeTracker = gaze
    onStatus('on')
  }
  let lastWatchAt = Date.now()
  const watchdog = setInterval(() => {
    const now = Date.now()
    // A hidden tab gets no frames. A late tick means the laptop slept or the page was frozen, and frames take a
    // moment to come back.
    const late = now - lastWatchAt > 2 * WATCHDOG_INTERVAL_MS
    lastWatchAt = now
    if (document.visibilityState === 'hidden' || late) lastFrameAt = now
    else if (now - lastFrameAt > NO_FRAMES_LIMIT_MS) fail()
  }, WATCHDOG_INTERVAL_MS)
  await stopped
  clearInterval(watchdog)
  poseTracker = null
  gazeTracker = null
  listeners.abort()
  stopWebGazer(webgazer)
  if (failed && !signal.aborted) onStatus('failed')
}

/** WebGazer's end() leaves the camera on, so the stream's tracks are taken from its video first, then stopped. */
function stopWebGazer(webgazer: WebGazer): void {
  webgazer.clearGazeListener()
  webgazer.removeMouseEventListeners() // begin() adds them early, and may fail before they're removed after it
  const video = document.getElementById(VIDEO_ELEMENT_ID)
  // Without its video, begin() failed before adding anything to the page, and end() would throw.
  if (video instanceof HTMLVideoElement) {
    const tracks = video.srcObject instanceof MediaStream ? video.srcObject.getTracks() : []
    try {
      webgazer.end()
    } finally {
      for (const track of tracks) track.stop()
    }
  }
  stream = null
  holdingPoses = false
  dot?.finish(false)
  measuring = null
  setCheckState({ pose: null, baselineSet: false })
}

/** The paragraph under a gaze prediction; none off the window, where WebGazer's guesses often land. */
function locateGaze(
  prediction: Point,
  locate: (clientX: number, clientY: number) => string | null,
): LocatedGaze {
  const onScreen =
    prediction.x >= 0 && prediction.x < window.innerWidth && prediction.y >= 0 && prediction.y < window.innerHeight
  return { paragraphId: onScreen ? locate(prediction.x, prediction.y) : null, onScreen }
}

function setCheckState(next: CameraCheckState): void {
  if (next.pose === checkState.pose && next.baselineSet === checkState.baselineSet) return
  checkState = next
  onCheckChange?.(checkState)
}

/** WebGazer is its own chunk, loaded the first time the camera starts. */
function loadWebGazer(): Promise<WebGazer> {
  // The prebuilt bundle, not WebGazer's own modules: in those, MediaPipe's face mesh script puts FaceMesh on a
  // global instead of exporting it, so under Vite the face tracker gets undefined.
  loading ??= import('webgazer/dist/webgazer.commonjs2.js').then(
    (bundle) => {
      const webgazer = bundle.default?.webgazer ?? bundle.webgazer
      if (!webgazer) throw new Error('WebGazer not found in its bundle')
      webgazer.params.faceMeshSolutionPath = '/mediapipe/face_mesh' // from the PagePal server, so no request leaves the laptop
      webgazer.saveDataAcrossSessions(false) // otherwise it keeps eye images from every click in the browser's storage
      webgazer.showVideoPreview(false)
      webgazer.showPredictionPoints(false)
      loaded = webgazer
      return webgazer
    },
    (error: unknown) => {
      loading = null // so the next start tries again
      throw error
    },
  )
  return loading
}
