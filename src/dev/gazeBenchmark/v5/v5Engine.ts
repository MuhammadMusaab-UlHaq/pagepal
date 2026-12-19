import type { FaceLandmarker } from '@mediapipe/tasks-vision'
import type { CameraFrameTelemetry, CameraStatus } from '../../../attention/camera.ts'
import { CHECK_SPOTS, GazeTracker, gazeErrorPx, type LocatedGaze, type Point } from '../../../attention/gaze.ts'
import type { GazeSkipReason } from '../../../attention/gazeDiag.ts'
import { headAngles } from '../../../attention/headPose.ts'
import { BlinkGuard } from './blinkGuard.ts'
import { extractGazeFeatures, scaleLandmarks, STABLE_MIN_SCALES } from './faceFeatures.ts'
import { StableGazeRegressor, type StableCalibrationSample } from './gazeRegressor.ts'
import { GazeStabilizer } from './gazeStabilizer.ts'
import { PostureDriftMonitor } from './postureDrift.ts'
import { pursuitWaypointAt } from './pursuit.ts'

// Exact constants from exp/gaze-v5-diag-fix:src/attention/thresholds.ts and camera.ts
const RESTART_GAP_MS = 500
const NO_FRAMES_LIMIT_MS = 5000
const WATCHDOG_INTERVAL_MS = 1000
const GAZE_LAND_MS = 450
const GAZE_CHECK_S = 2
const GAZE_BLINK_MAX_SCORE = 0.5
const GAZE_POST_BLINK_HOLD_MS = 80
const HEAD_MAX_SPEED_DEG_S = 45
const GAZE_PURSUIT_S = 16
const GAZE_PURSUIT_SAMPLE_GAP_MS = 80
const GAZE_PURSUIT_MIN_SAMPLES = 36

export const V5_CONFIG_SNAPSHOT = {
  branch: 'exp/gaze-v5-diag-fix',
  commit: '3c410c5',
  calibrationMethod: '13-anchor-pursuit-dwell-glide',
  pursuitDurationS: GAZE_PURSUIT_S,
  pursuitSampleGapMs: GAZE_PURSUIT_SAMPLE_GAP_MS,
  pursuitMinSamples: GAZE_PURSUIT_MIN_SAMPLES,
  checkDurationS: GAZE_CHECK_S,
  checkLandMs: GAZE_LAND_MS,
  blinkMaxScore: GAZE_BLINK_MAX_SCORE,
  postBlinkHoldMs: GAZE_POST_BLINK_HOLD_MS,
  headMaxSpeedDegS: HEAD_MAX_SPEED_DEG_S,
  oneEuroMinCutoffHz: 0.75,
  oneEuroMinCutoffYHz: 0.55,
  oneEuroBeta: 0.015,
  oneEuroBetaY: 0.012,
  deadzoneXPx: 6,
  deadzoneYPx: 8,
  deadzoneAlpha: 0.2,
  model: 'StableGazeRegressor (9-D binocular + Huber-IRLS + LOGO-CV)',
} as const

let loading: Promise<FaceLandmarker> | null = null
let lastRun: Promise<void> = Promise.resolve()
let stream: MediaStream | null = null
let onTelemetry: ((frame: CameraFrameTelemetry) => void) | null = null
let gazeOn = false
let gazeTracker: GazeTracker | null = null
let pursuit: {
  point: Point
  group: number
  recording: boolean
  nextAt: number
  collected: number
  cancel: () => void
} | null = null
let measuring: Point[] | null = null
let cancelMeasure: (() => void) | null = null
let calibrationRun = 0
let calibrationSamples: StableCalibrationSample[] = []
const regressor = new StableGazeRegressor(STABLE_MIN_SCALES)
const driftMonitor = new PostureDriftMonitor()
const blinkGuard = new BlinkGuard({
  blinkThreshold: GAZE_BLINK_MAX_SCORE,
  postBlinkHoldMs: GAZE_POST_BLINK_HOLD_MS,
})
const stabilizer = new GazeStabilizer()
let lastHeadAt: number | null = null
let lastHeadAngles: { yawDeg: number; pitchDeg: number } | null = null
let lastCalibrationSampleCount = 0

