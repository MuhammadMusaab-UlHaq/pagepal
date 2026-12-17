import type { CameraChoice, GazeStatus, SessionCamera, SessionStatus } from '../attention/session.ts'
import { cameraLine } from './CameraRow.tsx'

export interface StudyingStatus {
  hasText: boolean
  status: SessionStatus
  activeMinutes: number
  camera: SessionCamera
  choice: CameraChoice
  cameraSkipped: boolean
  faceMissing: boolean
  gaze: GazeStatus
}

export function studyingStatusLabel({
  hasText,
  status,
  activeMinutes,
  camera,
  choice,
  cameraSkipped,
  faceMissing,
  gaze,
}: StudyingStatus, format: 'full' | 'toolbar' = 'full'): string {
  const sessionLabel: Record<SessionStatus, string> = {
    none: 'Ready',
    running: 'Studying',
    paused: 'Paused',
    ended: 'Session ended',
  }
  const parts = [sessionLabel[status]]
  if (status === 'running') parts.push(`${activeMinutes} min`)
  let cameraLabel = cameraLine(hasText, status, camera, choice, cameraSkipped, faceMissing, gaze)
  if (format === 'toolbar' && camera === 'off' && !(status === 'running' && cameraSkipped)) {
    cameraLabel = 'Camera off'
    if (hasText && choice === 'on' && status !== 'running' && !(status === 'paused' && cameraSkipped)) {
      cameraLabel += status === 'paused' ? ' · On at resume' : ' · On at start'
    }
  }
  if (status === 'running' && camera === 'blocked') cameraLabel += ' · Chrome blocked it'
  if (status === 'running' && camera === 'failed') cameraLabel += ' · It did not start'
  parts.push(cameraLabel)
  return parts.join(' · ')
}
