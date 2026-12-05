// Browser only: the camera, through WebGazer's face tracker. Each frame becomes a head pose, and a headPose Signal
// goes to the context layer when the pose changes. Frames go only to the face tracker, which runs in this
// browser; nothing is recorded, saved or sent. Gaze isn't used yet.
import type { WebGazer } from 'webgazer/dist/webgazer.commonjs2.js'
import type { Signal } from '../types.ts'
import { HeadPoseTracker, type HeadPose } from './headPose.ts'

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

let loading: Promise<WebGazer> | null = null
let lastRun: Promise<void> = Promise.resolve() // there is one WebGazer per page, so each start waits for the last to stop
let stream: MediaStream | null = null // while the camera is on
let poseTracker: HeadPoseTracker | null = null // while the camera is on
let checkState: CameraCheckState = { pose: null, baselineSet: false }
let onCheckChange: ((state: CameraCheckState) => void) | null = null
let holdingPoses = false // from Check camera until the check shows, so no pose slips in between

/**
 * Turns the camera on. `onStatus` hears 'starting', then 'on', 'blocked' or 'failed' ('failed' also when the
 * camera stops by itself, for example when it's unplugged), and `onSignal` hears each head pose that holds.
 * Aborting `signal` stops everything: `onStatus` hears 'stopping', then 'off' once the camera's light is off,
 * and nothing else.
 */
export function startCamera(
  onSignal: (signal: Signal) => void,
  onStatus: (status: CameraStatus) => void,
  signal: AbortSignal,
): void {
  onStatus('starting')
  signal.addEventListener('abort', () => onStatus('stopping'), { once: true })
  lastRun = lastRun.then(async () => {
    try {
      await run(onSignal, onStatus, signal)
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

/** The context layer has forgotten the camera's stretch (after the laptop slept), so the next pose is sent. */
export function forgetPose(): void {
  poseTracker?.forgetPose()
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
    }
  }
}

async function run(
  onSignal: (signal: Signal) => void,
  onStatus: (status: CameraStatus) => void,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return
  const webgazer = await loadWebGazer()
  if (signal.aborted) return

  const tracker = new HeadPoseTracker()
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
  // A hidden tab gets no frames and the context layer forgets the pose, so the next pose is sent even if it's
  // the same.
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'hidden') tracker.forgetPose()
    },
    { signal: listeners.signal },
  )
  let lastFrameAt = Date.now()
  webgazer.setGazeListener(() => {
    if (signal.aborted || failed) return
    lastFrameAt = Date.now()
    // An error here would end WebGazer's loop without a word, with the camera still on.
    try {
      const faceTracker = webgazer.getTracker()
      const points = faceTracker.getPositions()
      // WebGazer keeps the last face's landmarks after the face has gone, so they're cleared once read: null
      // next time means that frame had no face.
      faceTracker.positionsArray = null
      // A frame that finishes after the tab hides would set a pose the context layer never hears about.
      if (document.visibilityState === 'hidden') return
      const held = tracker.frame(Date.now(), points)
      setCheckState({ pose: held ? held.pose : checkState.pose, baselineSet: tracker.hasBaseline })
      if (held === null || onCheckChange !== null || holdingPoses) return
      onSignal({ type: 'headPose', at: held.since, pose: held.pose })
    } catch (error) {
      console.error(error)
      fail()
    }
  })

  try {
    await webgazer.begin()
    webgazer.removeMouseEventListeners() // begin() adds them to learn gaze from clicks, which isn't used yet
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
  setCheckState({ pose: null, baselineSet: false })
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
      return webgazer
    },
    (error: unknown) => {
      loading = null // so the next start tries again
      throw error
    },
  )
  return loading
}
