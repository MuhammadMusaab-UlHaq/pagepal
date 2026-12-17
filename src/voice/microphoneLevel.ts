const LEVEL_THRESHOLDS = [0.002, 0.006, 0.012, 0.025, 0.05]

export function microphoneLevelFromRms(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return LEVEL_THRESHOLDS.filter((threshold) => value >= threshold).length
}
