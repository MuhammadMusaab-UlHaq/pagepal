import { useEffect, useState } from 'react'
import type { GazeDiagnostics } from '../attention/gazeDiag.ts'
import * as session from '../attention/session.ts'
import { REREAD_COUNT } from '../attention/thresholds.ts'

type DebugSnapshot = ReturnType<typeof session.getDebugSnapshot>

/**
 * Dev-only visual gaze overlay (toggle with Ctrl+Shift+G or `?debug=gaze`).
 * Shows raw/smoothed gaze dots, visible paragraph boxes, and live reread status. Stripped in production builds.
 */
export function GazeDebugOverlay() {
  const [open, setOpen] = useState(
    () => import.meta.env.DEV && new URLSearchParams(window.location.search).get('debug') === 'gaze',
  )
  const [state, setState] = useState<{ diag: GazeDiagnostics | null; snap: DebugSnapshot } | null>(null)

  useEffect(() => {
    if (!import.meta.env.DEV) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'g') {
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
      setState({
        diag: window.__pagepalGazeDiag ?? null,
        snap: session.getDebugSnapshot(),
      })
    }
    sample()
    const timer = setInterval(sample, 80)
    return () => clearInterval(timer)
  }, [open])

  if (!import.meta.env.DEV || !open) return null

  const diag = state?.diag ?? null
  const snap = state?.snap ?? session.getDebugSnapshot()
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
          <strong>Gaze Debug</strong>
          <button type="button" className="quiet" onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
        <div className="gaze-debug-row">
          FPS: <b>{diag?.fps ?? 0}</b> · Gate: <b>{diag?.skipReason ?? 'n/a'}</b> · State:{' '}
          <b>{layer?.state ?? 'none'}</b> · Gaze: <b>{snap.gaze}</b>
        </div>
        <div className="gaze-debug-row">
          Calibration:{' '}
          <b>{diag?.errorPx !== null && diag?.errorPx !== undefined ? `${Math.round(diag.errorPx)}px` : 'uncalibrated'}</b>
          {diag?.sampleCount ? ` (${diag.sampleCount} samples)` : ''}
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
