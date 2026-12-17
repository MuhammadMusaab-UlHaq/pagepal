import type { RefObject } from 'react'
import type { CameraChoice, GazeStatus, SessionCamera, SessionStatus } from '../attention/session.ts'
import { CameraIcon, CameraOffIcon } from '../components/icons.tsx'

interface CameraRowProps {
  hasText: boolean
  status: SessionStatus // of this PDF's session
  camera: SessionCamera
  choice: CameraChoice
  cameraSkipped: boolean
  faceMissing: boolean
  gaze: GazeStatus
  toggleButtonRef: RefObject<HTMLButtonElement | null>
  onCameraOn: (on: boolean) => void
  onCheckCamera: () => void
}

/**
 * The camera's status in the buddy's card, always in words, plus Check camera while on and its on/off button once
 * the student has chosen. While a session runs, the button turns the camera on or off; otherwise it changes what
 * happens on the next start or resume. Why the camera is off, if it was blocked or failed, is a notice under Messages.
 */
export function CameraRow({
  hasText,
  status,
  camera,
  choice,
  cameraSkipped,
  faceMissing,
  gaze,
  toggleButtonRef,
  onCameraOn,
  onCheckCamera,
}: CameraRowProps) {
  const running = status === 'running'
  const willTurnOn = status === 'paused' ? choice === 'on' && !cameraSkipped : choice === 'on'
  const on = running ? camera === 'on' || camera === 'starting' : willTurnOn
  const lightOn = camera === 'on' || camera === 'starting' || camera === 'stopping'
  return (
    <div className="camera-row">
      <p className="camera-status" role="status">
        {lightOn ? <CameraIcon /> : <CameraOffIcon />}
        {cameraLine(hasText, status, camera, choice, cameraSkipped, faceMissing, gaze)}
      </p>
      {hasText && choice !== 'notAsked' && (
        <div className="camera-actions">
          {running && camera === 'on' && (
            <button type="button" onClick={onCheckCamera}>
              Check camera
            </button>
          )}
          <button ref={toggleButtonRef} type="button" onClick={() => onCameraOn(!on)}>
            {on ? 'Turn camera off' : 'Turn camera on'}
          </button>
        </div>
      )}
    </div>
  )
}

// oxlint-disable-next-line react/only-export-components
export function cameraLine(
  hasText: boolean,
  status: SessionStatus,
  camera: SessionCamera,
  choice: CameraChoice,
  cameraSkipped: boolean,
  faceMissing: boolean,
  gaze: GazeStatus,
): string {
  if (camera === 'stopping') return 'Turning the camera off…'
  if (!hasText || choice === 'notAsked') return 'Camera off'
  if (status === 'running') {
    if (camera === 'starting') return 'Camera starting…'
    if (camera === 'on') {
      if (faceMissing) return 'Camera on · Face not in view'
      if (gaze === 'on') return 'Camera on · head and eyes'
      return gaze === 'tooRough' ? 'Camera on · head only, eyes too rough' : 'Camera on · head only'
    }
    if (cameraSkipped) return 'Camera off for this session'
    return choice === 'off' ? 'Camera off · stays off next time' : 'Camera off'
  }
  if (status === 'paused') {
    const next = choice === 'on' && !cameraSkipped ? 'turn on' : 'stay off'
    return `Camera off while paused · it will ${next} when you resume`
  }
  const next = choice === 'on' ? 'turn on' : 'stay off'
  return `Camera off · it will ${next} when you start`
}
