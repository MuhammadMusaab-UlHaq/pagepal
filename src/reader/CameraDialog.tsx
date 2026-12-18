import { useEffect, useEffectEvent, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import {
  checkGazeAccuracy,
  recordDot,
  restartPoseBaseline,
  showCameraCheck,
  type CameraCheckState,
} from '../attention/camera.ts'
import { formatDuration } from '../attention/contextLayer.ts'
import { CALIBRATION_SPOTS, CHECK_SPOTS, type Point } from '../attention/gaze.ts'
import * as session from '../attention/session.ts'
import type { GazeStatus, SessionCamera } from '../attention/session.ts'
import {
  AWAY_AFTER_S,
  POSE_BASELINE_S,
  RECAP_AFTER_AWAY_S,
  REREAD_COUNT,
  REREAD_WINDOW_S,
  SIGNAL_PERSIST_S,
  GAZE_MAX_ERROR_PX,
} from '../attention/thresholds.ts'
import { calibrationDotErrorLabel, calibrationErrorMeterValue } from './calibrationResult.ts'
import { ANNOUNCE_DELAY_MS } from './BuddyPanel.tsx'

export type CameraDialogStep = 'ask' | 'check'

/** Within the camera check: preview, 17 calibration dots, lead-in, fitting/accuracy check, then result. */
type CheckStage = 'preview' | 'dots' | 'ready' | 'accuracy' | 'result'

// Match RealEye's demo: wait 200 ms after the click/press so the gaze is settled squarely on the dot.
const DOT_CAPTURE_DELAY_MS = 200
const AUTO_SETTLE_MS = 850

const DRIFT_WAIT = formatDuration(SIGNAL_PERSIST_S * 1000)
const RECAP_WAIT = formatDuration(RECAP_AFTER_AWAY_S * 1000)
const AWAY_WAIT = formatDuration(AWAY_AFTER_S * 1000)
const BASELINE_WAIT = formatDuration(POSE_BASELINE_S * 1000)
const REREAD_WITHIN = formatDuration(REREAD_WINDOW_S * 1000)

const ALLOW_LATER =
  'Allow camera access in Chrome’s site settings, then select Turn camera on.'
const CLOSE_OTHER_APPS =
  'Close other apps using the camera, then select Turn camera on.'

interface CameraDialogProps {
  initialStep: CameraDialogStep
  fromStart: boolean // opened by Start session, which has just started the session
  initialCalibrate: boolean
  dropMessage: string
  camera: SessionCamera
  gaze: GazeStatus
  onChoose: (useCamera: boolean) => Promise<boolean> // saves the choice and starts the session; false if it didn't start
  onSkipSession: () => void // stops the camera for this session only; the saved choice stays 'on'
  onCameraOff: () => void // saves 'off' and stops the camera; the session carries on
  onClose: () => void
}

/**
 * On the first Start session, asks whether to use the camera. Each time the camera starts after that (and on
 * Check camera), shows the mirrored preview so the student can set the laptop up, learns their reading posture,
 * and then says what the camera sees right now and what that means while they read. From there the student can
 * calibrate their eyes: 17 dots one at a time across the window, then an accuracy check, then what it found.
 */
export function CameraDialog({
  initialStep,
  fromStart,
  initialCalibrate,
  dropMessage,
  camera,
  gaze,
  onChoose,
  onSkipSession,
  onCameraOff,
  onClose,
}: CameraDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [checking, setChecking] = useState(initialStep === 'check')
  const [statusShown, setStatusShown] = useState(false)
  const [checkState, setCheckState] = useState<CameraCheckState>({ pose: null, baselineSet: false })
  const [stage, setStage] = useState<CheckStage>('preview')
  const [dotIndex, setDotIndex] = useState(0) // in CALIBRATION_SPOTS, or in CHECK_SPOTS for the accuracy check
  const [automatic, setAutomatic] = useState(false)
  const [recording, setRecording] = useState(false)
  const [lostFace, setLostFace] = useState(false)
  const [errorPx, setErrorPx] = useState<number | null>(null)
  const [dotErrors, setDotErrors] = useState<(number | null)[]>([])
  const [stopped, setStopped] = useState(false) // calibrating was stopped, so the preview says gaze is off
  const dotRef = useRef<HTMLButtonElement>(null)
  const startCheckRef = useRef<HTMLButtonElement>(null)
  const calibrateWhenReady = useRef(initialCalibrate)
  const calibration = useRef(0) // counts calibration runs, so one that was stopped drops what comes back late
  const noCamera = checking && (camera === 'blocked' || camera === 'failed')
  const canCalibrate = camera === 'on' && checkState.baselineSet
  const calibratingStage = stage === 'dots' || stage === 'ready' || stage === 'accuracy'
  const calibrating = checking && !noCamera && calibratingStage

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal() // StrictMode runs this twice in development
  }, [])

  // After showModal(), which focuses the first button: the heading says what this step is about, and the button
  // pressed may have gone. While calibrating, the dot takes focus instead, and before the accuracy check its
  // start button, so Space presses them.
  useEffect(() => {
    if (stage === 'dots') dotRef.current?.focus()
    else if (stage === 'ready') startCheckRef.current?.focus()
    else headingRef.current?.focus()
  }, [checking, noCamera, stage])

  useEffect(() => {
    if (stage === 'dots') dotRef.current?.focus()
  }, [stage, dotIndex])

  // Space presses the dot wherever the focus is, as a click elsewhere in the window takes it from the dot.
  useEffect(() => {
    if (stage !== 'dots') return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== ' ' || event.repeat || event.target instanceof HTMLButtonElement) return
      event.preventDefault()
      dotRef.current?.click()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [stage])

  // A calibration still running when the camera stops, or the dialog goes, comes to nothing: stopping the camera
  // has dropped its samples. The check goes back to the preview, or to what went wrong.
  const [cameraBefore, setCameraBefore] = useState(camera)
  if (camera !== cameraBefore) {
    setCameraBefore(camera)
    if (camera !== 'on' && calibratingStage) {
      setRecording(false)
      setStage('preview')
    }
  }

  useEffect(() => {
    if (camera !== 'on') calibration.current += 1
  }, [camera])

  useEffect(() => {
    const runs = calibration
    return () => {
      runs.current += 1
    }
  }, [])

  // A screen reader reads out a live region's words only if it saw the region before they came.
  useEffect(() => {
    if (!checking) return
    const timer = setTimeout(() => setStatusShown(true), ANNOUNCE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [checking])

  // The camera's own stream, once it's on: Chrome asks for the camera only once.
  useEffect(() => {
    const video = videoRef.current
    if (!checking || camera !== 'on' || !video) return
    return showCameraCheck(video, setCheckState)
  }, [checking, camera])

  async function choose(useCamera: boolean) {
    if (!useCamera) {
      close()
      void onChoose(false)
      return
    }
    setChecking(true)
    // The notice in Messages says why it didn't start.
    if (!(await onChoose(true))) close()
  }

  function close() {
    dialogRef.current?.close()
  }

  function skipForSession() {
    close() // before focusing outside: an open modal makes the rest of the page inert
    onSkipSession()
  }

  function startDots() {
    if (!canCalibrate) return
    calibration.current += 1
    session.startCalibration()
    setAutomatic(false)
    setDotIndex(0)
    setLostFace(false)
    setDotErrors([])
    setRecording(false)
    setStopped(false)
    setStage('dots')
  }

  const startRequestedCalibration = useEffectEvent(() => startDots())

  useEffect(() => {
    if (!calibrateWhenReady.current || !canCalibrate) return
    calibrateWhenReady.current = false
    startRequestedCalibration()
  }, [canCalibrate])

  /** Escape, or Stop calibrating: back to the preview, with no calibration kept. */
  function stopCalibrating() {
    calibration.current += 1
    session.startCalibration()
    setRecording(false)
    setStopped(true)
    setStage('preview')
  }

  async function pressDot() {
    const spot = CALIBRATION_SPOTS[dotIndex]
    if (recording || !spot) return
    const run = calibration.current
    setRecording(true)
    setLostFace(false)
    await new Promise((resolve) => setTimeout(resolve, DOT_CAPTURE_DELAY_MS))
    const recorded =
      run === calibration.current &&
      (await recordDot({ x: spot.x * window.innerWidth, y: spot.y * window.innerHeight }))
    if (run !== calibration.current) return
    setRecording(false)
    if (!recorded) {
      setAutomatic(false)
      setLostFace(true)
    } else if (dotIndex + 1 < CALIBRATION_SPOTS.length) setDotIndex(dotIndex + 1)
    else setStage('ready')
  }

  useEffect(() => {
    if (stage !== 'dots' || !automatic || !canCalibrate) return
    const pause = () => setAutomatic(false)
    const timer = recording ? undefined : window.setTimeout(() => {
      if (document.hasFocus()) dotRef.current?.click()
      else pause()
    }, AUTO_SETTLE_MS)
    window.addEventListener('blur', pause)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('blur', pause)
    }
  }, [stage, automatic, recording, canCalibrate, dotIndex])

  async function startCheck() {
    const run = calibration.current
    setDotIndex(-1) // -1 while the eye model fits before the first check dot appears
    setStage('accuracy')
    const error = await checkGazeAccuracy(
      (index) => {
        if (run === calibration.current) setDotIndex(index)
      },
      (index, dotError) => {
        if (run !== calibration.current) return
        setDotErrors((before) => {
          const next = before.slice()
          next[index] = dotError
          return next
        })
      },
    )
    if (run !== calibration.current) return
    session.finishCalibration(error)
    setErrorPx(error)
    setStage('result')
  }

  function onCancel(event: SyntheticEvent<HTMLDialogElement>) {
    if (!calibrating) return
    event.preventDefault()
    stopCalibrating()
  }

  const stopButton = (
    <button type="button" className="quiet" aria-keyshortcuts="Escape" onClick={stopCalibrating}>
      Stop (Esc)
    </button>
  )

  return (
    <dialog
      ref={dialogRef}
      className={calibrating ? 'camera-dialog calibrating' : 'camera-dialog'}
      aria-labelledby="camera-dialog-title"
      aria-describedby="camera-dialog-description"
      onCancel={onCancel}
      onClose={() => {
        // Escape too. Chrome blocking it is the student's or their settings' answer; a camera that failed (another
        // app had it, a cable came out) is tried again next time, as when it fails outside this dialog.
        if (noCamera && camera === 'blocked') onCameraOff()
        onClose()
      }}
    >
      {dropMessage && (
        <p className="drop-guard-message" role="status" aria-live="polite">
          {dropMessage}
        </p>
      )}
      {noCamera ? (
        <>
          <h2 ref={headingRef} id="camera-dialog-title" tabIndex={-1}>
            {fromStart
              ? 'Session started without the camera'
              : camera === 'blocked'
                ? 'Chrome blocked the camera'
                : 'The camera stopped working'}
          </h2>
          <p id="camera-dialog-description" role="status">
            {statusShown && noCameraText(camera, fromStart)}
          </p>
          <div className="actions">
            <button type="button" className="primary" onClick={close}>
              Continue without the camera
            </button>
          </div>
        </>
      ) : checking ? (
        <>
          {/* Mounted through every stage, so the preview keeps poses held back until the dialog closes */}
          <video
            ref={videoRef}
            className="camera-preview"
            aria-label="Your camera, mirrored"
            hidden={stage !== 'preview'}
            autoPlay
            muted
            playsInline
          />
          {/* While dots show, the heading is for screen readers only and the text stays one short block, kept
              the same while a dot records, so nothing draws the eyes from the dot or sits near one. */}
          {stage === 'dots' ? (
            <>
              <div className="calibration-text measuring">
                <h2 ref={headingRef} id="camera-dialog-title" className="visually-hidden" tabIndex={-1}>
                  Calibrate your eyes
                </h2>
                <CalibrationProgress
                  label="Calibration progress"
                  value={dotIndex}
                  max={CALIBRATION_SPOTS.length}
                  valueText={`${dotIndex} of ${CALIBRATION_SPOTS.length} dots recorded`}
                />
                <p id="camera-dialog-description" role="status">
                  {lostFace
                    ? 'Hold your head still with both eyes in view. Try this dot again.'
                    : automatic
                      ? `Follow the bright dot with your eyes. ${dotIndex + 1} of ${CALIBRATION_SPOTS.length}.`
                      : `Look at dot ${dotIndex + 1} of ${CALIBRATION_SPOTS.length}. Click it, press Space or follow automatically.`}
                </p>
                <button type="button" aria-pressed={automatic} onClick={() => {
                  setLostFace(false)
                  setAutomatic(!automatic)
                }}>
                  {automatic ? 'Pause auto' : 'Follow automatically'}
                </button>
                {stopButton}
              </div>
              {CALIBRATION_SPOTS.map((spot, idx) => {
                const isCurrent = idx === dotIndex
                const isDone = idx < dotIndex
                const cls = [
                  'calibration-dot',
                  isCurrent && recording && 'recording',
                  isDone && 'done',
                  !isCurrent && !isDone && 'upcoming',
                ]
                  .filter(Boolean)
                  .join(' ')
                return (
                  <button
                    key={idx}
                    ref={isCurrent ? dotRef : undefined}
                    type="button"
                    className={cls}
                    style={spotStyle(spot)}
                    disabled={!isCurrent}
                    tabIndex={isCurrent ? 0 : -1}
                    aria-hidden={!isCurrent || undefined}
                    aria-label={
                      isCurrent
                        ? `Dot ${dotIndex + 1} of ${CALIBRATION_SPOTS.length}. Look at it and click it or press Space.`
                        : undefined
                    }
                    onClick={isCurrent ? () => void pressDot() : undefined}
                  />
                )
              })}
            </>
          ) : stage === 'ready' ? (
            <div className="calibration-text">
              <h2 ref={headingRef} id="camera-dialog-title" tabIndex={-1}>
                Check accuracy
              </h2>
              <CalibrationProgress
                label="Calibration progress"
                value={CALIBRATION_SPOTS.length}
                max={CALIBRATION_SPOTS.length}
                valueText={`${CALIBRATION_SPOTS.length} of ${CALIBRATION_SPOTS.length} dots recorded`}
              />
              <p id="camera-dialog-description">
                Follow the next {CHECK_SPOTS.length} dots with your eyes. Each moves on its own.
              </p>
              <div className="actions">
                <button ref={startCheckRef} type="button" className="primary" onClick={() => void startCheck()}>
                  Start the check
                </button>
                {stopButton}
              </div>
            </div>
          ) : stage === 'accuracy' ? (
            <>
              <div className="calibration-text measuring accuracy">
                <h2 ref={headingRef} id="camera-dialog-title" className="visually-hidden" tabIndex={-1}>
                  Checking how well it worked
                </h2>
                <CalibrationProgress
                  label="Eye check progress"
                  value={dotIndex < 0 ? 0 : dotIndex + 1}
                  max={CHECK_SPOTS.length}
                  valueText={`${dotIndex < 0 ? 0 : dotIndex + 1} of ${CHECK_SPOTS.length} check points measured`}
                />
                <p id="camera-dialog-description" role="status">
                  {dotIndex < 0
                    ? 'Preparing the accuracy check…'
                    : 'Keep looking at the dot until it moves. No need to press it.'}
                </p>
                {stopButton}
              </div>
              {dotIndex >= 0 && <div className="calibration-dot check" style={spotStyle(CHECK_SPOTS[dotIndex]!)} />}
            </>
          ) : stage === 'result' ? (
            <>
              <h2 ref={headingRef} id="camera-dialog-title" tabIndex={-1}>
                {gaze === 'on' ? 'Eyes calibrated' : 'Eye tracking needs another try'}
              </h2>
              <div id="camera-dialog-description">{resultText(gaze, errorPx)}</div>
              <CalibrationResultDetails errorPx={errorPx} dotErrors={dotErrors} />
              <div className="actions">
                <button type="button" className="primary" onClick={close}>
                  {gaze === 'on' ? 'Done' : 'Head tracking only'}
                </button>
                <button type="button" onClick={startDots}>
                  Calibrate again
                </button>
              </div>
            </>
          ) : (
            <>
              <h2 ref={headingRef} id="camera-dialog-title" tabIndex={-1}>
                Camera check
              </h2>
              <div id="camera-dialog-description" className="camera-rules">
                <p className="camera-live" role="status">{statusShown && liveLine(camera, checkState)}</p>
                {stopped && <p>Calibration stopped. Head tracking is still on.</p>}
                <p>Head tracking helps PagePal notice breaks. For help with passages you reread, calibrate eye tracking.</p>
                <p>Video stays in your browser. PagePal never saves or uploads it.</p>
                {camera === 'on' && checkState.baselineSet && (
                  <button type="button" className="quiet" onClick={restartPoseBaseline}>
                    Reset posture
                  </button>
                )}
              </div>
              <details className="camera-checklist">
                <summary>When will I get suggestions?</summary>
                <ul>
                  <li>Glances shorter than {DRIFT_WAIT} are ignored.</li>
                  <li>Look away or step away for {RECAP_WAIT} and you may get a recap when you return.</li>
                  <li>After {AWAY_WAIT} out of view, PagePal stops counting reading time.</li>
                  <li>Revisit a passage {REREAD_COUNT} times in {REREAD_WITHIN} with eye tracking on and you may get an explanation.</li>
                </ul>
              </details>
              <div className="check-actions">
                {!canCalibrate && (
                  <p id="calibrate-hint">Eye calibration will be available once your posture is set.</p>
                )}
                <div className="actions">
                  <button type="button" className="quiet" onClick={skipForSession}>
                    Skip camera this session
                  </button>
                  {gaze === 'on' ? (
                    <>
                      <button
                        type="button"
                        aria-disabled={!canCalibrate}
                        aria-describedby={canCalibrate ? undefined : 'calibrate-hint'}
                        onClick={startDots}
                      >
                        Calibrate again
                      </button>
                      <button type="button" className="primary" onClick={close}>
                        Done
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" onClick={close}>
                        Head tracking only
                      </button>
                      <button
                        type="button"
                        className="primary"
                        aria-disabled={!canCalibrate}
                        aria-describedby={canCalibrate ? undefined : 'calibrate-hint'}
                        onClick={startDots}
                      >
                        Calibrate eyes (30 sec)
                      </button>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <h2 ref={headingRef} id="camera-dialog-title" tabIndex={-1}>
            Use the camera while you read?
          </h2>
          <div className="camera-consent-layout">
            <CameraConsentIllustration />
            <div id="camera-dialog-description">
              <p>
                With the camera on, PagePal can offer a recap when you return and let you use hand gestures.
                You can still read, ask questions and get suggestions without it.
              </p>
              <p>
                Video stays in your browser. PagePal saves session events, such as when you looked away,
                on this device. You can change your choice in the camera menu.
              </p>
            </div>
          </div>
          <div className="actions camera-choice">
            <button type="button" className="quiet" onClick={close}>
              Cancel
            </button>
            <button type="button" onClick={() => void choose(false)}>
              Continue without camera
            </button>
            <button type="button" onClick={() => void choose(true)}>
              Use camera
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}

function noCameraText(camera: SessionCamera, fromStart: boolean): string {
  if (fromStart) {
    return camera === 'blocked'
      ? `Chrome blocked camera access. ${ALLOW_LATER}`
      : `The camera didn’t start. ${CLOSE_OTHER_APPS}`
  }
  return camera === 'blocked'
    ? `Your session will continue without the camera. ${ALLOW_LATER}`
    : `Your session will continue without the camera. ${CLOSE_OTHER_APPS}`
}

function spotStyle(spot: Point) {
  return { left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }
}

function CameraConsentIllustration() {
  return (
    <figure className="camera-consent-illustration">
      <svg
        viewBox="0 0 320 180"
        role="img"
        aria-label="A laptop camera is shown processing video inside this browser, with no path leaving the device."
      >
        <rect x="22" y="12" width="196" height="118" rx="8" fill="var(--bg-surface)" stroke="var(--hairline)" strokeWidth="2" />
        <rect x="34" y="26" width="172" height="90" rx="4" fill="var(--bg-subtle)" stroke="var(--hairline)" strokeWidth="2" />
        <circle cx="45" cy="37" r="3" fill="var(--sage-fill)" />
        <rect x="52" y="34" width="100" height="6" rx="3" fill="var(--ink-muted)" />
        <circle cx="82" cy="70" r="13" fill="var(--sage-soft)" stroke="var(--sage-text)" strokeWidth="2" />
        <path d="M70 94c2-10 22-10 24 0" fill="none" stroke="var(--sage-text)" strokeWidth="3" strokeLinecap="round" />
        <path d="M98 78h13m-4-4 4 4-4 4" fill="none" stroke="var(--sage-text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="116" y="58" width="72" height="43" rx="5" fill="var(--bg-surface)" stroke="var(--sage-text)" strokeWidth="2" />
        <circle cx="130" cy="72" r="4" fill="var(--sage-fill)" />
        <path d="M140 72h33M126 85h48" stroke="var(--ink-muted)" strokeWidth="3" strokeLinecap="round" />
        <path d="M12 137h216l-13 12H25z" fill="var(--bg-subtle)" stroke="var(--hairline)" strokeWidth="2" />
      </svg>
    </figure>
  )
}

function CalibrationProgress({
  label,
  value,
  max,
  valueText,
}: {
  label: string
  value: number
  max: number
  valueText: string
}) {
  return (
    <div
      className="calibration-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
    >
      <span style={{ width: `${max > 0 ? (value / max) * 100 : 0}%` }} />
    </div>
  )
}

function CalibrationResultDetails({ errorPx, dotErrors }: { errorPx: number | null; dotErrors: (number | null)[] }) {
  const meterValue = calibrationErrorMeterValue(errorPx, GAZE_MAX_ERROR_PX)
  return (
    <div className="calibration-result">
      <svg className="calibration-result-diagram" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <rect x="2" y="2" width="96" height="96" rx="4" fill="var(--bg-subtle)" stroke="var(--hairline)" strokeWidth="2" />
        {CHECK_SPOTS.map((spot, index) => (
          <circle key={index} cx={spot.x * 100} cy={spot.y * 100} r="4" fill="var(--accent-fill)" />
        ))}
      </svg>
      <div className="calibration-result-data">
        <p>
          {errorPx === null
            ? 'No overall measurement was available.'
            : `Median error before correction was ${Math.round(errorPx)} px. The threshold is ${GAZE_MAX_ERROR_PX} px.`}
        </p>
        <div
          className="calibration-error-meter"
          role="meter"
          aria-label="Median gaze error relative to the calibration threshold"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={meterValue ?? 0}
          aria-valuetext={
            errorPx === null
              ? 'No measurement available'
              : `${Math.round(errorPx)} pixels; the threshold is ${GAZE_MAX_ERROR_PX} pixels`
          }
        >
          <span style={{ width: `${meterValue ?? 0}%` }} />
        </div>
        <ol className="calibration-dot-results" aria-label="Error at each check point">
          {CHECK_SPOTS.map((_, index) => (
            <li key={index}>
              <span>Dot {index + 1}</span>
              <span>{calibrationDotErrorLabel(dotErrors[index] ?? null)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

function resultText(gaze: GazeStatus, errorPx: number | null): ReactNode {
  if (gaze === 'on' && errorPx !== null) {
    return (
      <p>
        PagePal can now estimate which paragraph you’re reading and offer help when you revisit it.
      </p>
    )
  }
  return (
    <>
      <p>
        {errorPx === null
          ? 'There weren’t enough clear readings to check eye tracking.'
          : 'The readings were too far from the dots for reliable eye tracking.'}{' '}
        You can continue with head tracking or try again.
      </p>
      <p>Face a light source and keep your head still as you follow the dots.</p>
    </>
  )
}

/** Short, as a screen reader reads it again each time it changes. */
function liveLine(camera: SessionCamera, { pose, baselineSet }: CameraCheckState): ReactNode {
  if (camera === 'stopping') return 'Turning the camera off…'
  if (camera !== 'on') return 'Starting the camera… If Chrome asks, choose Allow.'
  if (pose === null) return 'Looking for your face…'
  if (!baselineSet) {
    return pose === 'noFace'
      ? "Center your face in the preview. Try more light if needed."
      : `Face detected. Hold still for ${BASELINE_WAIT} to set your reading posture.`
  }
  const now = pose === 'facing' ? 'Facing the screen' : pose === 'turnedAway' ? 'Turned away' : 'Face not in view'
  return (
    <>
      <strong>{now}</strong>
    </>
  )
}
