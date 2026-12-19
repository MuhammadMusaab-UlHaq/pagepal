import { useEffect, useRef, useState } from 'react'
import { startCamera, type CameraStatus } from '../attention/camera.ts'
import type { HandCommand } from '../attention/handCommands.ts'
import type { HandAction } from '../attention/handIntent.ts'
import {
  subscribeHandTelemetry,
  trackHands,
  type Feedback,
  type HandFrameTelemetry,
  type HandStatus,
} from '../attention/handTracking.ts'
import { HandPractice, type PracticeHandle } from '../reader/HandPractice.tsx'
import '../reader/HandControls.css'
import { triggerDownload } from './gazeBenchmark/export.ts'
import { READING_PARAGRAPHS } from './gazeBenchmark/protocols.ts'
import { buildGestureBenchmarkExport } from './gestureBenchmark/export.ts'
import {
  buildGuidedTrials,
  buildNaturalMovementTrials,
  CONDITION_INSTRUCTIONS,
  currentIncidentalPrompt,
  EXECUTE_MS,
  FALSE_POSITIVE_DURATION_MS,
  GESTURE_DEFINITIONS,
  POST_RECOG_HOLD_MS,
  PREP_MS,
  PROTOCOL_LABELS,
  RESET_MAX_WAIT_MS,
  RESET_MIN_MS,
} from './gestureBenchmark/protocols.ts'
import { commandFromTelemetry, scoreGuidedTrial, summarizeBenchmark } from './gestureBenchmark/scoring.ts'
import type {
  BenchmarkProtocolId,
  FalsePositiveEvent,
  FalsePositiveRunResult,
  GestureCommand,
  GuidedTrialPlan,
  GuidedTrialResult,
  HandTelemetrySample,
  RecognizedCommandEvent,
  TrialPhase,
} from './gestureBenchmark/types.ts'
import './GestureBenchmarkPage.css'

const STATUS_LABELS: Record<HandStatus, string> = {
  loading: 'Starting gesture tracking…',
  waiting: 'Neutral / hold one hand steady',
  ready: 'Ready for swipe or thumb hold',
  rest: 'Command fired — relax hand',
  blocked: 'Gestures paused (focus or input)',
  failed: 'Hand tracking unavailable',
  pair: 'Show one hand at a time',
  lag: 'Waiting for a fresh frame',
}

const COMMAND_LABELS: Record<GestureCommand, string> = {
  swipe_left: 'Swipe left',
  swipe_right: 'Swipe right',
  thumbs_up: 'Thumbs up',
  thumbs_down: 'Thumbs down',
}

const NEUTRAL_CONFIRM_MS = 300
const RECENT_SAMPLE_WINDOW_MS = 2000

interface ActiveGuidedRun {
  kind: 'guided'
  protocolId: 'G01_G04_ALL' | 'G01' | 'G02' | 'G03' | 'G04' | 'G07'
  isNatural: boolean
  plans: GuidedTrialPlan[]
  trialIdx: number
  phase: 'reset' | 'prep' | 'execute'
  phaseStartedAt: number
  neutralSinceAt: number | null
  neutralSeenInReset: boolean
  prepCommandSeen: boolean
  executeEndedAtLimit: number
  events: RecognizedCommandEvent[]
}

interface ActiveFpRun {
  kind: 'fp'
  protocolId: 'G05' | 'G06'
  startedAt: number
  endsAt: number
  events: FalsePositiveEvent[]
}

type ActiveRun = ActiveGuidedRun | ActiveFpRun

interface StageDisplay {
  running: boolean
  phase: TrialPhase
  headline: string
  detail: string
  progressText: string
  remainingMs: number
  incidentalPrompt: string | null
  fpEvents: FalsePositiveEvent[]
}

const IDLE_STAGE: StageDisplay = {
  running: false,
  phase: 'idle',
  headline: 'Ready to run independent gesture checks',
  detail: 'Start the camera, verify landmarks in the preview, pick a protocol, and click Start.',
  progressText: '',
  remainingMs: 0,
  incidentalPrompt: null,
  fpEvents: [],
}

