export function calibrationErrorMeterValue(errorPx: number | null, maxErrorPx: number): number | null {
  if (errorPx === null || !Number.isFinite(errorPx) || !Number.isFinite(maxErrorPx) || maxErrorPx <= 0) return null
  return Math.max(0, Math.min(100, Math.round((errorPx / maxErrorPx) * 100)))
}

export function calibrationDotErrorLabel(errorPx: number | null): string {
  return errorPx === null || !Number.isFinite(errorPx) ? 'No reading' : `About ${Math.round(errorPx)} px`
}
