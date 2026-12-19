// Browser only: webcam head pose and paragraph-level gaze using RealEye WebcamETLight
// matched 1:1 to RealEye's live demo defaults (native HD capture, 40x20 eye crops, 17-point 1-sample
// calibration with 9x spatial augmentation, local /mediapipe assets) plus light One Euro smoothing and
// windowed paragraph voting. Video frames stay in memory only while calibrating and are never saved or sent.
import type {
  CalibrationSample,
  FaceLandmarkerResult,
  WebcamETLight,
} from '@realeye-io/webcam-eyetracker-light-open'
import type { Signal } from '../types.ts'
import { BlinkGuard, HeadMotionGuard } from './blinkGuard.ts'
import { CHECK_SPOTS, GazeTracker, gazeCorrection, gazeErrorPx, type LocatedGaze, type Point } from './gaze.ts'
import { publishGazeDiag, type GazeSkipReason } from './gazeDiag.ts'
import { headAngles, HeadPoseTracker, type HeadPose, type Landmark } from './headPose.ts'
import { OneEuroFilter2D } from './oneEuro.ts'
import {
  GAZE_BLINK_MAX_SCORE,
  GAZE_CHECK_S,
  GAZE_MIN_SAMPLES,
  GAZE_ONE_EURO_BETA,
  GAZE_ONE_EURO_BETA_Y,
  GAZE_ONE_EURO_MIN_CUTOFF_HZ,
  GAZE_ONE_EURO_MIN_CUTOFF_Y_HZ,
  GAZE_POST_BLINK_HOLD_MS,
  GAZE_SAMPLE_GAP_MS,
  GAZE_SAMPLES_PER_DOT,
} from './thresholds.ts'

export type CameraStatus = 'starting' | 'on' | 'stopping' | 'off' | 'blocked' | 'failed'

export interface CameraCheckState {
  pose: HeadPose | null
  baselineSet: boolean
}

export interface CameraFrameTelemetry {
  monotonicMs: number
  epochMs: number
  cameraWidth: number
  cameraHeight: number
  fps: number
  processingDurationMs: number
  faceDetected: boolean
  boundingBox: { x: number; y: number; width: number; height: number } | null
  headPoseMatrix: {
    yawDeg: number
    pitchDeg: number
    rollDeg: number
    tx: number
    ty: number
    tz: number
  } | null
  headAngles: { yawDeg: number; pitchDeg: number } | null
  blinkScore: number | null
  headSteady: boolean | null
  skipReason: GazeSkipReason
  rawUnclamped: Point | null
  rawClamped: Point | null
  filtered: Point | null
  instantParagraphId: string | null
  votedParagraphId: string | null
  onScreen: boolean | null
}

const RESTART_GAP_MS = 500
const NO_FRAMES_LIMIT_MS = 5000
const WATCHDOG_INTERVAL_MS = 1000
const DOT_TIMEOUT_MS = 3500
// Wait long enough for the eyes to finish jumping to each new accuracy-check dot before measuring.
const GAZE_LAND_MS = 750

let loading: Promise<WebcamETLight> | null = null
let activeTracker: WebcamETLight | null = null
let lastRun: Promise<void> = Promise.resolve()
let stream: MediaStream | null = null
type FrameConsumer = (video: HTMLVideoElement, fps: number) => void
let onHandFrame: FrameConsumer | null = null
let onFrameTelemetry: ((frame: CameraFrameTelemetry) => void) | null = null

export function subscribeHandFrames(consume: FrameConsumer) {
  onHandFrame = consume
  return () => {
    if (onHandFrame === consume) onHandFrame = null
  }
}

export function subscribeFrameTelemetry(listener: (frame: CameraFrameTelemetry) => void): () => void {
  onFrameTelemetry = listener
  return () => {
    if (onFrameTelemetry === listener) onFrameTelemetry = null
  }
}

export function attachPreviewVideo(video: HTMLVideoElement): () => void {
  video.srcObject = stream
  return () => {
    video.srcObject = null
  }
}

