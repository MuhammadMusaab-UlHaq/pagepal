import { describe, expect, it } from 'vitest'
import type { CameraChoice, GazeStatus, SessionCamera, SessionStatus } from '../attention/session.ts'
import { studyingStatusLabel } from './studyingStatus.ts'

const sessionStatuses: SessionStatus[] = ['none', 'running', 'paused', 'ended']
const cameraStatuses: SessionCamera[] = ['starting', 'on', 'stopping', 'off', 'blocked', 'failed']
const gazeStatuses: GazeStatus[] = ['on', 'off', 'tooRough']
const cameraChoices: CameraChoice[] = ['on', 'off', 'notAsked']

describe('studyingStatusLabel', () => {
  it('labels every session, camera, gaze, face and skipped-camera state', () => {
    for (const status of sessionStatuses) {
      for (const camera of cameraStatuses) {
        for (const gaze of gazeStatuses) {
          for (const choice of cameraChoices) {
            for (const faceMissing of [false, true]) {
              for (const cameraSkipped of [false, true]) {
                const label = studyingStatusLabel({
                  hasText: true,
                  status,
                  activeMinutes: 24,
                  camera,
                  choice,
                  cameraSkipped,
                  faceMissing,
                  gaze,
                })
                expect(label).toContain(
                  status === 'none'
                    ? 'Ready'
                    : status === 'running'
                      ? 'Studying'
                      : status === 'paused'
                        ? 'Paused'
                        : 'Session ended',
                )
                if (status === 'running') expect(label).toContain('24 min')
                if (camera === 'blocked' && status === 'running') expect(label).toContain('Chrome blocked')
                if (camera === 'failed' && status === 'running') expect(label).toContain('did not start')
                if (camera === 'on' && status === 'running' && choice !== 'notAsked' && faceMissing) {
                  expect(label).toContain('Face not in view')
                }
                if (camera === 'on' && status === 'running' && choice !== 'notAsked' && gaze === 'tooRough' && !faceMissing) {
                  expect(label).toContain('eyes too rough')
                }
                if (camera === 'on' && status === 'running' && choice !== 'notAsked' && gaze === 'on' && !faceMissing) {
                  expect(label).toContain('head and eyes')
                }
                if (camera === 'on' && status === 'running' && choice !== 'notAsked' && gaze === 'off' && !faceMissing) {
                  expect(label).toContain('head only')
                }
                if (camera === 'starting' && status === 'running' && choice !== 'notAsked') {
                  expect(label).toContain('Camera starting')
                }
                if (camera === 'stopping' && status === 'running') expect(label).toContain('Turning the camera off')
                if (camera === 'off' && status === 'running') expect(label).toContain('Camera off')
                if (cameraSkipped && choice === 'on' && camera === 'off' && status === 'running') {
                  expect(label).toContain('Camera off for this session')
                }
              }
            }
          }
        }
      }
    }
  })

  it('keeps the camera restart warning in the compact paused label', () => {
    const paused = {
      hasText: true, status: 'paused', activeMinutes: 2, camera: 'off', choice: 'on',
      cameraSkipped: false, faceMissing: false, gaze: 'off',
    } as const
    expect(studyingStatusLabel(paused, 'toolbar')).toBe('Paused · Camera off · On at resume')
    expect(studyingStatusLabel({ ...paused, cameraSkipped: true }, 'toolbar')).toBe('Paused · Camera off')
  })

  it('uses the camera row wording and omits minutes outside a running session', () => {
    expect(
      studyingStatusLabel({
        hasText: true,
        status: 'paused',
        activeMinutes: 24,
        camera: 'off',
        choice: 'on',
        cameraSkipped: false,
        faceMissing: false,
        gaze: 'off',
      }),
    ).toBe('Paused · Camera off while paused · it will turn on when you resume')
  })
})
