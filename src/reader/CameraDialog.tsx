import { useEffect, useRef, useState, type ReactNode } from 'react'
import { restartPoseBaseline, showCameraCheck, type CameraCheckState } from '../attention/camera.ts'
import { formatDuration } from '../attention/contextLayer.ts'
import type { SessionCamera } from '../attention/session.ts'
import { AWAY_AFTER_S, POSE_BASELINE_S, RECAP_AFTER_AWAY_S, SIGNAL_PERSIST_S } from '../attention/thresholds.ts'
import { ANNOUNCE_DELAY_MS } from './BuddyPanel.tsx'

export type CameraDialogStep = 'ask' | 'check'

const DRIFT_WAIT = formatDuration(SIGNAL_PERSIST_S * 1000)
const RECAP_WAIT = formatDuration(RECAP_AFTER_AWAY_S * 1000)
const AWAY_WAIT = formatDuration(AWAY_AFTER_S * 1000)
const BASELINE_WAIT = formatDuration(POSE_BASELINE_S * 1000)

const ALLOW_LATER =
  'To allow it, use the camera icon or the site settings icon in the address bar, then press Turn camera on under Studying with you.'
const CLOSE_OTHER_APPS =
  'Close any other app using it, then press Turn camera on under Studying with you. PagePal will try it again next session.'

interface CameraDialogProps {
  initialStep: CameraDialogStep
  fromStart: boolean // opened by Start session, which has just started the session
  camera: SessionCamera
  onChoose: (useCamera: boolean) => Promise<boolean> // saves the choice and starts the session; false if it didn't start
  onSkipSession: () => void // stops the camera for this session only; the saved choice stays 'on'
  onCameraOff: () => void   // saves 'off' and stops the camera; the session carries on
  onClose: () => void
}

/**
 * On the first Start session, asks whether to use the camera. Each time the camera starts after that (and on
 * Check camera), shows the mirrored preview so the student can set the laptop up, learns their reading posture,
 * and then says what the camera sees right now and what that means while they read.
 */
export function CameraDialog({
  initialStep,
  fromStart,
  camera,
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
  const noCamera = checking && (camera === 'blocked' || camera === 'failed')

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal() // StrictMode runs this twice in development
  }, [])

  // After showModal(), which focuses the first button: the heading says what this step is about, and the button
  // pressed may have gone.
  useEffect(() => {
    headingRef.current?.focus()
  }, [checking, noCamera])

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

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="camera-dialog-title"
      aria-describedby="camera-dialog-description"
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
          <h2 ref={headingRef} id="camera-dialog-title" tabIndex={-1}>
            Camera check
          </h2>
          <video
            ref={videoRef}
            className="camera-preview"
            aria-label="Your camera, mirrored"
            autoPlay
            muted
            playsInline
          />
          <p className="camera-live" role="status">
            {statusShown && liveLine(camera, checkState)}
          </p>
          <div id="camera-dialog-description" className="camera-rules">
            {camera === 'on' && checkState.baselineSet && (
              <p>Reading posture set. Turn away to see the line above change, then press Done.</p>
            )}
            <p>
              {fromStart && 'Your session has started. '}A quick check each time the camera starts, so a laptop that
              moved doesn't look like you've drifted off. PagePal checks which way your head points, not your eyes or
              expression. The picture stays in this browser and is never recorded or sent.
            </p>
            <p>While you read:</p>
            <ul>
              <li>Glances under {DRIFT_WAIT} are ignored.</li>
              <li>Turned away or out of view for {RECAP_WAIT} or more: your buddy may offer a recap when you're back.</li>
              <li>Out of view for {AWAY_WAIT}: that time stops counting as time together.</li>
            </ul>
          </div>
          {/* Done and Turn camera off never move: Set posture again comes last, once the camera is on */}
          <div className="actions">
            <button type="button" className="primary" onClick={close}>
              Done
            </button>
            <button type="button" onClick={skipForSession}>
              Turn camera off for this session
            </button>
            {camera === 'on' && (
              <button type="button" onClick={restartPoseBaseline}>
                Set posture again
              </button>
            )}
          </div>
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
