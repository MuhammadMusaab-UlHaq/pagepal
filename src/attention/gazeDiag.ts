// Dev-only read-only diagnostic hook on window for GazeDebugOverlay.
// Holds only numeric gaze coordinates, calibration error, and paragraph layout — never video frames.
import type { Point, ViewportLayout } from './gaze.ts'

export type GazeSkipReason = 'ok' | 'noFace' | 'blink' | 'postBlink' | 'headMotion' | 'notCalibrated'

export interface GazeDiagnostics {
  rawPrediction: Point | null
  prediction: Point | null
  skipReason: GazeSkipReason
  fps: number
  errorPx: number | null
  sampleCount: number
  currentParagraphId: string | null
  layout: ViewportLayout | null
  viewportResized: boolean
}

declare global {
  interface Window {
    __pagepalGazeDiag?: GazeDiagnostics
  }
}

export function publishGazeDiag(update: Partial<GazeDiagnostics>): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return
  const prev = window.__pagepalGazeDiag
  window.__pagepalGazeDiag = {
    rawPrediction: update.rawPrediction !== undefined ? update.rawPrediction : (prev?.rawPrediction ?? null),
    prediction: update.prediction !== undefined ? update.prediction : (prev?.prediction ?? null),
    skipReason: update.skipReason ?? prev?.skipReason ?? 'notCalibrated',
    fps: update.fps ?? prev?.fps ?? 0,
    errorPx: update.errorPx !== undefined ? update.errorPx : (prev?.errorPx ?? null),
    sampleCount: update.sampleCount ?? prev?.sampleCount ?? 0,
    currentParagraphId:
      update.currentParagraphId !== undefined ? update.currentParagraphId : (prev?.currentParagraphId ?? null),
    layout: update.layout !== undefined ? update.layout : (prev?.layout ?? null),
    viewportResized: update.viewportResized ?? prev?.viewportResized ?? false,
  }
}
