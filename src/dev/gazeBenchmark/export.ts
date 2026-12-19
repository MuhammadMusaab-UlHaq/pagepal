import { csvCell } from '../../summary/summaryExport.ts'
import type { BenchmarkExport, FrameRecord } from './types.ts'

export function benchmarkToJson(data: BenchmarkExport): string {
  return JSON.stringify(data, null, 2)
}

const CSV_HEADERS = [
  'sessionId',
  'backend',
  'calibrationId',
  'experimentId',
  'repetition',
  'trialIndex',
  'condition',
  'phase',
  'monotonicMs',
  'targetX',
  'targetY',
  'targetParagraphId',
  'rawX',
  'rawY',
  'filteredX',
  'filteredY',
  'headYawDeg',
  'headPitchDeg',
  'headRollDeg',
  'headPlaneYawDeg',
  'headPlanePitchDeg',
  'faceDetected',
  'faceBoxX',
  'faceBoxY',
  'faceBoxW',
  'faceBoxH',
  'blinkScore',
  'headSteady',
  'rejected',
  'rejectionReason',
  'instantParagraphId',
  'predictedParagraphId',
  'cameraWidth',
  'cameraHeight',
  'fps',
  'processingDurationMs',
] as const

export function benchmarkToCsv(frames: readonly FrameRecord[]): string {
  const rows: string[] = [CSV_HEADERS.map((h) => csvCell(h)).join(',')]
  for (const f of frames) {
    const row = [
      f.sessionId,
      f.backend,
      f.calibrationId,
      f.experimentId,
      f.repetition,
      f.trialIndex,
      f.condition,
      f.phase,
      f.monotonicMs.toFixed(3),
      f.targetX,
      f.targetY,
      f.targetParagraphId,
      f.rawX,
      f.rawY,
      f.filteredX,
      f.filteredY,
      f.headYawDeg,
      f.headPitchDeg,
      f.headRollDeg,
      f.headPlaneYawDeg,
      f.headPlanePitchDeg,
      f.faceDetected ? 'true' : 'false',
      f.faceBoxX,
      f.faceBoxY,
      f.faceBoxW,
      f.faceBoxH,
      f.blinkScore,
      f.headSteady === null ? null : f.headSteady ? 'true' : 'false',
      f.rejected ? 'true' : 'false',
      f.rejectionReason,
      f.instantParagraphId,
      f.predictedParagraphId,
      f.cameraWidth,
      f.cameraHeight,
      f.fps,
      f.processingDurationMs.toFixed(3),
    ]
    rows.push(row.map((cell) => csvCell(cell)).join(','))
  }
  return rows.join('\r\n')
}

export function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
