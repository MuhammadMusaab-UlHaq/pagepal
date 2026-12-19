import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  attachPreviewVideo,
  checkGazeAccuracy,
  recordDot,
  resetGaze,
  setGazeOn,
  startCamera,
  subscribeFrameTelemetry,
  type CameraFrameTelemetry,
  type CameraStatus,
} from '../attention/camera.ts'
import {
  CALIBRATION_SPOTS,
  CHECK_SPOTS,
  locateParagraphInLayout,
  type ParagraphRect,
  type Point,
  type ViewportLayout,
} from '../attention/gaze.ts'
import { GAZE_MAX_ERROR_PX } from '../attention/thresholds.ts'
import { calibrationDotErrorLabel } from '../reader/calibrationResult.ts'
import { benchmarkToCsv, benchmarkToJson, triggerDownload } from './gazeBenchmark/export.ts'
import { summarizeRun } from './gazeBenchmark/metrics.ts'
import {
  buildExperimentSteps,
  EXPERIMENT_DEFINITIONS,
  READING_PARAGRAPHS,
  snapshotCurrentConfig,
  type E07ConditionMode,
} from './gazeBenchmark/protocols.ts'
import {
  getGitCommit,
  type BenchmarkMetadata,
  type BenchmarkRun,
  type ExperimentId,
  type ExperimentStep,
  type FrameRecord,
  type GazeBackendId,
} from './gazeBenchmark/types.ts'
import {
  attachV5PreviewVideo,
  checkV5GazeAccuracy,
  getV5CalibrationInfo,
  resetV5Gaze,
  runV5PursuitCalibration,
  setV5GazeOn,
  startV5Camera,
  subscribeV5Telemetry,
  V5_CONFIG_SNAPSHOT,
} from './gazeBenchmark/v5/v5Engine.ts'
import './GazeBenchmarkPage.css'

const DOT_CAPTURE_DELAY_MS = 200
const AUTO_SETTLE_MS = 850
const UI_TELEMETRY_INTERVAL_MS = 100

const BACKEND_LABELS: Record<GazeBackendId, string> = {
  realeye: 'Candidate A: Current RealEye',
  v5: 'Candidate B: Historical v5 (exp/gaze-v5-diag-fix)',
}

const STAGE_3B_EXPERIMENTS: readonly ExperimentId[] = ['E01', 'E02', 'E03']
const ADDITIONAL_EXPERIMENTS: readonly ExperimentId[] = ['E04', 'E05', 'E06', 'E07']

type CalStage = 'idle' | 'dots' | 'pursuit' | 'pursuitFailed' | 'ready' | 'accuracy' | 'result'

