import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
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
} from '../attention/thresholds.ts'
import { ANNOUNCE_DELAY_MS } from './BuddyPanel.tsx'

export type CameraDialogStep = 'ask' | 'check'

/** Within the camera check: preview, 17 calibration dots, lead-in, fitting/accuracy check, then result. */
type CheckStage = 'preview' | 'dots' | 'ready' | 'accuracy' | 'result'

// Match RealEye's demo: wait 200 ms after the click/press so the gaze is settled squarely on the dot.
const DOT_CAPTURE_DELAY_MS = 200

const DRIFT_WAIT = formatDuration(SIGNAL_PERSIST_S * 1000)
const RECAP_WAIT = formatDuration(RECAP_AFTER_AWAY_S * 1000)
const AWAY_WAIT = formatDuration(AWAY_AFTER_S * 1000)
const BASELINE_WAIT = formatDuration(POSE_BASELINE_S * 1000)
const REREAD_WITHIN = formatDuration(REREAD_WINDOW_S * 1000)

const ALLOW_LATER =
  'To allow it, use the camera icon or the site settings icon in the address bar, then press Turn camera on under Studying with you.'
const CLOSE_OTHER_APPS =
  'Close any other app using it, then press Turn camera on under Studying with you. PagePal will try it again next session.'

interface CameraDialogProps {
  initialStep: CameraDialogStep
  fromStart: boolean // opened by Start session, which has just started the session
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
  const [recording, setRecording] = useState(false)
  const [lostFace, setLostFace] = useState(false)
  const [errorPx, setErrorPx] = useState<number | null>(null)
  const [stopped, setStopped] = useState(false) // calibrating was stopped, so the preview says gaze is off
  const dotRef = useRef<HTMLButtonElement>(null)
  const startCheckRef = useRef<HTMLButtonElement>(null)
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
    setDotIndex(0)
    setLostFace(false)
    setRecording(false)
    setStopped(false)
    setStage('dots')
  }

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
    if (!recorded) setLostFace(true)
    else if (dotIndex + 1 < CALIBRATION_SPOTS.length) setDotIndex(dotIndex + 1)
    else setStage('ready')
  }

  async function startCheck() {
    const run = calibration.current
    setDotIndex(-1) // -1 while the eye model fits before the first check dot appears
    setStage('accuracy')
    const error = await checkGazeAccuracy((index) => {
      if (run === calibration.current) setDotIndex(index)
    })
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
      Stop calibrating (Esc)
    </button>
  )

  return (
    <dialog
      ref={dialogRef}
      className={calibrating ? 'calibrating' : undefined}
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
                <p id="camera-dialog-description" role="status">
                  {lostFace
                    ? "PagePal couldn't see your face for a moment. Keep your face in view and click the dot again. If it keeps happening, stop and check the camera picture."
                    : `Look directly at the highlighted dot and click it (or press Space). Dot ${dotIndex + 1} of ${CALIBRATION_SPOTS.length}.`}
                </p>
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
                Now a quick check
              </h2>
              <p id="camera-dialog-description">
                {CHECK_SPOTS.length} dots come up one at a time and move on by themselves after a few seconds. Just
                look at each one until it moves; there's nothing to press. When you're ready, press Space or Start the
                check.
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
                <p id="camera-dialog-description" role="status">
                  {dotIndex < 0
                    ? 'Setting up your eye model…'
                    : 'Keep looking at the dot until it moves. No need to press it.'}
                </p>
                {stopButton}
              </div>
              {dotIndex >= 0 && <div className="calibration-dot check" style={spotStyle(CHECK_SPOTS[dotIndex]!)} />}
            </>
          ) : stage === 'result' ? (
            <>
              <h2 ref={headingRef} id="camera-dialog-title" tabIndex={-1}>
                {gaze === 'on' ? 'Eyes calibrated' : 'Eye tracking too rough this time'}
              </h2>
              <div id="camera-dialog-description">{resultText(gaze, errorPx)}</div>
              <div className="actions">
                <button type="button" className="primary" onClick={close}>
                  {gaze === 'on' ? 'Done' : 'Done, head only'}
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
              <p className="camera-live" role="status">
                {statusShown && liveLine(camera, checkState)}
              </p>
              <div id="camera-dialog-description" className="camera-rules">
                {stopped && <p>Calibration stopped. PagePal follows your head only for now.</p>}
                {camera === 'on' && checkState.baselineSet && (
                  <p>Reading posture set. Turn away to see the line above change, then calibrate your eyes.</p>
                )}
                <p>
                  {fromStart && 'Your session has started. '}A quick check each time the camera starts, so a laptop
                  that moved doesn't look like you've drifted off. PagePal checks which way your head points and, if
                  you calibrate your eyes, roughly which paragraph you're looking at. Not your expression. The picture
                  stays in this browser and is never recorded or sent.
                </p>
                <p>While you read:</p>
                <ul>
                  <li>Glances under {DRIFT_WAIT} are ignored.</li>
                  <li>Turned away or out of view for {RECAP_WAIT} or more: your buddy may offer a recap when you're back.</li>
                  <li>Out of view for {AWAY_WAIT}: that time stops counting as time together.</li>
                  <li>
                    With your eyes calibrated: if they go back to the same part {REREAD_COUNT} times within{' '}
                    {REREAD_WITHIN}, your buddy may offer a simpler explanation.
                  </li>
                </ul>
              </div>
              {/* Stays in view at the bottom while the rules scroll, on a short laptop screen. The buttons don't
                  move as the check goes on: Calibrate shows from the start, and Set posture again comes last. */}
              <div className="check-actions">
                {!canCalibrate && (
                  <p id="calibrate-hint">You can calibrate your eyes once your reading posture is set.</p>
                )}
                <div className="actions">
                  {gaze === 'on' ? (
                    <>
                      <button type="button" className="primary" onClick={close}>
                        Done
                      </button>
                      <button
                        type="button"
                        aria-disabled={!canCalibrate}
                        aria-describedby={canCalibrate ? undefined : 'calibrate-hint'}
                        onClick={startDots}
                      >
                        Calibrate again
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="primary"
                        aria-disabled={!canCalibrate}
                        aria-describedby={canCalibrate ? undefined : 'calibrate-hint'}
                        onClick={startDots}
                      >
                        Calibrate your eyes (about 15 s)
                      </button>
                      <button type="button" onClick={close}>
                        Done, head only
                      </button>
                    </>
                  )}
                  <button type="button" onClick={skipForSession}>
                    Turn camera off for this session
                  </button>
                  {camera === 'on' && (
                    <button type="button" onClick={restartPoseBaseline}>
                      Set posture again
                    </button>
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
          <div id="camera-dialog-description">
            <p>
              With the camera on, your buddy notices when you turn away from the screen or leave your desk, and
              offers a recap when you're back. Without it, your buddy still notices tab switches, idle time and
              rereading.
            </p>
            <p>
              The video stays in this browser. It's never recorded, saved or sent anywhere. Only the times you
              turned away go in your session log, on this laptop. PagePal remembers your answer on this laptop, and
              you can change it at any time under Studying with you, on the right.
            </p>
          </div>
          {/* The first two are equal: it's the student's choice, and both start the session */}
          <div className="actions">
            <button type="button" onClick={() => void choose(true)}>
              Start with the camera
            </button>
            <button type="button" onClick={() => void choose(false)}>
              Start without the camera
            </button>
            <button type="button" className="quiet" onClick={close}>
              Cancel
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
      ? `Your session has started without the camera, because Chrome blocked it. ${ALLOW_LATER}`
      : `Your session has started without the camera, because it didn't start. ${CLOSE_OTHER_APPS}`
  }
  return camera === 'blocked'
    ? `Your session carries on without it. ${ALLOW_LATER}`
    : `Your session carries on without it. ${CLOSE_OTHER_APPS}`
}

function spotStyle(spot: Point) {
  return { left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }
}

function resultText(gaze: GazeStatus, errorPx: number | null): ReactNode {
  if (gaze === 'on' && errorPx !== null) {
    return (
      <p>
        PagePal's guess of where you look is about {Math.round(errorPx)} pixels off, so it can usually tell which
        paragraph you're on, but not which line. Your buddy will notice when your eyes keep going back to the same
        part.
      </p>
    )
  }
  return (
    <>
      <p>
        {errorPx === null
          ? "PagePal couldn't follow your eyes this time: it kept losing your face."
          : `PagePal's guess of where you look is about ${Math.round(errorPx)} pixels off, often a paragraph or more away. That's common with laptop cameras.`}{' '}
        For this session it follows your head only, and going back by scrolling still counts.
      </p>
      <p>Light in front of you, the screen at eye height and keeping your head still while you calibrate all help.</p>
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
      ? "Your face isn't in the picture yet. Tilt the screen back or move the laptop until it is. In a dark room, a light in front of you helps."
      : `Face found. Look at this window and hold still for ${BASELINE_WAIT} while PagePal learns how you sit to read…`
  }
  const now = pose === 'facing' ? 'Facing the screen' : pose === 'turnedAway' ? 'Turned away' : 'Face not in view'
  return (
    <>
      Right now: <strong>{now}</strong>
    </>
  )
}