export function subscribeV5Telemetry(listener: (frame: CameraFrameTelemetry) => void): () => void {
  onTelemetry = listener
  return () => {
    if (onTelemetry === listener) onTelemetry = null
  }
}

export function attachV5PreviewVideo(video: HTMLVideoElement): () => void {
  video.srcObject = stream
  return () => {
    video.srcObject = null
  }
}

export function setV5GazeOn(on: boolean): void {
  gazeOn = on
  gazeTracker?.reset()
  stabilizer.reset()
  blinkGuard.reset()
}

export function resetV5Gaze(): void {
  setV5GazeOn(false)
  pursuit?.cancel()
  cancelMeasure?.()
  measuring = null
  calibrationRun += 1
  calibrationSamples = []
  lastCalibrationSampleCount = 0
  regressor.reset()
  driftMonitor.reset()
  stabilizer.reset()
  blinkGuard.reset()
  lastHeadAt = null
  lastHeadAngles = null
}

export function getV5CalibrationInfo(): {
  modelLabel: string
  sampleCount: number
  cvErrorPx: number | null
} {
  const cvPx =
    regressor.cvErrorPx !== null
      ? regressor.cvErrorPx * ((window.innerWidth + window.innerHeight) / 2)
      : null
  return {
    modelLabel: regressor.modelLabel,
    sampleCount: lastCalibrationSampleCount,
    cvErrorPx: cvPx,
  }
}