function isNeutralFrame(frame: HandFrameTelemetry): boolean {
  return !frame.palmOpen && frame.thumbCandidate === null && frame.status !== 'rest'
}

export function GestureBenchmarkPage() {
  const [sessionId] = useState(() => crypto.randomUUID())
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('off')
  const [handStatus, setHandStatus] = useState<HandStatus>('loading')
  const [protocolId, setProtocolId] = useState<BenchmarkProtocolId>('G01_G04_ALL')
  const [telemetry, setTelemetry] = useState<HandFrameTelemetry | null>(null)
  const [lastCommandText, setLastCommandText] = useState<string>('None')
  const [stage, setStage] = useState<StageDisplay>(IDLE_STAGE)

  const [guidedTrials, setGuidedTrials] = useState<GuidedTrialResult[]>([])
  const [naturalTrials, setNaturalTrials] = useState<GuidedTrialResult[]>([])
  const [fpRuns, setFpRuns] = useState<FalsePositiveRunResult[]>([])
  const [perfSamples, setPerfSamples] = useState<{ delayMs: number; actualHz: number | null }[]>([])
  const [staleDroppedCount, setStaleDroppedCount] = useState(0)
  const [lastTrialResult, setLastTrialResult] = useState<GuidedTrialResult | null>(null)

  const practiceRef = useRef<PracticeHandle>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const cameraAbortRef = useRef<AbortController | null>(null)
  const activeRunRef = useRef<ActiveRun | null>(null)
  const recentSamplesRef = useRef<HandTelemetrySample[]>([])
  const lastUiTelemetryAtRef = useRef(0)

  useEffect(() => {
    document.title = 'PagePal — Gesture Benchmark (Dev)'
  }, [])

  const syncStageFromRun = (run: ActiveRun, now: number) => {
    if (run.kind === 'fp') {
      const elapsed = Math.max(0, now - run.startedAt)
      const prompt = run.protocolId === 'G06' ? currentIncidentalPrompt(elapsed).label : null
      setStage({
        running: true,
        phase: run.protocolId === 'G05' ? 'reading' : 'incidental',
        headline:
          run.protocolId === 'G05'
            ? 'G05 — Read quietly for 60 s (hands natural, no deliberate gestures)'
            : `G06 — ${prompt ?? 'Perform incidental movements'}`,
        detail:
          run.protocolId === 'G05'
            ? 'Read the passage naturally at normal pace. Every unintended gesture trigger is recorded.'
            : 'Follow the rotating everyday actions naturally while reading or resting.',
        progressText: `${Math.round(elapsed / 1000)} s / ${FALSE_POSITIVE_DURATION_MS / 1000} s`,
        remainingMs: Math.max(0, run.endsAt - now),
        incidentalPrompt: prompt,
        fpEvents: [...run.events],
      })
      return
    }

    const plan = run.plans[run.trialIdx]!
    const def = GESTURE_DEFINITIONS[plan.gestureId]
    const counter = `Trial ${run.trialIdx + 1} / ${run.plans.length}`
    if (run.phase === 'reset') {
      setStage({
        running: true,
        phase: 'reset',
        headline: 'Relax hand to neutral before next attempt',
        detail: run.neutralSeenInReset
          ? `Neutral pose confirmed (${counter}). Next cue coming up.`
          : `Drop hand or relax fingers until neutral (${counter}).`,
        progressText: counter,
        remainingMs: Math.max(0, run.phaseStartedAt + RESET_MIN_MS - now),
        incidentalPrompt: null,
        fpEvents: [],
      })
      return
    }
    if (run.phase === 'prep') {
      setStage({
        running: true,
        phase: 'prep',
        headline: `Get ready: ${plan.gestureId} — ${def.name}`,
        detail: plan.instruction,
        progressText: counter,
        remainingMs: Math.max(0, run.phaseStartedAt + PREP_MS - now),
        incidentalPrompt: null,
        fpEvents: [],
      })
      return
    }
    setStage({
      running: true,
      phase: 'execute',
      headline: `GO: ${plan.gestureId} — ${def.name}`,
      detail:
        plan.condition === 'normal'
          ? def.instruction
          : `${def.instruction} (${CONDITION_INSTRUCTIONS[plan.condition]})`,
      progressText: counter,
      remainingMs: Math.max(0, run.executeEndedAtLimit - now),
      incidentalPrompt: null,
      fpEvents: [],
    })
  }

  // Keep TS narrow without adding extra fields to ActiveGuidedRun by helper:
  const finishGuidedTrial = (run: ActiveGuidedRun, now: number) => {
    const plan = run.plans[run.trialIdx]!
    const scored = scoreGuidedTrial(
      run.protocolId,
      plan,
      run.phaseStartedAt,
      now,
      run.events,
      recentSamplesRef.current,
      run.neutralSeenInReset,
      run.prepCommandSeen,
    )
    setLastTrialResult(scored)
    if (run.isNatural) setNaturalTrials((prev) => [...prev, scored])
    else setGuidedTrials((prev) => [...prev, scored])

    const nextIdx = run.trialIdx + 1
    if (nextIdx >= run.plans.length) {
      activeRunRef.current = null
      setStage(IDLE_STAGE)
      return
    }
    run.trialIdx = nextIdx
    run.phase = 'reset'
    run.phaseStartedAt = now
    run.neutralSinceAt = null
    run.neutralSeenInReset = false
    run.prepCommandSeen = false
    run.events = []
  }

  const advanceRunClock = (now: number, latestFrame?: HandFrameTelemetry) => {
    const run = activeRunRef.current
    if (!run) return
    if (run.kind === 'fp') {
      if (now >= run.endsAt) {
        const result: FalsePositiveRunResult = {
          protocolId: run.protocolId,
          plannedDurationMs: FALSE_POSITIVE_DURATION_MS,
          actualDurationMs: Math.round(now - run.startedAt),
          completed: true,
          unintendedCount: run.events.length,
          events: [...run.events],
        }
        setFpRuns((prev) => [...prev, result])
        activeRunRef.current = null
        setStage(IDLE_STAGE)
        return
      }
      syncStageFromRun(run, now)
      return
    }

    if (run.phase === 'reset') {
      if (latestFrame) {
        if (isNeutralFrame(latestFrame)) {
          run.neutralSinceAt ??= now
          if (now - run.neutralSinceAt >= NEUTRAL_CONFIRM_MS) run.neutralSeenInReset = true
        } else {
          run.neutralSinceAt = null
          run.neutralSeenInReset = false
        }
      }
      const elapsed = now - run.phaseStartedAt
      if ((elapsed >= RESET_MIN_MS && run.neutralSeenInReset) || elapsed >= RESET_MAX_WAIT_MS) {
        run.phase = 'prep'
        run.phaseStartedAt = now
        run.prepCommandSeen = false
      }
    } else if (run.phase === 'prep') {
      if (now - run.phaseStartedAt >= PREP_MS) {
        run.phase = 'execute'
        run.phaseStartedAt = now
        run.executeEndedAtLimit = now + EXECUTE_MS
        run.events = []
      }
    } else if (run.phase === 'execute') {
      if (now >= run.executeEndedAtLimit) {
        finishGuidedTrial(run, now)
        if (!activeRunRef.current) return
      }
    }
    syncStageFromRun(run, now)
  }

  const onTelemetry = (frame: HandFrameTelemetry) => {
    const cmdInfo = commandFromTelemetry(frame)
    if (cmdInfo) setLastCommandText(COMMAND_LABELS[cmdInfo.command])

    recentSamplesRef.current.push({
      at: frame.at,
      count: frame.count,
      status: frame.status,
      handX: frame.handX,
      handY: frame.handY,
      palmOpen: frame.palmOpen,
      thumbCandidate: frame.thumbCandidate,
      progress: frame.progress,
      delayMs: frame.delayMs,
      actualHz: frame.actualHz,
      staleDropped: frame.staleDropped,
    })
    recentSamplesRef.current = recentSamplesRef.current.filter(
      (s) => frame.at - s.at <= RECENT_SAMPLE_WINDOW_MS,
    )

    if (frame.staleDropped) {
      if (activeRunRef.current) setStaleDroppedCount((c) => c + 1)
    } else if (activeRunRef.current) {
      setPerfSamples((prev) => [...prev, { delayMs: frame.delayMs, actualHz: frame.actualHz }])
    }

    const run = activeRunRef.current
    const now = performance.now()
    if (run?.kind === 'fp' && cmdInfo) {
      const elapsedMs = Math.max(0, Math.round(now - run.startedAt))
      run.events.push({
        at: frame.at,
        elapsedMs,
        command: cmdInfo.command,
        activePrompt: run.protocolId === 'G06' ? currentIncidentalPrompt(elapsedMs).label : null,
        pose: frame.pose,
      })
    } else if (run?.kind === 'guided') {
      if (run.phase === 'prep' && cmdInfo && !frame.staleDropped) {
        run.prepCommandSeen = true
      } else if (run.phase === 'execute' && cmdInfo && !frame.staleDropped) {
        run.events.push({
          at: frame.at,
          command: cmdInfo.command,
          delayMs: frame.delayMs,
          source: cmdInfo.source,
        })
        if (run.events.length === 1) {
          run.executeEndedAtLimit = Math.min(run.executeEndedAtLimit, now + POST_RECOG_HOLD_MS)
        }
      }
    }

    if (run) advanceRunClock(now, frame)

    if (frame.receivedAt - lastUiTelemetryAtRef.current >= 90 || cmdInfo) {
      lastUiTelemetryAtRef.current = frame.receivedAt
      setTelemetry(frame)
    }
  }

  const onTelemetryRef = useRef(onTelemetry)
  const advanceClockRef = useRef(advanceRunClock)
  useEffect(() => {
    onTelemetryRef.current = onTelemetry
    advanceClockRef.current = advanceRunClock
  })

  useEffect(() => {
    return subscribeHandTelemetry((frame) => onTelemetryRef.current(frame))
  }, [])

  useEffect(() => {
    if (!stage.running) return
    const timer = window.setInterval(() => advanceClockRef.current(performance.now()), 100)
    return () => clearInterval(timer)
  }, [stage.running])

  const startTracking = () => {
    if (cameraStatus === 'on' || cameraStatus === 'starting') return
    const controller = new AbortController()
    cameraAbortRef.current = controller
    setHandStatus('loading')
    // Gaze stays uncalibrated/off; startCamera provides the local video stream and drives subscribeHandFrames.
    startCamera(() => {}, setCameraStatus, () => null, controller.signal)
    const stopHands = trackHands(
      () => false,
      setHandStatus,
      (fb: Feedback) => practiceRef.current?.feedback(fb),
      (cmd: HandCommand) => {
        if (cmd.kind !== 'clear') practiceRef.current?.recognize(cmd)
      },
      () => 'gesture-benchmark',
      (action: HandAction | null) => {
        // Purely feed benchmark practice UI; never trigger reader scroll, page turn, or TTS.
        if (action) practiceRef.current?.recognize(action)
      },
    )
    controller.signal.addEventListener('abort', stopHands, { once: true })
  }

  const stopTracking = () => {
    stopRun(false)
    cameraAbortRef.current?.abort()
    cameraAbortRef.current = null
    setTelemetry(null)
    setHandStatus('loading')
    setLastCommandText('None')
  }

  useEffect(() => {
    return () => {
      cameraAbortRef.current?.abort()
    }
  }, [])

  const stopRun = (recordPartialFp = true) => {
    const run = activeRunRef.current
    if (run?.kind === 'fp' && recordPartialFp) {
      const now = performance.now()
      const partial: FalsePositiveRunResult = {
        protocolId: run.protocolId,
        plannedDurationMs: FALSE_POSITIVE_DURATION_MS,
        actualDurationMs: Math.round(now - run.startedAt),
        completed: false,
        unintendedCount: run.events.length,
        events: [...run.events],
      }
      setFpRuns((prev) => [...prev, partial])
    }
    activeRunRef.current = null
    setStage(IDLE_STAGE)
  }

  const startProtocol = () => {
    if (cameraStatus !== 'on' || handStatus === 'loading' || handStatus === 'failed') return
    const now = performance.now()
    if (protocolId === 'G05' || protocolId === 'G06') {
      const run: ActiveFpRun = {
        kind: 'fp',
        protocolId,
        startedAt: now,
        endsAt: now + FALSE_POSITIVE_DURATION_MS,
        events: [],
      }
      activeRunRef.current = run
      syncStageFromRun(run, now)
      return
    }
    const isNatural = protocolId === 'G07'
    const plans = isNatural ? buildNaturalMovementTrials() : buildGuidedTrials(protocolId)
    const run: ActiveGuidedRun = {
      kind: 'guided',
      protocolId,
      isNatural,
      plans,
      trialIdx: 0,
      phase: 'reset',
      phaseStartedAt: now,
      neutralSinceAt: null,
      neutralSeenInReset: false,
      prepCommandSeen: false,
      executeEndedAtLimit: 0,
      events: [],
    }
    activeRunRef.current = run
    syncStageFromRun(run, now)
  }

  const clearResults = () => {
    stopRun(false)
    setGuidedTrials([])
    setNaturalTrials([])
    setFpRuns([])
    setPerfSamples([])
    setStaleDroppedCount(0)
    setLastTrialResult(null)
  }

  const summary = summarizeBenchmark(
    guidedTrials,
    naturalTrials,
    fpRuns,
    perfSamples,
    staleDroppedCount,
  )

  const handleExportJson = () => {
    const payload = buildGestureBenchmarkExport({
      sessionId,
      summary,
      guidedTrials,
      naturalMovementTrials: naturalTrials,
      falsePositiveRuns: fpRuns,
    })
    triggerDownload(
      `gesture-benchmark-${sessionId.slice(0, 8)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    )
  }

  const cameraActive = cameraStatus === 'on' || cameraStatus === 'starting'
  const canStart = cameraStatus === 'on' && handStatus !== 'loading' && handStatus !== 'failed'

  return (
    <div className="gbench-root">
      <header className="gbench-toolbar">
        <span className="gbench-title">PagePal Gesture Benchmark (Dev)</span>

        <div className="gbench-group">
          <button
            type="button"
            className={cameraActive ? 'danger' : 'primary'}
            onClick={cameraActive ? stopTracking : startTracking}
          >
            {cameraActive ? 'Stop camera' : 'Start camera'}
          </button>
        </div>

        <div className="gbench-group">
          <label htmlFor="gesture-protocol-select">Protocol:</label>
          <select
            id="gesture-protocol-select"
            value={protocolId}
            disabled={stage.running}
            onChange={(e) => setProtocolId(e.target.value as BenchmarkProtocolId)}
          >
            {(Object.keys(PROTOCOL_LABELS) as BenchmarkProtocolId[]).map((id) => (
              <option key={id} value={id}>
                {PROTOCOL_LABELS[id]}
              </option>
            ))}
          </select>
        </div>

        <div className="gbench-group">
          {!stage.running ? (
            <button type="button" className="primary" disabled={!canStart} onClick={startProtocol}>
              Start protocol
            </button>
          ) : (
            <button type="button" className="danger" onClick={() => stopRun(true)}>
              Stop protocol
            </button>
          )}
          <button type="button" disabled={stage.running} onClick={clearResults}>
            Clear results
          </button>
          <button
            type="button"
            disabled={
              guidedTrials.length === 0 && naturalTrials.length === 0 && fpRuns.length === 0
            }
            onClick={handleExportJson}
          >
            Export JSON
          </button>
        </div>
      </header>

      <div className="gbench-telemetry">
        <span>
          Camera: <strong>{cameraStatus}</strong>
        </span>
        <span>
          Hand tracker: <strong>{STATUS_LABELS[handStatus]}</strong>
        </span>
        <span>
          Pose: <strong>{telemetry?.pose ?? '–'}</strong>
        </span>
        <span>
          Last recognized: <strong>{lastCommandText}</strong>
        </span>
        <span>
          Hold progress:{' '}
          <strong>{telemetry ? `${Math.round(telemetry.progress * 100)}%` : '0%'}</strong>
        </span>
        <span>
          Worker latency: <strong>{telemetry ? `${telemetry.delayMs} ms` : '–'}</strong>
        </span>
        <span>
          Rate:{' '}
          <strong>
            {telemetry ? `${telemetry.actualHz ?? '–'} / ${telemetry.targetHz} Hz` : '–'}
          </strong>
        </span>
        <span>
          Stale drops: <strong>{staleDroppedCount}</strong>
        </span>
      </div>

      <main className="gbench-main">
        <section className="gbench-card gbench-practice-wrap" aria-label="Hand preview and status">
          <h2>Mirrored Hand Preview & Recognition Pipeline</h2>
          <HandPractice ref={practiceRef} strip={stripRef} label={STATUS_LABELS[handStatus]} />
        </section>

        <section className="gbench-card gbench-stage-box" aria-label="Guided test instructions">
          <h2>Guided Test Stage</h2>
          <span
            className={`gbench-phase-pill ${
              stage.phase === 'execute'
                ? 'is-go'
                : stage.phase === 'reset'
                  ? 'is-reset'
                  : ''
            }`}
          >
            {stage.running
              ? `${stage.phase.toUpperCase()} · ${stage.progressText}`
              : 'IDLE'}
          </span>

          <h3 className="gbench-prompt-title">{stage.headline}</h3>
          <p className="gbench-prompt-detail">{stage.detail}</p>

          {stage.running && (
            <div className="gbench-countdown">
              Remaining in phase: {(stage.remainingMs / 1000).toFixed(1)} s
            </div>
          )}

          {stage.phase === 'reading' && (
            <div className="gbench-reading-box" aria-label="Quiet reading passage">
              {READING_PARAGRAPHS.map((p) => (
                <p key={p.id}>{p.text}</p>
              ))}
            </div>
          )}

          {(stage.phase === 'reading' || stage.phase === 'incidental') && (
            <div className="gbench-feedback-line">
              Unintended triggers in current run: <strong>{stage.fpEvents.length}</strong>
              {stage.fpEvents.length > 0 && (
                <ul className="gbench-fp-list">
                  {stage.fpEvents.map((e, i) => (
                    <li key={i}>
                      {(e.elapsedMs / 1000).toFixed(1)} s — {COMMAND_LABELS[e.command]} (
                      {e.pose}
                      {e.activePrompt ? `; during: ${e.activePrompt}` : ''})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {lastTrialResult && (
            <div className="gbench-feedback-line">
              Last trial ({lastTrialResult.gestureId}, {lastTrialResult.condition}):{' '}
              <strong>{lastTrialResult.outcome.toUpperCase()}</strong>
              {lastTrialResult.invalidReason ? ` (${lastTrialResult.invalidReason})` : ''}
              {lastTrialResult.firstCommand
                ? ` · got ${COMMAND_LABELS[lastTrialResult.firstCommand]}`
                : ' · no command'}
              {lastTrialResult.instructionToRecognitionMs !== null
                ? ` · cue→rec ${lastTrialResult.instructionToRecognitionMs} ms`
                : ''}
              {lastTrialResult.onsetToRecognitionMs !== null
                ? ` · onset→rec ${lastTrialResult.onsetToRecognitionMs} ms`
                : ''}
              {lastTrialResult.duplicateCount > 0
                ? ` · ${lastTrialResult.duplicateCount} duplicate(s)`
                : ''}
            </div>
          )}
        </section>
      </main>

      <section className="gbench-summary">
        <div className="gbench-tables-grid">
          <div className="gbench-card">
            <h2>Guided Recognition (G01–G04)</h2>
            <div className="gbench-table-wrap">
              <table className="gbench-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Gesture</th>
                    <th>Pass / Valid (Inv)</th>
                    <th>Wrong / Miss</th>
                    <th>Wrong Dir</th>
                    <th>Dup</th>
                    <th>Med Cue→Rec</th>
                    <th>Med Onset→Rec</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.perGesture.map((row) => (
                    <tr key={row.gestureId}>
                      <td>{row.gestureId}</td>
                      <td>{row.name}</td>
                      <td>
                        {row.correct}/{row.validAttempts}
                        {row.invalid > 0 ? ` (${row.invalid} inv)` : ''}
                        {row.accuracyPct !== null ? ` · ${row.accuracyPct}%` : ''}
                      </td>
                      <td>
                        {row.incorrect}/{row.missed}
                      </td>
                      <td>{row.wrongDirectionCount}</td>
                      <td>{row.duplicateCount}</td>
                      <td>
                        {row.medianInstructionLatencyMs !== null
                          ? `${Math.round(row.medianInstructionLatencyMs)} ms`
                          : '–'}
                      </td>
                      <td>
                        {row.medianOnsetLatencyMs !== null
                          ? `${Math.round(row.medianOnsetLatencyMs)} ms`
                          : '–'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="gbench-card">
            <h2>Provisional Acceptance Criteria</h2>
            <div className="gbench-table-wrap">
              <table className="gbench-table">
                <thead>
                  <tr>
                    <th>Criterion</th>
                    <th>Target</th>
                    <th>Measured</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.acceptance.map((item) => (
                    <tr key={item.id}>
                      <td>{item.label}</td>
                      <td>{item.target}</td>
                      <td>{item.measured}</td>
                      <td>
                        <span className={`gbench-badge ${item.status}`}>
                          {item.status.toUpperCase()}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="gbench-card">
          <h2>False-Positive Screening, Natural Movement (G07) & Worker Performance</h2>
          <div className="gbench-table-wrap">
            <table className="gbench-table">
              <thead>
                <tr>
                  <th>G05 Quiet (60 s)</th>
                  <th>G06 Incidental (60 s)</th>
                  <th>G07 Natural Movement</th>
                  <th>Worker Delay (Med / P90)</th>
                  <th>Actual Rate (Med / Min)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    {summary.falsePositive.g05Completed
                      ? `${summary.falsePositive.g05Count} triggers (${summary.falsePositive.g05DurationS} s)`
                      : 'Not completed'}
                  </td>
                  <td>
                    {summary.falsePositive.g06Completed
                      ? `${summary.falsePositive.g06Count} triggers (${summary.falsePositive.g06DurationS} s)`
                      : 'Not completed'}
                  </td>
                  <td>
                    {summary.naturalMovement.attempts > 0
                      ? `${summary.naturalMovement.correct}/${summary.naturalMovement.validAttempts}${summary.naturalMovement.invalid > 0 ? ` (${summary.naturalMovement.invalid} inv)` : ''} (${summary.naturalMovement.accuracyPct ?? '–'}%), med onset ${
                          summary.naturalMovement.medianOnsetLatencyMs !== null
                            ? `${Math.round(summary.naturalMovement.medianOnsetLatencyMs)} ms`
                            : '–'
                        }`
                      : 'Not completed'}
                  </td>
                  <td>
                    {summary.performance.medianDelayMs !== null
                      ? `${Math.round(summary.performance.medianDelayMs)} / ${Math.round(
                          summary.performance.p90DelayMs ?? summary.performance.medianDelayMs,
                        )} ms`
                      : '–'}
                  </td>
                  <td>
                    {summary.performance.medianActualHz !== null
                      ? `${summary.performance.medianActualHz.toFixed(1)} / ${summary.performance.minActualHz} Hz`
                      : '–'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  )
}