export function GazeBenchmarkPage() {
  const [sessionId] = useState(() => crypto.randomUUID())
  const [backend, setBackend] = useState<GazeBackendId>('realeye')
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('off')
  const [calStage, setCalStage] = useState<CalStage>('idle')
  const [calDotIndex, setCalDotIndex] = useState(0)
  const [calAutomatic, setCalAutomatic] = useState(false)
  const [calRecording, setCalRecording] = useState(false)
  const [calLostFace, setCalLostFace] = useState(false)
  const [pursuitDot, setPursuitDot] = useState<{
    point: Point
    progress: number
    recording: boolean
    anchorIndex: number
    anchorCount: number
  } | null>(null)
  const [calibrationId, setCalibrationId] = useState<string | null>(null)
  const [calErrorPx, setCalErrorPx] = useState<number | null>(null)
  const [calDurationMs, setCalDurationMs] = useState<number | null>(null)
  const [calDotErrors, setCalDotErrors] = useState<(number | null)[]>([])
  const [calSampleCount, setCalSampleCount] = useState<number | null>(null)

  const [experimentId, setExperimentId] = useState<ExperimentId>('E01')
  const [e07Mode, setE07Mode] = useState<E07ConditionMode>('both')
  const [repetition, setRepetition] = useState(1)
  const [hideIndicatorsDuringTrial, setHideIndicatorsDuringTrial] = useState(true)
  const [showLiveIndicators, setShowLiveIndicators] = useState(true)
  const [showPreview, setShowPreview] = useState(true)
  const [running, setRunning] = useState(false)
  const [currentStep, setCurrentStep] = useState<ExperimentStep | null>(null)
  const [stepIndex, setStepIndex] = useState(0)
  const [totalSteps, setTotalSteps] = useState(0)
  const [remainingMs, setRemainingMs] = useState(0)
  const [lastTrialFeedback, setLastTrialFeedback] = useState<string | null>(null)
  const [runs, setRuns] = useState<BenchmarkRun[]>([])
  const [telemetry, setTelemetry] = useState<CameraFrameTelemetry | null>(null)

  const previewVideoRef = useRef<HTMLVideoElement>(null)
  const readingWrapRef = useRef<HTMLDivElement>(null)
  const rawDotRef = useRef<HTMLDivElement>(null)
  const filteredDotRef = useRef<HTMLDivElement>(null)
  const calDotRef = useRef<HTMLButtonElement>(null)
  const calRunRef = useRef(0)
  const calStartedAtRef = useRef(0)
  const cameraAbortRef = useRef<AbortController | null>(null)

  const activeRunRef = useRef<{
    runId: string
    backend: GazeBackendId
    experimentId: ExperimentId
    repetition: number
    startedAtIso: string
    calibrationId: string | null
    calibrationDurationMs: number | null
    steps: ExperimentStep[]
    stepIndex: number
    stepStartedAt: number
    readingIntervalSkipped: boolean
    frames: FrameRecord[]
  } | null>(null)
  const stepTimerRef = useRef<number | null>(null)
  const countdownTimerRef = useRef<number | null>(null)
  const lastUiTelemetryAtRef = useRef(0)
  const latestCameraDimsRef = useRef<{ w: number; h: number } | null>(null)

  useEffect(() => {
    document.title = 'PagePal — Gaze Benchmark (Dev)'
  }, [])

  const locateParagraph = (clientX: number, clientY: number): string | null => {
    const wrap = readingWrapRef.current
    if (!wrap) return null
    const vr = wrap.getBoundingClientRect()
    const paragraphs: ParagraphRect[] = []
    let idx = 0
    for (const el of wrap.querySelectorAll<HTMLElement>('[data-bench-paragraph]')) {
      const id = el.dataset.benchParagraph
      if (!id) continue
      const box = el.getBoundingClientRect()
      const currentIdx = idx++
      if (box.bottom <= vr.top || box.top >= vr.bottom) continue
      paragraphs.push({
        id,
        index: currentIdx,
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
      })
    }
    const layout: ViewportLayout = {
      viewport: { left: vr.left, right: vr.right, top: vr.top, bottom: vr.bottom },
      paragraphs,
    }
    return locateParagraphInLayout({ x: clientX, y: clientY }, layout)
  }

  useEffect(() => {
    return () => {
      cameraAbortRef.current?.abort()
      if (stepTimerRef.current !== null) clearTimeout(stepTimerRef.current)
      if (countdownTimerRef.current !== null) clearInterval(countdownTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const video = previewVideoRef.current
    if (cameraStatus !== 'on' || !showPreview || !video) return
    return backend === 'realeye' ? attachPreviewVideo(video) : attachV5PreviewVideo(video)
  }, [backend, cameraStatus, showPreview])

  const indicatorsVisible = running ? !hideIndicatorsDuringTrial : showLiveIndicators

  const onFrame = (frame: CameraFrameTelemetry) => {
    latestCameraDimsRef.current = { w: frame.cameraWidth, h: frame.cameraHeight }

    if (indicatorsVisible) {
      if (rawDotRef.current) {
        if (frame.rawUnclamped) {
          rawDotRef.current.style.display = 'block'
          rawDotRef.current.style.transform = `translate3d(${frame.rawUnclamped.x}px, ${frame.rawUnclamped.y}px, 0)`
        } else {
          rawDotRef.current.style.display = 'none'
        }
      }
      if (filteredDotRef.current) {
        if (frame.filtered) {
          filteredDotRef.current.style.display = 'block'
          filteredDotRef.current.style.transform = `translate3d(${frame.filtered.x}px, ${frame.filtered.y}px, 0)`
        } else {
          filteredDotRef.current.style.display = 'none'
        }
      }
    } else {
      if (rawDotRef.current) rawDotRef.current.style.display = 'none'
      if (filteredDotRef.current) filteredDotRef.current.style.display = 'none'
    }

    const active = activeRunRef.current
    if (active) {
      const step = active.steps[active.stepIndex]
      if (step) {
        const targetX = step.target ? step.target.x * window.innerWidth : null
        const targetY = step.target ? step.target.y * window.innerHeight : null
        const rejected = frame.skipReason !== 'ok' || frame.rawUnclamped === null || frame.filtered === null
        active.frames.push({
          sessionId,
          backend: active.backend,
          calibrationId: active.calibrationId,
          experimentId: active.experimentId,
          repetition: active.repetition,
          trialIndex: step.index,
          condition: step.condition,
          phase: step.phase,
          monotonicMs: frame.monotonicMs,
          targetX,
          targetY,
          targetParagraphId: step.targetParagraphId,
          rawX: frame.rawUnclamped?.x ?? null,
          rawY: frame.rawUnclamped?.y ?? null,
          filteredX: frame.filtered?.x ?? null,
          filteredY: frame.filtered?.y ?? null,
          headYawDeg: frame.headPoseMatrix?.yawDeg ?? null,
          headPitchDeg: frame.headPoseMatrix?.pitchDeg ?? null,
          headRollDeg: frame.headPoseMatrix?.rollDeg ?? null,
          headPlaneYawDeg: frame.headAngles?.yawDeg ?? null,
          headPlanePitchDeg: frame.headAngles?.pitchDeg ?? null,
          faceDetected: frame.faceDetected,
          faceBoxX: frame.boundingBox?.x ?? null,
          faceBoxY: frame.boundingBox?.y ?? null,
          faceBoxW: frame.boundingBox?.width ?? null,
          faceBoxH: frame.boundingBox?.height ?? null,
          blinkScore: frame.blinkScore,
          headSteady: frame.headSteady,
          rejected,
          rejectionReason: frame.skipReason !== 'ok' ? frame.skipReason : rejected ? 'missingPrediction' : 'ok',
          instantParagraphId: frame.instantParagraphId,
          predictedParagraphId: frame.votedParagraphId,
          cameraWidth: frame.cameraWidth,
          cameraHeight: frame.cameraHeight,
          fps: frame.fps,
          processingDurationMs: frame.processingDurationMs,
        })
      }
    }

    if (frame.monotonicMs - lastUiTelemetryAtRef.current >= UI_TELEMETRY_INTERVAL_MS) {
      lastUiTelemetryAtRef.current = frame.monotonicMs
      setTelemetry(frame)
    }
  }

  const onFrameRef = useRef(onFrame)
  useEffect(() => {
    onFrameRef.current = onFrame
  })

  useEffect(() => {
    const handler = (frame: CameraFrameTelemetry) => onFrameRef.current(frame)
    return backend === 'realeye' ? subscribeFrameTelemetry(handler) : subscribeV5Telemetry(handler)
  }, [backend])

  function stopActiveCamera() {
    stopExperiment(false)
    cameraAbortRef.current?.abort()
    cameraAbortRef.current = null
    resetGaze()
    resetV5Gaze()
    setCalibrationId(null)
    setCalErrorPx(null)
    setCalDurationMs(null)
    setCalDotErrors([])
    setCalSampleCount(null)
    setTelemetry(null)
  }

  function handleBackendChange(next: GazeBackendId) {
    if (next === backend || running || calStage !== 'idle') return
    stopActiveCamera()
    setCameraStatus('off')
    setBackend(next)
  }

  function toggleCamera() {
    if (cameraStatus === 'on' || cameraStatus === 'starting') {
      stopActiveCamera()
      return
    }
    const controller = new AbortController()
    cameraAbortRef.current = controller
    if (backend === 'realeye') {
      startCamera(
        () => {},
        (status) => setCameraStatus(status),
        (x, y) => locateParagraph(x, y),
        controller.signal,
      )
    } else {
      startV5Camera(
        (status) => setCameraStatus(status),
        (x, y) => locateParagraph(x, y),
        controller.signal,
      )
    }
  }

  function resetCurrentBackendGaze() {
    if (backend === 'realeye') resetGaze()
    else resetV5Gaze()
  }

  function startCalibrationFlow() {
    if (cameraStatus !== 'on' || running) return
    calRunRef.current += 1
    const runId = calRunRef.current
    calStartedAtRef.current = monotonicNow()
    resetCurrentBackendGaze()
    setCalAutomatic(false)
    setCalDotIndex(0)
    setCalRecording(false)
    setCalLostFace(false)
    setCalErrorPx(null)
    setCalDurationMs(null)
    setCalDotErrors([])
    setCalSampleCount(null)
    setPursuitDot(null)

    if (backend === 'realeye') {
      setCalStage('dots')
      return
    }

    setCalStage('pursuit')
    void runV5PursuitCalibration((point, progress, recording, anchorIndex, anchorCount) => {
      if (runId !== calRunRef.current) return
      setPursuitDot({ point, progress, recording, anchorIndex, anchorCount })
    }).then((ok) => {
      if (runId !== calRunRef.current) return
      setPursuitDot(null)
      setCalStage(ok ? 'ready' : 'pursuitFailed')
    })
  }

  function stopCalibrationFlow() {
    calRunRef.current += 1
    resetCurrentBackendGaze()
    setCalRecording(false)
    setPursuitDot(null)
    setCalStage('idle')
  }

  async function pressCalDot() {
    const spot = CALIBRATION_SPOTS[calDotIndex]
    if (calRecording || !spot) return
    const run = calRunRef.current
    setCalRecording(true)
    setCalLostFace(false)
    await new Promise((resolve) => setTimeout(resolve, DOT_CAPTURE_DELAY_MS))
    const recorded =
      run === calRunRef.current &&
      (await recordDot({ x: spot.x * window.innerWidth, y: spot.y * window.innerHeight }))
    if (run !== calRunRef.current) return
    setCalRecording(false)
    if (!recorded) {
      setCalAutomatic(false)
      setCalLostFace(true)
    } else if (calDotIndex + 1 < CALIBRATION_SPOTS.length) {
      setCalDotIndex(calDotIndex + 1)
    } else {
      setCalStage('ready')
    }
  }

  const onCalEscape = useEffectEvent(() => stopCalibrationFlow())

  useEffect(() => {
    if (calStage !== 'dots' && calStage !== 'pursuit') return
    if (calStage === 'dots') calDotRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCalEscape()
        return
      }
      if (calStage === 'dots' && event.key === ' ' && !event.repeat && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault()
        calDotRef.current?.click()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [calStage, calDotIndex])

  useEffect(() => {
    if (calStage !== 'dots' || !calAutomatic) return
    const timer = calRecording
      ? undefined
      : window.setTimeout(() => {
          if (document.hasFocus()) calDotRef.current?.click()
          else setCalAutomatic(false)
        }, AUTO_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [calStage, calAutomatic, calRecording, calDotIndex])

  async function runAccuracyCheck() {
    const run = calRunRef.current
    setCalDotIndex(-1)
    setCalStage('accuracy')
    const onDot = (idx: number) => {
      if (run === calRunRef.current) setCalDotIndex(idx)
    }
    const onDotResult = (idx: number, dotErr: number | null) => {
      if (run !== calRunRef.current) return
      setCalDotErrors((prev) => {
        const next = prev.slice()
        next[idx] = dotErr
        return next
      })
    }
    const error =
      backend === 'realeye'
        ? await checkGazeAccuracy(onDot, onDotResult)
        : await checkV5GazeAccuracy(onDot, onDotResult)
    if (run !== calRunRef.current) return
    const durationMs = Math.max(0, monotonicNow() - calStartedAtRef.current)
    const newCalId = crypto.randomUUID()
    setCalibrationId(newCalId)
    setCalErrorPx(error)
    setCalDurationMs(durationMs)
    if (backend === 'realeye') {
      setCalSampleCount(window.__pagepalGazeDiag?.sampleCount ?? CALIBRATION_SPOTS.length)
      setGazeOn(true)
    } else {
      setCalSampleCount(getV5CalibrationInfo().sampleCount)
      setV5GazeOn(true)
    }
    setCalStage('result')
  }

  function summarizeFinishedStep(active: NonNullable<typeof activeRunRef.current>, step: ExperimentStep) {
    if (active.experimentId !== 'E07' || step.phase !== 'record' || !step.targetParagraphId) return
    const trialFrames = active.frames.filter(
      (f) => f.trialIndex === step.index && f.condition === step.condition && f.phase === 'record',
    )
    if (trialFrames.length === 0) return
    const validCount = trialFrames.filter((f) => !f.rejected).length
    const availPct = Math.round((100 * validCount) / trialFrames.length)
    const voted = mostFrequentLabel(trialFrames.map((f) => (!f.rejected ? f.predictedParagraphId : null)))
    const direct = mostFrequentLabel(trialFrames.map((f) => (!f.rejected ? f.instantParagraphId : null)))
    const firstVotedIdx = trialFrames.findIndex((f) => !f.rejected && f.predictedParagraphId !== null)
    const delayMs =
      firstVotedIdx >= 0 ? Math.round(trialFrames[firstVotedIdx]!.monotonicMs - trialFrames[0]!.monotonicMs) : null
    setLastTrialFeedback(
      `Last trial (${step.condition}): instructed=${step.targetParagraphId}, voted=${voted ?? 'none'}, direct=${direct ?? 'none'}, avail=${availPct}%, delay=${delayMs === null ? '–' : `${delayMs} ms`}`,
    )
  }

  function advanceToStep(index: number) {
    const active = activeRunRef.current
    if (!active) return
    if (stepTimerRef.current !== null) {
      clearTimeout(stepTimerRef.current)
      stepTimerRef.current = null
    }
    const prevStep = active.steps[active.stepIndex]
    if (index > active.stepIndex && prevStep) summarizeFinishedStep(active, prevStep)
    if (index >= active.steps.length) {
      finishExperiment()
      return
    }
    active.stepIndex = index
    active.stepStartedAt = monotonicNow()
    const step = active.steps[index]!
    setStepIndex(index)
    setCurrentStep(step)
    setRemainingMs(step.durationMs)
    stepTimerRef.current = window.setTimeout(() => advanceToStep(index + 1), step.durationMs)
  }

  function startExperiment(repOverride?: number) {
    if (cameraStatus !== 'on' || calStage !== 'idle' || running) return
    setLastTrialFeedback(null)
    const rep = repOverride ?? repetition
    const steps = buildExperimentSteps(experimentId, rep, { e07Mode })
    activeRunRef.current = {
      runId: crypto.randomUUID(),
      backend,
      experimentId,
      repetition: rep,
      startedAtIso: new Date().toISOString(),
      calibrationId,
      calibrationDurationMs: calDurationMs,
      steps,
      stepIndex: 0,
      stepStartedAt: monotonicNow(),
      readingIntervalSkipped: false,
      frames: [],
    }
    setTotalSteps(steps.length)
    setRunning(true)
    if (countdownTimerRef.current !== null) clearInterval(countdownTimerRef.current)
    countdownTimerRef.current = window.setInterval(() => {
      const cur = activeRunRef.current
      if (!cur) return
      const s = cur.steps[cur.stepIndex]
      if (!s) return
      setRemainingMs(Math.max(0, s.durationMs - (monotonicNow() - cur.stepStartedAt)))
    }, 100)
    advanceToStep(0)
  }

  function finishExperiment(aborted = false) {
    if (stepTimerRef.current !== null) {
      clearTimeout(stepTimerRef.current)
      stepTimerRef.current = null
    }
    if (countdownTimerRef.current !== null) {
      clearInterval(countdownTimerRef.current)
      countdownTimerRef.current = null
    }
    const active = activeRunRef.current
    activeRunRef.current = null
    setRunning(false)
    setCurrentStep(null)
    setRemainingMs(0)
    if (!active || active.frames.length === 0) return

    const matchingE01 = [...runs]
      .reverse()
      .find(
        (r) =>
          r.summary.experimentId === 'E01' &&
          r.summary.backend === active.backend &&
          r.summary.calibrationId === active.calibrationId,
      )
    const summary = summarizeRun(active.frames, {
      runId: active.runId,
      backend: active.backend,
      experimentId: active.experimentId,
      repetition: active.repetition,
      startedAtIso: active.startedAtIso,
      endedAtIso: new Date().toISOString(),
      calibrationId: active.calibrationId,
      calibrationDurationMs: active.calibrationDurationMs,
      readingIntervalSkipped: active.readingIntervalSkipped,
      notes: aborted ? 'Stopped early by operator' : '',
      baselineRawMedianPx:
        active.experimentId === 'E01' ? null : (matchingE01?.summary.raw.medianErrorPx ?? null),
      baselineFilteredMedianPx:
        active.experimentId === 'E01' ? null : (matchingE01?.summary.processed.medianErrorPx ?? null),
    })
    setRuns((prev) => [...prev, { summary, frames: active.frames }])
  }

  function stopExperiment(savePartial = true) {
    if (!running) return
    if (!savePartial && activeRunRef.current) {
      activeRunRef.current.frames = []
    }
    finishExperiment(savePartial)
  }

  function repeatExperiment() {
    if (running || cameraStatus !== 'on') return
    const nextRep = repetition + 1
    setRepetition(nextRep)
    startExperiment(nextRep)
  }

  function skipE06ReadingInterval() {
    const active = activeRunRef.current
    if (!active || currentStep?.phase !== 'reading') return
    active.readingIntervalSkipped = true
    advanceToStep(active.stepIndex + 1)
  }

  function buildMetadata(): BenchmarkMetadata {
    const calibrationConfig =
      backend === 'realeye'
        ? {
            algorithm: 'RealEye WebcamETLight (17-pt 1-sample + 9x spatial shift + ridgeLambda=1e-5 + OneEuro)',
            spots: CALIBRATION_SPOTS.length,
            checkSpots: CHECK_SPOTS.length,
          }
        : {
            ...V5_CONFIG_SNAPSHOT,
            ...getV5CalibrationInfo(),
            checkSpots: CHECK_SPOTS.length,
          }
    return {
      sessionId,
      backend,
      backendLabel: BACKEND_LABELS[backend],
      calibrationId,
      startedAtIso: runs[0]?.summary.startedAtIso ?? new Date().toISOString(),
      gitCommit: getGitCommit(),
      userAgent: navigator.userAgent,
      devicePixelRatio: window.devicePixelRatio,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      cameraWidth: latestCameraDimsRef.current?.w ?? null,
      cameraHeight: latestCameraDimsRef.current?.h ?? null,
      calibrationErrorPx: calErrorPx,
      calibrationDurationMs: calDurationMs,
      calibrationDotErrorsPx: calDotErrors,
      calibrationSampleCount: calSampleCount,
      calibrationPassedPagePalThreshold: calErrorPx === null ? null : calErrorPx <= GAZE_MAX_ERROR_PX,
      calibrationConfig,
      config: snapshotCurrentConfig(),
    }
  }

  function handleExportJson() {
    const payload = {
      format: 'pagepal-gaze-benchmark' as const,
      version: 1 as const,
      exportedAtIso: new Date().toISOString(),
      metadata: buildMetadata(),
      summaries: runs.map((r) => r.summary),
      frames: runs.flatMap((r) => r.frames),
    }
    triggerDownload(
      `gaze-benchmark-${backend}-${sessionId.slice(0, 8)}.json`,
      benchmarkToJson(payload),
      'application/json',
    )
  }

  function handleExportCsv() {
    const allFrames = runs.flatMap((r) => r.frames)
    triggerDownload(
      `gaze-benchmark-${backend}-${sessionId.slice(0, 8)}.csv`,
      benchmarkToCsv(allFrames),
      'text/csv;charset=utf-8',
    )
  }

  const showReadingStage =
    (experimentId === 'E07' || currentStep?.phase === 'reading') && calStage === 'idle'

  const def = EXPERIMENT_DEFINITIONS[experimentId]

  return (
    <div className="bench-root">
      <header className="bench-toolbar">
        <span className="bench-title">Gaze Benchmark (Dev)</span>

        <div className="bench-group">
          <label htmlFor="bench-backend">Backend</label>
          <select
            id="bench-backend"
            value={backend}
            disabled={running || calStage !== 'idle'}
            onChange={(e) => handleBackendChange(e.target.value as GazeBackendId)}
          >
            <option value="realeye">{BACKEND_LABELS.realeye}</option>
            <option value="v5">{BACKEND_LABELS.v5}</option>
          </select>
        </div>

        <div className="bench-group">
          <button type="button" className={cameraStatus === 'on' ? 'danger' : 'primary'} onClick={toggleCamera}>
            {cameraStatus === 'on' || cameraStatus === 'starting' ? 'Stop camera' : 'Start camera'}
          </button>
          <button type="button" disabled={cameraStatus !== 'on' || running} onClick={startCalibrationFlow}>
            {backend === 'realeye'
              ? calibrationId
                ? 'Recalibrate (17 dots)'
                : 'Calibrate (17 dots)'
              : calibrationId
                ? 'Recalibrate (v5 13-anchor sweep)'
                : 'Calibrate (v5 13-anchor sweep)'}
          </button>
        </div>

        <div className="bench-group">
          <label htmlFor="bench-exp">Experiment</label>
          <select
            id="bench-exp"
            value={experimentId}
            disabled={running}
            onChange={(e) => setExperimentId(e.target.value as ExperimentId)}
          >
            <optgroup label="Stage 3B Comparison Scope">
              {STAGE_3B_EXPERIMENTS.map((id) => (
                <option key={id} value={id}>
                  {EXPERIMENT_DEFINITIONS[id].title}
                </option>
              ))}
            </optgroup>
            <optgroup label="Additional Stage 2 Protocols">
              {ADDITIONAL_EXPERIMENTS.map((id) => (
                <option key={id} value={id}>
                  {EXPERIMENT_DEFINITIONS[id].title}
                </option>
              ))}
            </optgroup>
          </select>

          {experimentId === 'E07' && (
            <select
              aria-label="E07 condition"
              value={e07Mode}
              disabled={running}
              onChange={(e) => setE07Mode(e.target.value as E07ConditionMode)}
            >
              <option value="functional">Functional (Read + Reread + Jump)</option>
              <option value="both">Stationary + Natural</option>
              <option value="stationary">Stationary only</option>
              <option value="natural">Natural only</option>
            </select>
          )}

          <label htmlFor="bench-rep">Rep</label>
          <input
            id="bench-rep"
            type="number"
            min={1}
            max={99}
            value={repetition}
            disabled={running}
            style={{ width: 56 }}
            onChange={(e) => setRepetition(Math.max(1, Number(e.target.value) || 1))}
          />
        </div>

        <div className="bench-group">
          {!running ? (
            <>
              <button
                type="button"
                className="primary"
                disabled={cameraStatus !== 'on'}
                onClick={() => startExperiment()}
              >
                Start
              </button>
              <button
                type="button"
                disabled={cameraStatus !== 'on' || runs.length === 0}
                onClick={repeatExperiment}
              >
                Repeat (Next Rep)
              </button>
            </>
          ) : (
            <button type="button" className="danger" onClick={() => stopExperiment(true)}>
              Stop
            </button>
          )}
        </div>

        <div className="bench-group">
          <label>
            <input
              type="checkbox"
              checked={hideIndicatorsDuringTrial}
              onChange={(e) => setHideIndicatorsDuringTrial(e.target.checked)}
            />{' '}
            Hide dots during trials
          </label>
          <label>
            <input
              type="checkbox"
              checked={showLiveIndicators}
              onChange={(e) => setShowLiveIndicators(e.target.checked)}
            />{' '}
            Live dots
          </label>
          <label>
            <input type="checkbox" checked={showPreview} onChange={(e) => setShowPreview(e.target.checked)} /> Preview
          </label>
        </div>

        <div className="bench-group">
          <button type="button" disabled={runs.length === 0} onClick={handleExportJson}>
            Export JSON ({runs.length})
          </button>
          <button type="button" disabled={runs.length === 0} onClick={handleExportCsv}>
            Export CSV
          </button>
        </div>
      </header>

      <div className="bench-telemetry-bar">
        <span>
          Backend: <strong>{backend === 'realeye' ? 'A: RealEye' : 'B: v5'}</strong>
        </span>
        <span>
          Cam: <strong>{cameraStatus}</strong> ({telemetry ? `${telemetry.cameraWidth}x${telemetry.cameraHeight}` : '–'} @{' '}
          {telemetry?.fps ?? 0} fps, {telemetry ? telemetry.processingDurationMs.toFixed(1) : '–'} ms)
        </span>
        <span>
          Cal: <strong>{calibrationId ? calibrationId.slice(0, 8) : 'uncalibrated'}</strong>{' '}
          {calErrorPx !== null ? `(${Math.round(calErrorPx)} px` : ''}
          {calDurationMs !== null ? `, ${(calDurationMs / 1000).toFixed(1)}s)` : calErrorPx !== null ? ')' : ''}
        </span>
        <span>
          Status: <strong>{telemetry?.skipReason ?? '–'}</strong>
        </span>
        <span>
          Head (mat Y/P/R):{' '}
          <strong>
            {telemetry?.headPoseMatrix
              ? `${telemetry.headPoseMatrix.yawDeg.toFixed(1)}° / ${telemetry.headPoseMatrix.pitchDeg.toFixed(1)}° / ${telemetry.headPoseMatrix.rollDeg.toFixed(1)}°`
              : '–'}
          </strong>
        </span>
        <span>
          Head (plane Y/P):{' '}
          <strong>
            {telemetry?.headAngles
              ? `${telemetry.headAngles.yawDeg.toFixed(1)}° / ${telemetry.headAngles.pitchDeg.toFixed(1)}°`
              : '–'}
          </strong>
        </span>
        <span>
          Box:{' '}
          <strong>
            {telemetry?.boundingBox
              ? `${Math.round(telemetry.boundingBox.width)}x${Math.round(telemetry.boundingBox.height)} px`
              : '–'}
          </strong>
        </span>
      </div>

      <main className="bench-stage">
        {running && currentStep && (
          <div className="bench-instruction-banner">
            <div>
              <strong>
                [{backend}] {experimentId} Rep {repetition} · Step {stepIndex + 1}/{totalSteps} [{currentStep.condition}{' '}
                · {currentStep.phase}] ({(remainingMs / 1000).toFixed(1)} s)
              </strong>
            </div>
            <div>{currentStep.instruction}</div>
            {currentStep.movementCue && <div className="sub">{currentStep.movementCue}</div>}
            {lastTrialFeedback && experimentId === 'E07' && <div className="sub">{lastTrialFeedback}</div>}
            {currentStep.phase === 'reading' && (
              <div className="bench-actions">
                <button type="button" onClick={skipE06ReadingInterval}>
                  End 5-min reading early (marks skipped)
                </button>
              </div>
            )}
          </div>
        )}

        {running && currentStep?.target && (
          <div
            className={`bench-target-dot ${currentStep.phase === 'settle' ? 'is-settling' : ''}`}
            style={{ left: `${currentStep.target.x * 100}%`, top: `${currentStep.target.y * 100}%` }}
          />
        )}

        {showReadingStage ? (
          <div className="bench-reading-wrap" ref={readingWrapRef}>
            {READING_PARAGRAPHS.map((p) => {
              const instructed = running && currentStep?.targetParagraphId === p.id
              return (
                <p
                  key={p.id}
                  data-bench-paragraph={p.id}
                  className={`bench-paragraph ${instructed ? 'is-instructed' : ''}`}
                >
                  <span className="bench-paragraph-tag">{p.id}</span>
                  {p.text}
                </p>
              )
            })}
          </div>
        ) : !running ? (
          <div className="bench-idle-card">
            <h2>
              {BACKEND_LABELS[backend]} — {def.title}
            </h2>
            <p>{def.summary}</p>
            <p>
              Viewport: <strong>{window.innerWidth}×{window.innerHeight}</strong> · Commit:{' '}
              <strong>{getGitCommit()}</strong> · Orange ring = raw unclamped prediction · Blue ring = filtered
              prediction.
            </p>
            {!calibrationId && (
              <p>
                Calibration is required before gaze predictions exist. Start the camera, then run{' '}
                <strong>
                  {backend === 'realeye' ? 'Calibrate (17 dots)' : 'Calibrate (v5 13-anchor sweep)'}
                </strong>
                .
              </p>
            )}
          </div>
        ) : null}
      </main>

      <div ref={rawDotRef} className="bench-gaze-dot raw" style={{ display: 'none' }} />
      <div ref={filteredDotRef} className="bench-gaze-dot filtered" style={{ display: 'none' }} />

      {cameraStatus === 'on' && showPreview && (
        <div className="bench-preview-box">
          <video ref={previewVideoRef} autoPlay muted playsInline />
          <div className="bench-preview-label">Mirrored preview ({backend})</div>
        </div>
      )}

      {runs.length > 0 && (
        <section className="bench-summary-section">
          <h2>Completed run summaries ({runs.length})</h2>
          <div className="bench-table-wrap">
            <table className="bench-table">
              <thead>
                <tr>
                  <th>Backend</th>
                  <th>Exp</th>
                  <th>Rep</th>
                  <th>Cal Dur (s)</th>
                  <th>Valid / Total</th>
                  <th>Loss %</th>
                  <th>Hz</th>
                  <th>Raw Med / P90 (px)</th>
                  <th>Proc Med / P90 (px)</th>
                  <th>Proc |X| / |Y| (px)</th>
                  <th>Proc Slope X / Y</th>
                  <th>Proc RMS (px)</th>
                  <th>Degrad vs E01</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(({ summary: s }) => (
                  <tr key={s.runId}>
                    <td>{s.backend === 'realeye' ? 'A: RealEye' : 'B: v5'}</td>
                    <td>{s.experimentId}</td>
                    <td>{s.repetition}</td>
                    <td>{s.calibrationDurationMs === null ? '–' : (s.calibrationDurationMs / 1000).toFixed(1)}</td>
                    <td>
                      {s.processed.validFrames}/{s.processed.totalFrames}
                    </td>
                    <td>{s.processed.dataLossPct.toFixed(1)}%</td>
                    <td>{s.processed.samplingHz.toFixed(1)}</td>
                    <td>
                      {fmtPx(s.raw.medianErrorPx)} / {fmtPx(s.raw.p90ErrorPx)}
                    </td>
                    <td>
                      {fmtPx(s.processed.medianErrorPx)} / {fmtPx(s.processed.p90ErrorPx)}
                    </td>
                    <td>
                      {fmtPx(s.processed.medianAbsErrorXPx)} / {fmtPx(s.processed.medianAbsErrorYPx)}
                    </td>
                    <td>
                      {fmtSlope(s.processed.slopeX)} / {fmtSlope(s.processed.slopeY)}
                    </td>
                    <td>{fmtPx(s.processed.precisionRmsPx)}</td>
                    <td>{fmtSignedPx(s.processed.headMovementDegradationPx)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {runs[runs.length - 1]?.summary.paragraphAccuracy && (
            <div style={{ marginTop: 12 }}>
              <strong>
                Latest E07 paragraph trials (raw{' '}
                {runs[runs.length - 1]!.summary.paragraphAccuracy!.rawAccuracyPct?.toFixed(1) ?? '–'}% / voted{' '}
                {runs[runs.length - 1]!.summary.paragraphAccuracy!.processedAccuracyPct?.toFixed(1) ?? '–'}%):
              </strong>
              <div className="bench-table-wrap" style={{ marginTop: 6 }}>
                <table className="bench-table">
                  <thead>
                    <tr>
                      <th>Trial</th>
                      <th>Condition</th>
                      <th>Instructed</th>
                      <th>Direct (Raw)</th>
                      <th>Voted (Proc)</th>
                      <th>Avail %</th>
                      <th>Voted Delay (ms)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs[runs.length - 1]!.summary.paragraphAccuracy!.trials.map((t) => (
                      <tr key={`${t.condition}-${t.trialIndex}`}>
                        <td>{t.trialIndex + 1}</td>
                        <td>{t.condition}</td>
                        <td>{t.targetParagraphId}</td>
                        <td>
                          {t.rawClassification ?? 'none'} ({t.rawOutcome})
                        </td>
                        <td>
                          {t.processedClassification ?? 'none'} ({t.processedOutcome})
                        </td>
                        <td>{t.availabilityPct.toFixed(1)}%</td>
                        <td>{t.processedSelectionDelayMs === null ? '–' : Math.round(t.processedSelectionDelayMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {calStage !== 'idle' && (
        <div className="bench-calibration-overlay" role="dialog" aria-modal="true" aria-label="Gaze calibration">
          {calStage === 'dots' && (
            <>
              <div className="bench-cal-panel">
                <h2>
                  Candidate A — Calibration dot {calDotIndex + 1} of {CALIBRATION_SPOTS.length}
                </h2>
                <p>
                  {calLostFace
                    ? 'Face lost during capture. Keep head steady and click the dot again.'
                    : calAutomatic
                      ? 'Follow the bright dot with your eyes.'
                      : 'Look steadily at the dot, then click it or press Space.'}
                </p>
                <div className="bench-actions">
                  <button type="button" onClick={() => setCalAutomatic((prev) => !prev)}>
                    {calAutomatic ? 'Pause auto' : 'Follow automatically'}
                  </button>
                  <button type="button" onClick={stopCalibrationFlow}>
                    Cancel (Esc)
                  </button>
                </div>
              </div>
              {CALIBRATION_SPOTS.map((spot, idx) => {
                const isCurrent = idx === calDotIndex
                const isDone = idx < calDotIndex
                const cls = ['bench-cal-dot', isDone && 'done', !isCurrent && !isDone && 'upcoming']
                  .filter(Boolean)
                  .join(' ')
                return (
                  <button
                    key={idx}
                    ref={isCurrent ? calDotRef : undefined}
                    type="button"
                    className={cls}
                    style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }}
                    disabled={!isCurrent}
                    onClick={isCurrent ? () => void pressCalDot() : undefined}
                  />
                )
              })}
            </>
          )}

          {calStage === 'pursuit' && (
            <>
              <div className="bench-cal-panel">
                <h2>
                  Candidate B (v5) — Anchor {pursuitDot ? pursuitDot.anchorIndex + 1 : 1} of{' '}
                  {pursuitDot?.anchorCount ?? 13} ({Math.round((pursuitDot?.progress ?? 0) * 100)}%)
                </h2>
                <p>
                  Follow the moving dot with your eyes. Keep your head still; green means recording dwell samples.
                </p>
                <div className="bench-actions">
                  <button type="button" onClick={stopCalibrationFlow}>
                    Cancel (Esc)
                  </button>
                </div>
              </div>
              {pursuitDot && (
                <div
                  className={`bench-cal-dot pursuit ${pursuitDot.recording ? 'is-recording' : ''}`}
                  style={{ left: `${pursuitDot.point.x * 100}%`, top: `${pursuitDot.point.y * 100}%` }}
                />
              )}
            </>
          )}

          {calStage === 'pursuitFailed' && (
            <div className="bench-cal-panel">
              <h2>Not enough valid face samples</h2>
              <p>Candidate B (v5) requires at least 36 non-blink face samples during the 16-second sweep.</p>
              <div className="bench-actions">
                <button type="button" className="primary" onClick={startCalibrationFlow}>
                  Try again
                </button>
                <button type="button" onClick={stopCalibrationFlow}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {calStage === 'ready' && (
            <div className="bench-cal-panel">
              <h2>Accuracy check</h2>
              <p>
                {backend === 'realeye'
                  ? 'All 17 calibration points recorded.'
                  : '13-anchor dwell-glide sweep complete.'}{' '}
                Next, look at each of the 3 check dots as it moves.
              </p>
              <div className="bench-actions">
                <button type="button" className="primary" onClick={() => void runAccuracyCheck()}>
                  Start accuracy check
                </button>
                <button type="button" onClick={stopCalibrationFlow}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {calStage === 'accuracy' && (
            <>
              <div className="bench-cal-panel">
                <h2>
                  {calDotIndex < 0
                    ? backend === 'realeye'
                      ? 'Fitting RealEye ridge model…'
                      : 'Fitting v5 Huber-IRLS model…'
                    : `Measuring check dot ${calDotIndex + 1} of ${CHECK_SPOTS.length}`}
                </h2>
                <p>Keep looking at the yellow dot until it moves.</p>
              </div>
              {calDotIndex >= 0 && (
                <div
                  className="bench-cal-dot check"
                  style={{
                    left: `${CHECK_SPOTS[calDotIndex]!.x * 100}%`,
                    top: `${CHECK_SPOTS[calDotIndex]!.y * 100}%`,
                  }}
                />
              )}
            </>
          )}

          {calStage === 'result' && (
            <div className="bench-cal-panel">
              <h2>{BACKEND_LABELS[backend]} — Calibration finished</h2>
              <p>
                Median error:{' '}
                <strong>{calErrorPx === null ? 'No reading' : `${Math.round(calErrorPx)} px`}</strong> · Samples:{' '}
                <strong>{calSampleCount ?? '–'}</strong> · Duration:{' '}
                <strong>{calDurationMs === null ? '–' : `${(calDurationMs / 1000).toFixed(1)} s`}</strong>
              </p>
              <p>
                Check dots:{' '}
                {CHECK_SPOTS.map((_, idx) => `Dot ${idx + 1}: ${calibrationDotErrorLabel(calDotErrors[idx] ?? null)}`).join(
                  ' · ',
                )}
              </p>
              <div className="bench-actions">
                <button type="button" className="primary" onClick={() => setCalStage('idle')}>
                  Continue to benchmark
                </button>
                <button type="button" onClick={startCalibrationFlow}>
                  Recalibrate
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function fmtPx(value: number | null): string {
  return value === null ? '–' : `${value.toFixed(1)}`
}

function fmtSignedPx(value: number | null): string {
  if (value === null) return '–'
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}`
}

function fmtSlope(value: number | null): string {
  return value === null ? '–' : value.toFixed(2)
}

function monotonicNow(): number {
  return performance.now()
}

function mostFrequentLabel(labels: readonly (string | null)[]): string | null {
  const counts = new Map<string, number>()
  for (const label of labels) {
    if (label === null) continue
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  let best: string | null = null
  let bestCount = 0
  for (const [label, count] of counts) {
    if (count > bestCount) {
      best = label
      bestCount = count
    }
  }
  return best
}