let poseTracker: HeadPoseTracker | null = null
let checkState: CameraCheckState = { pose: null, baselineSet: false }
let onCheckChange: ((state: CameraCheckState) => void) | null = null
let holdingPoses = false
let gazeOn = false
let gazeTracker: GazeTracker | null = null
let dot: {
  point: Point
  left: number
  nextAt: number
  samples: CalibrationSample[]
  finish: (recorded: boolean) => void
} | null = null
let correction: Point = { x: 0, y: 0 }
let measuring: Point[] | null = null
let cancelMeasure: (() => void) | null = null
let fitting = false
let calibrationRun = 0
let calibrationSamples: CalibrationSample[] = []
let calibrationViewport: { width: number; height: number } | null = null
const blinkGuard = new BlinkGuard({
  blinkThreshold: GAZE_BLINK_MAX_SCORE,
  postBlinkHoldMs: GAZE_POST_BLINK_HOLD_MS,
})
const smoother = new OneEuroFilter2D({
  minCutoff: GAZE_ONE_EURO_MIN_CUTOFF_HZ,
  minCutoffY: GAZE_ONE_EURO_MIN_CUTOFF_Y_HZ,
  beta: GAZE_ONE_EURO_BETA,
  betaY: GAZE_ONE_EURO_BETA_Y,
  medianWindow: 3,
})

export function startCamera(
  onSignal: (signal: Signal) => void,
  onStatus: (status: CameraStatus) => void,
  locate: (clientX: number, clientY: number) => string | null,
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

export function restartPoseBaseline(): void {
  poseTracker?.restartBaseline()
  setCheckState({ pose: checkState.pose, baselineSet: false })
}

export function forgetPose(): void {
  poseTracker?.forgetPose()
  gazeTracker?.reset()
  smoother.reset()
  blinkGuard.reset()
}

export function holdPoses(): void {
  holdingPoses = true
}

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
      smoother.reset()
      blinkGuard.reset()
    }
  }
}

export function setGazeOn(on: boolean): void {
  gazeOn = on
  gazeTracker?.reset()
  smoother.reset()
  blinkGuard.reset()
}

export function resetGazeWindow(): void {
  gazeTracker?.reset()
}

export function resetGaze(): void {
  setGazeOn(false)
  dot?.finish(false)
  cancelMeasure?.()
  correction = { x: 0, y: 0 }
  calibrationViewport = null
  calibrationRun += 1
  calibrationSamples = []
  activeTracker?.reset()
  smoother.reset()
  blinkGuard.reset()
  publishGazeDiag({
    rawPrediction: null,
    prediction: null,
    skipReason: 'notCalibrated',
    errorPx: null,
    sampleCount: 0,
    currentParagraphId: null,
    viewportResized: false,
  })
}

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
    const request = {
      point,
      left: GAZE_SAMPLES_PER_DOT,
      nextAt: Date.now(),
      samples: [] as CalibrationSample[],
      finish,
    }
    dot = request
  })
}

export async function checkGazeAccuracy(
  onDot: (index: number) => void,
  onDotResult?: (index: number, errorPx: number | null) => void,
): Promise<number | null> {
  const runId = calibrationRun
  const tracker = activeTracker
  if (!tracker || calibrationSamples.length === 0) return null

  // Yield briefly so CameraDialog can paint "Setting up your eye model…" before synchronous ridge training runs.
  await new Promise((resolve) => setTimeout(resolve, 20))
  if (runId !== calibrationRun || !stream) return null

  const sampleCount = calibrationSamples.length
  const samplesToFit = calibrationSamples
  // Release calibration ImageData frames immediately once handed to calibrate() so no images stay in memory.
  calibrationSamples = []
  fitting = true
  let calibrated = false
  try {
    calibrated = calibrateSkippingMissingFaces(tracker, samplesToFit)
  } catch (error) {
    console.error(error)
    calibrated = false
  } finally {
    fitting = false
  }
  if (!calibrated || runId !== calibrationRun || !stream) return null

  smoother.reset()
  blinkGuard.reset()

  const checks: { target: Point; predictions: Point[] }[] = []
  for (const [index, spot] of CHECK_SPOTS.entries()) {
    if (runId !== calibrationRun || !stream) return null
    onDot(index)
    const target = { x: spot.x * window.innerWidth, y: spot.y * window.innerHeight }
    let predictions = await measureGaze(GAZE_CHECK_S * 1000)
    if (runId !== calibrationRun || !stream) return null
    if (predictions.length < GAZE_MIN_SAMPLES) {
      predictions = await measureGaze(GAZE_CHECK_S * 1000)
      if (runId !== calibrationRun || !stream) return null
    }
    onDotResult?.(index, gazeErrorPx([{ target, predictions }]))
    checks.push({ target, predictions })
  }
  if (runId !== calibrationRun || !stream) return null
  // Keep the acceptance threshold and reported error independent of correction.
  const errorPx = gazeErrorPx(checks)
  correction = gazeCorrection(checks)
  calibrationViewport = { width: window.innerWidth, height: window.innerHeight }
  publishGazeDiag({ errorPx, sampleCount, viewportResized: false })
  return errorPx
}