export function runV5PursuitCalibration(
  onPoint: (spot: Point, progress: number, recording: boolean, anchorIndex: number, anchorCount: number) => void,
): Promise<boolean> {
  pursuit?.cancel()
  if (!stream) return Promise.resolve(false)
  calibrationSamples = []

  return new Promise((resolve) => {
    const startAt = performance.now()
    const durationMs = GAZE_PURSUIT_S * 1000
    let rafId = 0
    let settled = false

    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      cancelAnimationFrame(rafId)
      if (pursuit === state) pursuit = null
      resolve(ok)
    }

    const initial = pursuitWaypointAt(0)
    const state = {
      point: { x: initial.x * window.innerWidth, y: initial.y * window.innerHeight },
      group: initial.cluster,
      recording: initial.record,
      nextAt: initial.record ? Date.now() : Number.POSITIVE_INFINITY,
      collected: 0,
      cancel: () => finish(false),
    }
    pursuit = state
    onPoint({ x: initial.x, y: initial.y }, 0, initial.record, initial.anchorIndex, initial.anchorCount)

    const tick = () => {
      if (settled || !stream || pursuit !== state) return
      const progress = Math.min(1, (performance.now() - startAt) / durationMs)
      const wp = pursuitWaypointAt(progress)
      state.point = { x: wp.x * window.innerWidth, y: wp.y * window.innerHeight }
      state.group = wp.cluster
      state.recording = wp.record
      if (!wp.record) state.nextAt = Number.POSITIVE_INFINITY
      else if (!Number.isFinite(state.nextAt)) state.nextAt = Date.now()
      onPoint({ x: wp.x, y: wp.y }, progress, wp.record, wp.anchorIndex, wp.anchorCount)
      if (progress >= 1) {
        finish(state.collected >= GAZE_PURSUIT_MIN_SAMPLES)
        return
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
  })
}

export async function checkV5GazeAccuracy(
  onDot: (index: number) => void,
  onDotResult?: (index: number, errorPx: number | null) => void,
): Promise<number | null> {
  const runId = calibrationRun
  if (calibrationSamples.length === 0) return null
  lastCalibrationSampleCount = calibrationSamples.length
  regressor.fit(calibrationSamples)
  driftMonitor.finalizeBaseline()
  stabilizer.reset()
  blinkGuard.reset()

  const checks: { target: Point; predictions: Point[] }[] = []
  for (const [index, spot] of CHECK_SPOTS.entries()) {
    if (runId !== calibrationRun || !stream) return null
    onDot(index)
    const target = { x: spot.x * window.innerWidth, y: spot.y * window.innerHeight }
    const predictions = await measureGaze(GAZE_CHECK_S * 1000)
    if (runId !== calibrationRun || !stream) return null
    onDotResult?.(index, gazeErrorPx([{ target, predictions }]))
    checks.push({ target, predictions })
  }
  if (runId !== calibrationRun || !stream) return null
  return gazeErrorPx(checks)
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

export function startV5Camera(
  onStatus: (status: CameraStatus) => void,
  locate: (clientX: number, clientY: number) => string | null,
  signal: AbortSignal,
): void {
  onStatus('starting')
  signal.addEventListener('abort', () => onStatus('stopping'), { once: true })
  lastRun = lastRun.then(async () => {
    try {
      await run(onStatus, locate, signal)
    } catch (error) {
      console.error(error)
      if (!signal.aborted) onStatus('failed')
    }
    if (signal.aborted) onStatus('off')
    await new Promise((resolve) => setTimeout(resolve, RESTART_GAP_MS))
  })
}

async function run(
  onStatus: (status: CameraStatus) => void,
  locate: (clientX: number, clientY: number) => string | null,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return
  const landmarkerPromise = loadFaceLandmarker()
  let media: MediaStream
  try {
    media = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { min: 320, ideal: 1280, max: 1920 },
        height: { min: 240, ideal: 720, max: 1080 },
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

  let landmarker: FaceLandmarker
  try {
    landmarker = await landmarkerPromise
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

  const tracks = media.getTracks()
  if (tracks.length === 0 || tracks.some((track) => track.readyState === 'ended')) fail()
  for (const track of tracks) track.addEventListener('ended', fail, { once: true, signal: listeners.signal })

  if (!failed && !signal.aborted) {
    stream = media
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
    if (document.visibilityState === 'hidden') return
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
      const result = landmarker.detectForVideo(video, performance.now())
      const normalized = result.faceLandmarks[0]
      const points = normalized ? scaleLandmarks(normalized, capW, capH) : null
      const feat = normalized ? extractGazeFeatures(result, capW, capH) : null

      let rawUnclamped: Point | null = null
      let rawPx: Point | null = null
      let pred: Point | null = null
      let skipReason: GazeSkipReason = feat ? 'ok' : 'noFace'
      let headSteady: boolean | null = null
      let instantHit: LocatedGaze | null = null

      if (feat) {
        headSteady = isHeadSteady(now, feat.headPose)
        const gate = blinkGuard.check(now, { blinkScore: feat.blinkScore, headSteady })
        if (gate !== 'ok') {
          skipReason = gate
          pred = null
        } else {
          const vw = Math.max(1, window.innerWidth)
          const vh = Math.max(1, window.innerHeight)
          if (pursuit && pursuit.recording && now >= pursuit.nextAt) {
            calibrationSamples.push({
              features: feat.stable,
              target: { x: pursuit.point.x / vw, y: pursuit.point.y / vh },
              group: pursuit.group,
            })
            driftMonitor.recordCalibrationPose(feat.headPose)
            pursuit.collected += 1
            pursuit.nextAt = now + GAZE_PURSUIT_SAMPLE_GAP_MS
          }
          const rawNorm = regressor.predict(feat.stable)
          if (!rawNorm) {
            skipReason = 'notCalibrated'
          } else {
            rawUnclamped = { x: rawNorm.x * vw, y: rawNorm.y * vh }
            const clampedX = Math.max(-0.1, Math.min(1.1, rawNorm.x))
            const clampedY = Math.max(-0.1, Math.min(1.1, rawNorm.y))
            rawPx = { x: clampedX * vw, y: clampedY * vh }
            const stab = stabilizer.update(now, rawPx.x, rawPx.y)
            pred = { x: stab.x, y: stab.y }
          }
        }
      } else {
        blinkGuard.reset()
        stabilizer.reset()
      }

      if (pred && document.hasFocus()) measuring?.push(pred)

      if (gazeOn && (pred !== null || skipReason === 'noFace')) {
        instantHit = pred ? locateGaze(pred, locate) : null
        gaze.frame(now, instantHit)
      }

      if (onTelemetry) {
        onTelemetry({
          monotonicMs: frameStart,
          epochMs: now,
          cameraWidth: capW,
          cameraHeight: capH,
          fps: currentFps,
          processingDurationMs: performance.now() - frameStart,
          faceDetected: !!(feat && normalized),
          boundingBox: normalized ? landmarksBox(normalized, capW, capH) : null,
          headPoseMatrix: feat ? feat.headPose : null,
          headAngles: points ? headAngles(points) : null,
          blinkScore: feat ? feat.blinkScore : null,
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
    if (document.visibilityState === 'hidden' || late) lastFrameAt = now
    else if (now - lastFrameAt > NO_FRAMES_LIMIT_MS) fail()
  }, WATCHDOG_INTERVAL_MS)

  await stopped
  cancelAnimationFrame(rafId)
  clearInterval(watchdog)
  gazeTracker = null
  listeners.abort()
  stopTracks(media)
  video.srcObject = null
  stream = null
  pursuit?.cancel()
  cancelMeasure?.()
  measuring = null
  if (failed && !signal.aborted) onStatus('failed')
}

function landmarksBox(
  lms: readonly { x: number; y: number }[],
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const lm of lms) {
    const x = lm.x * width
    const y = lm.y * height
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) }
}

function isHeadSteady(atMs: number, pose: { yawDeg: number; pitchDeg: number }): boolean {
  if (lastHeadAt === null || lastHeadAngles === null) {
    lastHeadAt = atMs
    lastHeadAngles = pose
    return true
  }
  const dtS = (atMs - lastHeadAt) / 1000
  lastHeadAt = atMs
  const prev = lastHeadAngles
  lastHeadAngles = pose
  if (dtS <= 0 || dtS > 0.5) return true
  return Math.hypot(pose.yawDeg - prev.yawDeg, pose.pitchDeg - prev.pitchDeg) / dtS <= HEAD_MAX_SPEED_DEG_S
}

function locateGaze(
  prediction: Point,
  locate: (clientX: number, clientY: number) => string | null,
): LocatedGaze {
  const onScreen =
    prediction.x >= 0 && prediction.x < window.innerWidth && prediction.y >= 0 && prediction.y < window.innerHeight
  return { paragraphId: onScreen ? locate(prediction.x, prediction.y) : null, onScreen }
}

function stopTracks(media: MediaStream): void {
  for (const track of media.getTracks()) track.stop()
}

function loadFaceLandmarker(): Promise<FaceLandmarker> {
  loading ??= import('@mediapipe/tasks-vision').then(
    async ({ FilesetResolver, FaceLandmarker }) => {
      const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
      const baseOptions = {
        modelAssetPath: '/mediapipe/models/face_landmarker.task',
        runningMode: 'VIDEO' as const,
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      }
      try {
        return await FaceLandmarker.createFromOptions(vision, {
          ...baseOptions,
          baseOptions: { modelAssetPath: baseOptions.modelAssetPath, delegate: 'GPU' },
        })
      } catch {
        return await FaceLandmarker.createFromOptions(vision, {
          ...baseOptions,
          baseOptions: { modelAssetPath: baseOptions.modelAssetPath, delegate: 'CPU' },
        })
      }
    },
    (error: unknown) => {
      loading = null
      throw error
    },
  )
  return loading
}
