import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { handDebug } from '../attention/handDiag.ts'
import type { GazeDiagnostics } from '../attention/gazeDiag.ts'
import * as session from '../attention/session.ts'
import { REREAD_COUNT } from '../attention/thresholds.ts'

type DebugSnapshot = ReturnType<typeof session.getDebugSnapshot>

interface IntegratedDiagEvent {
  atIso: string
  sessionStatus: string
  gazeStatus: string
  skipReason: string
  attentionState: string
  paragraphId: string | null
  visibleParagraphCount: number
  gazeFps: number
  handHz: number | null
  handDelayMs: number | null
  rereadCount: number
  lastGesture: string
  lastReaderAction: string
  viewportResized: boolean
}

const MAX_DIAG_LOG_ENTRIES = 300

/**
 * Dev-only visual gaze overlay (toggle with Ctrl+Shift+G or `?debug=gaze`).
 * Shows raw/smoothed gaze dots, visible paragraph boxes, and live reread status. Stripped in production builds.
 */
export function GazeDebugOverlay() {
  const [open, setOpen] = useState(
    () => import.meta.env.DEV && new URLSearchParams(window.location.search).get('debug') === 'gaze',
  )
  const [state, setState] = useState<{ diag: GazeDiagnostics | null; snap: DebugSnapshot; logCount: number } | null>(null)
  const logRef = useRef<IntegratedDiagEvent[]>([])
  const lastKeyRef = useRef('')

  useEffect(() => {
    if (!import.meta.env.DEV) return
    function onKeyDown(event: KeyboardEvent) {
      if (!event.repeat && event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'g') {
        event.preventDefault()
        setOpen((prev) => !prev)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (!import.meta.env.DEV || !open) return
    const sample = () => {
      const diag = window.__pagepalGazeDiag ?? null
      const snap = session.getDebugSnapshot()
      const hd = handDebug
      const attentionState = snap.layer?.state ?? 'none'
      const paragraphId = diag?.currentParagraphId ?? null
      const rereadCount = snap.layer?.gazeReread.rereadCount ?? 0
      const skipReason = diag?.skipReason ?? 'n/a'
      const lastGesture = hd?.lastAction ?? ''
      const lastReaderAction = hd?.lastReaderAction ?? ''
      const viewportResized = diag?.viewportResized ?? false
      const key = `${snap.status}|${snap.gaze}|${skipReason}|${attentionState}|${paragraphId}|${rereadCount}|${lastGesture}|${lastReaderAction}|${viewportResized}`
      if (key !== lastKeyRef.current) {
        lastKeyRef.current = key
        logRef.current.push({
          atIso: new Date().toISOString(),
          sessionStatus: snap.status,
          gazeStatus: snap.gaze,
          skipReason,
          attentionState,
          paragraphId,
          visibleParagraphCount: diag?.layout?.paragraphs.length ?? 0,
          gazeFps: diag?.fps ?? 0,
          handHz: hd?.actualHz ?? null,
          handDelayMs: hd?.latencyMs ?? null,
          rereadCount,
          lastGesture,
          lastReaderAction,
          viewportResized,
        })
        if (logRef.current.length > MAX_DIAG_LOG_ENTRIES) {
          logRef.current = logRef.current.slice(-MAX_DIAG_LOG_ENTRIES)
        }
      }
      setState({
        diag,
        snap,
        logCount: logRef.current.length,
      })
    }
    sample()
    const timer = setInterval(sample, 80)
    return () => clearInterval(timer)
  }, [open])

  function exportLog() {
    const payload = {
      format: 'pagepal-integrated-diag',
      exportedAtIso: new Date().toISOString(),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      events: logRef.current,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'pagepal-integrated-diag.json'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (!import.meta.env.DEV || !open) return null

  const diag = state?.diag ?? null
  const snap = state?.snap ?? session.getDebugSnapshot()
  const slot = document.querySelector('.hand-practice[open] #hand-debug-slot')
  if (slot) return createPortal(<HandReadout snap={snap} practice />, slot)
  const layer = snap.layer
  const gazeReread = layer?.gazeReread ?? null
  const paragraphs = diag?.layout?.paragraphs ?? []

  return (
    <div className="gaze-debug-root" aria-live="off">
      <div className="gaze-debug-boxes">
        {paragraphs.map((p, idx) => {
          const isCurrent = diag?.currentParagraphId === p.id
          const isFurthest = gazeReread?.furthest === p.index
          const isSettling = gazeReread?.settlingIndex === p.index
          const tags: string[] = [`#${p.index}`]
          if (isCurrent) tags.push('NOW')
          if (isFurthest) tags.push('FURTHEST')
          if (isSettling && gazeReread) {
            tags.push(
              `SETTLING ${(gazeReread.settlingElapsedMs / 1000).toFixed(1)}s/${(gazeReread.settlingTargetMs / 1000).toFixed(0)}s`,
            )
          }
          const cls = [
            'gaze-debug-box',
            isCurrent && 'is-current',
            isFurthest && 'is-furthest',
            isSettling && 'is-settling',
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <div
              key={`${p.id}-${idx}`}
              className={cls}
              style={{
                left: `${p.left}px`,
                top: `${p.top}px`,
                width: `${Math.max(0, p.right - p.left)}px`,
                height: `${Math.max(0, p.bottom - p.top)}px`,
              }}
            >
              <span className="gaze-debug-tag">{tags.join(' · ')}</span>
            </div>
          )
        })}

        {diag?.rawPrediction && (
          <div
            className="gaze-debug-dot raw"
            style={{ left: `${diag.rawPrediction.x}px`, top: `${diag.rawPrediction.y}px` }}
          />
        )}
        {diag?.prediction && (
          <div
            className="gaze-debug-dot smooth"
            style={{ left: `${diag.prediction.x}px`, top: `${diag.prediction.y}px` }}
          >
            <span>
              {Math.round(diag.prediction.x)},{Math.round(diag.prediction.y)}
            </span>
          </div>
        )}
      </div>

      <aside className="gaze-debug-panel" aria-label="Gaze diagnostics">
        <div className="gaze-debug-head">
          <strong>Gaze and hand diagnostics</strong>
          <div>
            <button type="button" className="quiet" onClick={exportLog}>
              Export log ({state?.logCount ?? 0})
            </button>{' '}
            <button type="button" className="quiet" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </div>
        <div className="gaze-debug-row">
          FPS: <b>{diag?.fps ?? 0}</b> · Gate: <b>{diag?.skipReason ?? 'n/a'}</b> · State:{' '}
          <b>{layer?.state ?? 'none'}</b> · Gaze: <b>{snap.gaze}</b>
        </div>
        <div className="gaze-debug-row">
          Paragraph: <b>{diag?.currentParagraphId ?? 'none'}</b> · Visible boxes: <b>{paragraphs.length}</b>
        </div>
        <div className="gaze-debug-row">
          Calibration:{' '}
          <b>{diag?.errorPx !== null && diag?.errorPx !== undefined ? `${Math.round(diag.errorPx)}px` : 'uncalibrated'}</b>
          {diag?.sampleCount ? ` (${diag.sampleCount} samples)` : ''}
          {diag?.viewportResized ? ' · window resized (recalibrate)' : ''}
        </div>
        {gazeReread && (
          <div className="gaze-debug-row">
            Furthest: <b>{gazeReread.furthest === null ? 'none' : `#${gazeReread.furthest}`}</b> · Settling:{' '}
            <b>
              {gazeReread.settlingIndex === null
                ? 'none'
                : `#${gazeReread.settlingIndex} (${(gazeReread.settlingElapsedMs / 1000).toFixed(1)}s)`}
            </b>{' '}
            · Rereads: <b>{gazeReread.rereadCount} / {REREAD_COUNT}</b>
          </div>
        )}
        <HandReadout snap={snap} />
        {snap.gaze === 'tooRough' && snap.status === 'running' && (
          <div className="gaze-debug-actions">
            <button type="button" onClick={() => session.forceGazeOnForDebug()}>
              Force Gaze ON
            </button>
          </div>
        )}
      </aside>
    </div>
  )
}

function HandReadout({ snap, practice = false }: { snap: DebugSnapshot; practice?: boolean }) {
  const data = handDebug
  function hint() {
    if (snap.status !== 'running') return 'Start or resume a session with the camera on.'
    if (snap.camera !== 'on') return 'Turn the camera on and finish the camera check.'
    if (!data) return 'Choose Gestures in the top bar to practice. Eye calibration is optional.'
    switch (data.status) {
      case 'loading': return 'Loading the local hand model…'
      case 'failed': return 'Tracking failed. Close hand controls and try again.'
      case 'lag': return 'Waiting for a fresh camera frame.'
      case 'pair': return 'Show one hand at a time.'
      case 'blocked': return 'Return to the reader and close menus or text fields.'
      case 'waiting':
        if (data.pose === 'Open palm') return 'Steady your palm briefly, then swipe.'
        if (data.pose.startsWith('Thumbs')) return 'Hold your thumb steady.'
        if (data.count === 1) return 'Move closer and face your palm toward the camera.'
        return data.latencyMs === null ? 'Waiting for camera frames…' : 'No hand detected. Raise one hand into view.'
      case 'ready': return 'Swipe left or right with an open palm.'
      case 'rest': return 'Turn detected. Relax briefly before the next swipe.'
    }
  }

  return (
    <section className="hand-debug" aria-label="Hand diagnostics" aria-live="off">
      <div><b>Hands · {data ? (practice ? 'Practice' : 'Reader') : 'Off'}</b> {data && ' · ' + data.status}</div>
      <div>{hint()}</div>
      {data && <>
        {!practice && <canvas data-hand-preview="" aria-label="Mirrored camera with hand landmarks" />}
        <div>
          Detected <b>{data.count}</b> · Pose <b>{data.pose || '–'}</b> · Rate{' '}
          <b>{data.actualHz === null ? '–' : `${data.actualHz}/${data.targetHz} Hz`}</b> · Delay{' '}
          <b>{data.latencyMs === null ? '–' : data.latencyMs + ' ms'}</b>
        </div>
        <div>
          Last gesture <b>{data.lastAction || '–'}</b> · Last action <b>{data.lastReaderAction || '–'}</b> · Moved{' '}
          <b>{Math.abs(Math.round(data.movedPx))} px</b>
        </div>
      </>}
    </section>
  )
}
