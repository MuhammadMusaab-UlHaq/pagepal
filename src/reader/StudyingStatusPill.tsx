import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import { DownIcon } from '../components/icons.tsx'
import { studyingStatusLabel, type StudyingStatus } from './studyingStatus.ts'

interface StudyingStatusPillProps extends StudyingStatus {
  triggerRef: RefObject<HTMLButtonElement | null>
  onCheckCamera: () => void
  onCalibrate: () => void
  onCameraOn: (on: boolean) => void
}

export function StudyingStatusPill(props: StudyingStatusPillProps) {
  const {
    hasText,
    status,
    camera,
    choice,
    cameraSkipped,
    triggerRef,
    onCheckCamera,
    onCalibrate,
    onCameraOn,
  } = props
  const [open, setOpen] = useState(false)
  const popoverRef = useRef<HTMLDivElement>(null)
  const label = studyingStatusLabel(props)
  const runningCameraOn = status === 'running' && camera === 'on'
  const cameraIsOn =
    status === 'running'
      ? camera === 'on' || camera === 'starting'
      : status === 'paused'
        ? choice === 'on' && !cameraSkipped
        : choice === 'on'

  const shortLabel = runningCameraOn ? `${props.activeMinutes} min · Camera on` : studyingStatusLabel(props, 'toolbar')

  const onWindowKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!open || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    setOpen(false)
    triggerRef.current?.focus()
  })

  useEffect(() => {
    if (!open) return
    popoverRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const outside = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    window.addEventListener('keydown', onWindowKeyDown, { capture: true })
    document.addEventListener('mousedown', outside)
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown, { capture: true })
      document.removeEventListener('mousedown', outside)
    }
  }, [open, triggerRef])

  function openCameraCheck() {
    setOpen(false)
    onCheckCamera()
  }

  function calibrate() {
    setOpen(false)
    onCalibrate()
  }

  function toggleCamera() {
    const turnOn = !cameraIsOn
    setOpen(false)
    if (!(turnOn && status === 'running')) triggerRef.current?.focus()
    onCameraOn(turnOn)
  }

  return (
    <div className="studying-pill-anchor">
      <button
        ref={triggerRef}
        type="button"
        className="studying-status-pill"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={label}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        <span aria-hidden="true">●</span>
        <span className="studying-status-label">
          {runningCameraOn ? <><span className="session-elapsed">{props.activeMinutes} min · </span>Camera on</> : shortLabel}
        </span>
        <DownIcon />
      </button>
      <div hidden={!open} inert={!open} ref={popoverRef} className="studying-pill-popover" role="dialog" aria-label="Camera controls">
          {shortLabel !== label && <p>{label}</p>}
          {hasText && runningCameraOn && (
            <>
              <button type="button" onClick={openCameraCheck}>
                Check camera
              </button>
              <button type="button" onClick={calibrate}>
                Calibrate
              </button>
            </>
          )}
          {hasText && choice !== 'notAsked' && (
            <button type="button" onClick={toggleCamera}>
              {cameraIsOn ? 'Turn camera off' : 'Turn camera on'}
            </button>
          )}
          <p>The video stays in this browser and is never recorded or sent.</p>
        </div>
    </div>
  )
}