/** Retries RealEye calibration dropping any individual frame whose face re-detection missed. */
function calibrateSkippingMissingFaces(tracker: WebcamETLight, samples: CalibrationSample[]): boolean {
  let remaining = samples
  for (let attempt = 0; attempt < 3; attempt++) {
    if (remaining.length < 5) return false
    try {
      tracker.calibrate(remaining)
      return true
    } catch (error) {
      const msg = error instanceof Error ? error.message : ''
      const match = msg.match(/indices\s+([\d,\s]+)/i)
      if (!match) throw error
      const bad = new Set(
        match[1]!
          .split(',')
          .map((item) => Number(item.trim()))
          .filter(Number.isFinite),
      )
      if (bad.size === 0) throw error
      remaining = remaining.filter((_, i) => !bad.has(i))
    }
  }
  return false
}

function measureGaze(durationMs: number): Promise<Point[]> {
  cancelMeasure?.()
  return new Promise((resolve) => {
    const predictions: Point[] = []
    let measureTimer: ReturnType<typeof setTimeout> | null = null
    let settled = false
    const done = (result: Point[]) => {
      if (settled) return
      settled = true
      clearTimeout(landTimer)
      if (measureTimer !== null) clearTimeout(measureTimer)
      if (measuring === predictions) measuring = null
      if (cancelMeasure === cancel) cancelMeasure = null
      resolve(result)
    }
    const cancel = () => done([])
    cancelMeasure = cancel
    const landTimer = setTimeout(() => {
      if (settled) return
      measuring = predictions
      measureTimer = setTimeout(() => done(predictions), durationMs)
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
  const trackerPromise = loadTracker()
  let media: MediaStream
  try {
    // Request full HD/720p webcam resolution (matching RealEye's demo) so 40x20 eye crops stay sharp.
    media = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { min: 320, ideal: 1280, max: 1920 },
        height: { min: 240, ideal: 720, max: 1080 },
        frameRate: { min: 15, ideal: 30 },
        facingMode: 'user',
      },
      audio: false,
    })
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof DOMException && error.name === 'NotAllowedError') onStatus('blocked')
    else {
      console.error(error)
      onStatus('failed')
    }
    return
  }

  let et: WebcamETLight
  try {
    et = await trackerPromise
  } catch (error) {
    stopTracks(media)
    if (!signal.aborted) {
      console.error(error)
      onStatus('failed')
    }
    return
  }
  if (signal.aborted) {
    stopTracks(media)
    return
  }

  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.autoplay = true
  video.srcObject = media
  try {
    await video.play()
  } catch (error) {
    stopTracks(media)
    if (!signal.aborted) {
      console.error(error)
      onStatus('failed')
    }
    return
  }
  if (signal.aborted) {
    stopTracks(media)
    video.srcObject = null
    return
  }

  const frameCanvas = document.createElement('canvas')
  const frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true })
  if (!frameCtx) {
    stopTracks(media)
    video.srcObject = null
    if (!signal.aborted) onStatus('failed')
    return
  }

  const motion = new HeadMotionGuard()
  const headTracker = new HeadPoseTracker()
  const gaze = new GazeTracker()
  const listeners = new AbortController()
  let failed = false
  let rafId = 0
  let stop = () => {}
  const stopped = new Promise<void>((resolve) => (stop = resolve))
  const fail = () => {
    failed = true
    stop()
  }
  signal.addEventListener('abort', () => stop(), { once: true, signal: listeners.signal })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState !== 'hidden') return
      headTracker.forgetPose()
      gaze.reset()
      smoother.reset()
      blinkGuard.reset()
    },
    { signal: listeners.signal },
  )

  // The old paragraph can still win the vote after scrolling or resizing the page.
  function clearReadingTarget() {
    gaze.reset()
  }
  window.addEventListener('resize', clearReadingTarget, { signal: listeners.signal })
  document.addEventListener('scroll', (event) => {
    if (event.target instanceof Element && event.target.matches('.text-view, .pdf-pages')) clearReadingTarget()
  }, { capture: true, passive: true, signal: listeners.signal })

  const tracks = media.getTracks()
  if (tracks.length === 0 || tracks.some((track) => track.readyState === 'ended')) fail()
  for (const track of tracks) track.addEventListener('ended', fail, { once: true, signal: listeners.signal })

  if (!failed && !signal.aborted) {
    stream = media
    activeTracker = et
    poseTracker = headTracker
    gazeTracker = gaze
    onStatus('on')
  }

  let lastFrameAt = Date.now()
  let lastVideoTime = -1
  let fpsWindowAt = lastFrameAt
  let fpsFrames = 0
  let currentFps = 0

  const step = () => {
    if (signal.aborted || failed) return
    rafId = requestAnimationFrame(step)
    if (document.visibilityState === 'hidden' || fitting) return
    if (video.readyState < 2 || video.videoWidth === 0 || video.currentTime === lastVideoTime) return
    lastVideoTime = video.currentTime
    const frameStart = performance.now()
    const now = Date.now()
    lastFrameAt = now
    fpsFrames += 1
    if (now - fpsWindowAt >= 1000) {
      currentFps = Math.round((fpsFrames * 1000) / (now - fpsWindowAt))
      fpsFrames = 0
      fpsWindowAt = now
    }

    try {
      const capW = video.videoWidth
      const capH = video.videoHeight
      if (frameCanvas.width !== capW || frameCanvas.height !== capH) {
        frameCanvas.width = capW
        frameCanvas.height = capH
      }
      frameCtx.drawImage(video, 0, 0, capW, capH)
      const imageData = frameCtx.getImageData(0, 0, capW, capH)

      // One shared native-resolution FaceLandmarker pass feeds both head pose and RealEye gaze.
      const detection = et.detectFace(imageData) as FaceLandmarkerResult | null
      const allLandmarks = detection?.allLandmarks
      const points = allLandmarks && allLandmarks.length >= 468 ? scaleLandmarks(allLandmarks, capW, capH) : null

      let rawUnclamped: Point | null = null
      let rawPx: Point | null = null
      let pred: Point | null = null
      let skipReason: GazeSkipReason = 'noFace'
      let blinkScore: number | null = null
      let headSteady: boolean | null = null
      let instantHit: LocatedGaze | null = null

      if (detection && points && points.length >= 478) {
        skipReason = 'ok'
        blinkScore = Math.max(
          detection.blendshapes?.eyeBlinkLeft ?? 0,
          detection.blendshapes?.eyeBlinkRight ?? 0,
        )
        headSteady = motion.steady(now, points[33]!, points[263]!)
        const gate = blinkGuard.check(now, { blinkScore, headSteady })

        if (gate !== 'ok') {
          smoother.clearWindow()
          skipReason = gate
        } else {
          if (dot && document.hasFocus() && now >= dot.nextAt) {
            dot.samples.push({
              image: imageData,
              gazeX: dot.point.x,
              gazeY: dot.point.y,
            })
            dot.left -= 1
            dot.nextAt = now + GAZE_SAMPLE_GAP_MS
            if (dot.left === 0) {
              calibrationSamples.push(...dot.samples)
              dot.finish(true)
            }
          }

          if (!et.isCalibrated()) {
            skipReason = 'notCalibrated'
          } else {
            const vw = Math.max(1, window.innerWidth)
            const vh = Math.max(1, window.innerHeight)
            const raw = et.predictWithDetection(imageData, detection)
            if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
              rawUnclamped = { x: raw.x, y: raw.y }
              const clampedX = Math.max(-0.1, Math.min(1.1, raw.x / vw))
              const clampedY = Math.max(-0.1, Math.min(1.1, raw.y / vh))
              rawPx = { x: clampedX * vw, y: clampedY * vh }
              const smoothNorm = smoother.filter(now, clampedX, clampedY)
              pred = { x: smoothNorm.x * vw + correction.x, y: smoothNorm.y * vh + correction.y }
            }
          }
        }
      } else {
        motion.reset()
        blinkGuard.reset()
        smoother.reset()
      }

      if (pred && document.hasFocus()) measuring?.push(pred)

      const held = headTracker.frame(now, points)
      setCheckState({ pose: held ? held.pose : checkState.pose, baselineSet: headTracker.hasBaseline })
      if (onCheckChange === null && !holdingPoses) {
        onHandFrame?.(video, currentFps)
        if (held !== null) onSignal({ type: 'headPose', at: held.since, pose: held.pose })
        // Transient blink skips shouldn't vote as off-screen or break a 3 s reread settle timer.
        if (gazeOn && (pred !== null || skipReason === 'noFace')) {
          instantHit = pred ? locateGaze(pred, locate) : null
          const gazeSignal = gaze.frame(now, instantHit)
          if (gazeSignal) onSignal(gazeSignal)
        }
      }

      const viewportResized =
        calibrationViewport !== null &&
        (Math.abs(window.innerWidth - calibrationViewport.width) > 80 ||
          Math.abs(window.innerHeight - calibrationViewport.height) > 80)
      publishGazeDiag({
        rawPrediction: rawPx,
        prediction: pred,
        skipReason,
        fps: currentFps,
        currentParagraphId: gazeOn ? gaze.currentParagraphId : null,
        viewportResized,
      })
      if (onFrameTelemetry) {
        const radToDeg = 180 / Math.PI
        const hp = detection?.headPose
        onFrameTelemetry({
          monotonicMs: frameStart,
          epochMs: now,
          cameraWidth: capW,
          cameraHeight: capH,
          fps: currentFps,
          processingDurationMs: performance.now() - frameStart,
          faceDetected: !!(detection && points && points.length >= 478),
          boundingBox: detection?.boundingBox
            ? {
                x: detection.boundingBox.x,
                y: detection.boundingBox.y,
                width: detection.boundingBox.width,
                height: detection.boundingBox.height,
              }
            : null,
          headPoseMatrix: hp
            ? {
                yawDeg: hp.yaw * radToDeg,
                pitchDeg: hp.pitch * radToDeg,
                rollDeg: hp.roll * radToDeg,
                tx: hp.translationX,
                ty: hp.translationY,
                tz: hp.translationZ,
              }
            : null,
          headAngles: points ? headAngles(points) : null,
          blinkScore,
          headSteady,
          skipReason,
          rawUnclamped,
          rawClamped: rawPx,
          filtered: pred,
          instantParagraphId: instantHit ? instantHit.paragraphId : null,
          votedParagraphId: gazeOn ? gaze.currentParagraphId : null,
          onScreen: instantHit ? instantHit.onScreen : pred ? locateGaze(pred, locate).onScreen : null,
        })
      }
    } catch (error) {
      console.error(error)
      fail()
    }
  }
  rafId = requestAnimationFrame(step)

  let lastWatchAt = Date.now()
  const watchdog = setInterval(() => {
    const now = Date.now()
    const late = now - lastWatchAt > 2 * WATCHDOG_INTERVAL_MS
    lastWatchAt = now
    if (document.visibilityState === 'hidden' || late || fitting) lastFrameAt = now
    else if (now - lastFrameAt > NO_FRAMES_LIMIT_MS) fail()
  }, WATCHDOG_INTERVAL_MS)

  await stopped
  cancelAnimationFrame(rafId)
  clearInterval(watchdog)
  poseTracker = null
  gazeTracker = null
  listeners.abort()
  stopTracks(media)
  video.srcObject = null
  stream = null
  correction = { x: 0, y: 0 }
  calibrationViewport = null
  holdingPoses = false
  dot?.finish(false)
  cancelMeasure?.()
  smoother.reset()
  blinkGuard.reset()
  setCheckState({ pose: null, baselineSet: false })
  if (failed && !signal.aborted) onStatus('failed')
}

function scaleLandmarks(
  normalized: readonly { x: number; y: number; z: number }[],
  width: number,
  height: number,
): Landmark[] {
  return normalized.map((lm) => [lm.x * width, lm.y * height, lm.z * width])
}

function stopTracks(media: MediaStream): void {
  for (const track of media.getTracks()) track.stop()
}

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

function loadTracker(): Promise<WebcamETLight> {
  loading ??= import('@realeye-io/webcam-eyetracker-light-open')
    .then(async ({ WebcamETLight }) => {
      // Match RealEye's demo defaults (40x20 eye crops, 1,653 features, ridgeLambda 1e-5) using local assets.
      const common = {
        modelPath: '/mediapipe/models/face_landmarker.task',
        wasmPath: '/mediapipe/wasm',
        faceDetectorMode: 'landmarker' as const,
        useLandmarks: true,
        runningMode: 'VIDEO' as const,
      }
      const gpuTracker = new WebcamETLight({ ...common, delegate: 'GPU' })
      try {
        await gpuTracker.initialize()
        return gpuTracker
      } catch {
        gpuTracker.dispose()
        const cpuTracker = new WebcamETLight({ ...common, delegate: 'CPU' })
        await cpuTracker.initialize()
        return cpuTracker
      }
    })
    .catch((error: unknown) => {
      loading = null
      throw error
    })
  return loading
}
