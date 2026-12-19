// Regularized gaze regression with physical scale floors, independent X/Y LOGO cross-validation, trimmed
// outlier refit, Gaussian RBF kernel, and compact Huber-IRLS Ridge (`StableGazeRegressor`).
import {
  STABLE_FEATURE_NAMES,
  STABLE_MIN_SCALES,
  X_FEATURE_INDICES,
  Y_CURVE_INDICES,
  Y_FEATURE_INDICES,
} from './faceFeatures.ts'
import type { Point } from '../../../attention/gaze.ts'

export interface CalibrationSample {
  features: readonly number[]
  target: Point
  group: number
}

export interface FeatureWeight {
  name: string
  weight: number
}

export interface GazeModel {
  readonly kind: string
  readonly cvErrorPx: number | null
  fit(samples: readonly CalibrationSample[]): void
  predict(features: readonly number[]): Point | null
  reset(): void
}

const DEFAULT_LAMBDAS = [1e-3, 1e-2, 1e-1, 1, 10, 100, 1000]
// Scaled by 1 / d (like sklearn gamma='scale') so kernel bandwidth stays O(1) across feature dimensions.
const DEFAULT_RBF_GAMMA_SCALES = [0.1, 0.3, 1.0, 3.0]
const DEFAULT_RBF_LAMBDAS = [1e-4, 1e-3, 1e-2, 1e-1]
const MAX_CV_FOLDS = 6
const TRIM_KEEP_FRACTION = 0.85

export class RidgeGazeRegressor implements GazeModel {
  readonly kind = 'ridge'
  private readonly lambdas: readonly number[]
  private readonly defaultMinScales: readonly number[] | undefined
  private means: number[] = []
  private scales: number[] = []
  private weightsX: number[] = []
  private weightsY: number[] = []
  private interceptX = 0
  private interceptY = 0
  private fitted = false
  private lastCvErrorPx: number | null = null
  private lastLambdaX = 1
  private lastLambdaY = 1

  constructor(lambdas: readonly number[] = DEFAULT_LAMBDAS, minScales?: readonly number[]) {
    this.lambdas = lambdas
    this.defaultMinScales = minScales
  }

  get cvErrorPx(): number | null {
    return this.lastCvErrorPx
  }

  get selectedLambda(): number {
    return this.lastLambdaY
  }

  get selectedLambdaX(): number {
    return this.lastLambdaX
  }

  get selectedLambdaY(): number {
    return this.lastLambdaY
  }

  fit(samples: readonly CalibrationSample[], minScales = this.defaultMinScales): void {
    if (samples.length < 3 || samples[0].features.length === 0) {
      this.reset()
      return
    }
    const { bestLambdaX, bestLambdaY, cvErrorPx } = selectLambdaLogoCv(samples, this.lambdas, minScales)
    this.lastLambdaX = bestLambdaX
    this.lastLambdaY = bestLambdaY
    this.lastCvErrorPx = cvErrorPx

    let model = fitLinearRidge(samples, bestLambdaX, bestLambdaY, minScales)
    if (samples.length >= 30) {
      const trimmed = trimOutlierSamples(samples, model)
      if (trimmed.length >= 12 && trimmed.length < samples.length) {
        model = fitLinearRidge(trimmed, bestLambdaX, bestLambdaY, minScales)
      }
    }
    this.means = model.means
    this.scales = model.scales
    this.weightsX = model.weightsX
    this.weightsY = model.weightsY
    this.interceptX = model.interceptX
    this.interceptY = model.interceptY
    this.fitted = true
  }

  predict(features: readonly number[]): Point | null {
    if (!this.fitted || features.length !== this.weightsX.length) return null
    let x = this.interceptX
    let y = this.interceptY
    for (let i = 0; i < features.length; i++) {
      const z = (features[i] - this.means[i]) / this.scales[i]
      x += z * this.weightsX[i]
      y += z * this.weightsY[i]
    }
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
  }

  reset(): void {
    this.means = []
    this.scales = []
    this.weightsX = []
    this.weightsY = []
    this.interceptX = 0
    this.interceptY = 0
    this.fitted = false
    this.lastCvErrorPx = null
  }

  /** Returns top standardized feature weights (in px per 1-SD shift) ranked by |weight| descending. */
  getTopFeatureWeights(
    featureNames?: readonly string[],
    axis: 'x' | 'y' = 'y',
    limit = 6,
  ): FeatureWeight[] {
    if (!this.fitted) return []
    const weights = axis === 'x' ? this.weightsX : this.weightsY
    return weights
      .map((weight, idx) => ({
        name: featureNames?.[idx] ?? `f${idx}`,
        weight,
      }))
      .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
      .slice(0, limit)
  }
}

interface LinearModel {
  means: number[]
  scales: number[]
  weightsX: number[]
  weightsY: number[]
  interceptX: number
  interceptY: number
}

interface PreparedLinearSystem {
  means: number[]
  scales: number[]
  meanX: number
  meanY: number
  xtx: number[][]
  bx: number[]
  by: number[]
}

function prepareLinearSystem(
  samples: readonly CalibrationSample[],
  minScales?: readonly number[],
): PreparedLinearSystem {
  const n = samples.length
  const d = samples[0].features.length
  const { means, scales, standardized } = standardizeFeatures(samples, minScales)
  let meanX = 0
  let meanY = 0
  for (const s of samples) {
    meanX += s.target.x
    meanY += s.target.y
  }
  meanX /= n
  meanY /= n

  const xtx: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0))
  const bx = new Array<number>(d).fill(0)
  const by = new Array<number>(d).fill(0)
  for (let row = 0; row < n; row++) {
    const xRow = standardized[row]
    const tx = samples[row].target.x - meanX
    const ty = samples[row].target.y - meanY
    for (let i = 0; i < d; i++) {
      const xi = xRow[i]
      bx[i] += xi * tx
      by[i] += xi * ty
      for (let j = i; j < d; j++) xtx[i][j] += xi * xRow[j]
    }
  }
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < i; j++) xtx[i][j] = xtx[j][i]
  }
  return { means, scales, meanX, meanY, xtx, bx, by }
}

function solvePreparedLinear(prep: PreparedLinearSystem, lambdaX: number, lambdaY: number): LinearModel {
  const { means, scales, meanX, meanY, xtx, bx, by } = prep
  const ax = xtx.map((row, i) => row.map((v, j) => (i === j ? v + lambdaX : v)))
  if (lambdaY === lambdaX) {
    const [weightsX, weightsY] = solveSymmetricSystemPair(ax, bx, by)
    return { means, scales, weightsX, weightsY, interceptX: meanX, interceptY: meanY }
  }
  const ay = xtx.map((row, i) => row.map((v, j) => (i === j ? v + lambdaY : v)))
  const weightsX = solveSymmetricSystem(ax, bx)
  const weightsY = solveSymmetricSystem(ay, by)
  return { means, scales, weightsX, weightsY, interceptX: meanX, interceptY: meanY }
}

function fitLinearRidge(
  samples: readonly CalibrationSample[],
  lambdaX: number,
  lambdaY: number,
  minScales?: readonly number[],
): LinearModel {
  return solvePreparedLinear(prepareLinearSystem(samples, minScales), lambdaX, lambdaY)
}

function trimOutlierSamples(samples: readonly CalibrationSample[], model: LinearModel): CalibrationSample[] {
  const scored = samples.map((sample, idx) => {
    const pred = predictLinear(model, sample.features)
    return { sample, idx, err: Math.hypot(pred.x - sample.target.x, pred.y - sample.target.y) }
  })
  const byGroup = new Map<number, typeof scored>()
  for (const item of scored) {
    const bucket = byGroup.get(item.sample.group)
    if (bucket) bucket.push(item)
    else byGroup.set(item.sample.group, [item])
  }
  // Always keep the 2 best samples per group so no calibration region gets dropped completely.
  const protectedIndices = new Set<number>()
  for (const bucket of byGroup.values()) {
    bucket.sort((a, b) => a.err - b.err)
    for (let i = 0; i < Math.min(2, bucket.length); i++) protectedIndices.add(bucket[i].idx)
  }
  const keepCount = Math.max(protectedIndices.size, Math.floor(samples.length * TRIM_KEEP_FRACTION))
  const sortedAll = [...scored].sort((a, b) => a.err - b.err)
  const kept = new Set<number>(protectedIndices)
  for (const item of sortedAll) {
    if (kept.size >= keepCount) break
    kept.add(item.idx)
  }
  return samples.filter((_, idx) => kept.has(idx))
}

function selectLambdaLogoCv(
  samples: readonly CalibrationSample[],
  lambdas: readonly number[],
  minScales?: readonly number[],
): { bestLambdaX: number; bestLambdaY: number; cvErrorPx: number | null } {
  const groups = [...new Set(samples.map((s) => s.group))]
  if (groups.length < 2) {
    const fallback = lambdas[Math.floor(lambdas.length / 2)]
    return { bestLambdaX: fallback, bestLambdaY: fallback, cvErrorPx: null }
  }
  const foldCount = Math.min(groups.length, MAX_CV_FOLDS)
  const foldByGroup = new Map<number, number>()
  groups.forEach((g, idx) => foldByGroup.set(g, idx % foldCount))

  const folds = Array.from({ length: foldCount }, (_, fold) => ({
    train: samples.filter((s) => foldByGroup.get(s.group) !== fold),
    val: samples.filter((s) => foldByGroup.get(s.group) === fold),
  }))
    .filter((f) => f.train.length >= 2 && f.val.length > 0)
    .map((f) => ({
      prep: prepareLinearSystem(f.train, minScales),
      val: f.val,
    }))

  let bestLambdaX = lambdas[0]
  let bestLambdaY = lambdas[0]
  let bestMedianX = Infinity
  let bestMedianY = Infinity
  const perLambdaPreds = new Map<number, { px: number; py: number; tx: number; ty: number }[]>()

  for (const lambda of lambdas) {
    const errX: number[] = []
    const errY: number[] = []
    const preds: { px: number; py: number; tx: number; ty: number }[] = []
    for (const f of folds) {
      const model = solvePreparedLinear(f.prep, lambda, lambda)
      for (const item of f.val) {
        const pred = predictLinear(model, item.features)
        errX.push(Math.abs(pred.x - item.target.x))
        errY.push(Math.abs(pred.y - item.target.y))
        preds.push({ px: pred.x, py: pred.y, tx: item.target.x, ty: item.target.y })
      }
    }
    perLambdaPreds.set(lambda, preds)
    const mx = median(errX)
    const my = median(errY)
    if (mx !== null && mx < bestMedianX) {
      bestMedianX = mx
      bestLambdaX = lambda
    }
    if (my !== null && my < bestMedianY) {
      bestMedianY = my
      bestLambdaY = lambda
    }
  }

  const predsX = perLambdaPreds.get(bestLambdaX) ?? []
  const predsY = perLambdaPreds.get(bestLambdaY) ?? []
  const combinedErrors = predsX.map((item, i) => Math.hypot(item.px - item.tx, predsY[i].py - predsY[i].ty))
  return { bestLambdaX, bestLambdaY, cvErrorPx: median(combinedErrors) }
}

function predictLinear(model: LinearModel, features: readonly number[]): Point {
  let x = model.interceptX
  let y = model.interceptY
  for (let i = 0; i < features.length; i++) {
    const z = (features[i] - model.means[i]) / model.scales[i]
    x += z * model.weightsX[i]
    y += z * model.weightsY[i]
  }
  return { x, y }
}

export function standardizeFeatures(
  samples: readonly CalibrationSample[],
  minScales?: readonly number[],
): {
  means: number[]
  scales: number[]
  standardized: number[][]
} {
  const n = samples.length
  const d = samples[0].features.length
  const means = new Array<number>(d).fill(0)
  for (const s of samples) {
    for (let j = 0; j < d; j++) means[j] += s.features[j]
  }
  for (let j = 0; j < d; j++) means[j] /= n

  const scales = new Array<number>(d).fill(0)
  for (const s of samples) {
    for (let j = 0; j < d; j++) {
      const diff = s.features[j] - means[j]
      scales[j] += diff * diff
    }
  }
  for (let j = 0; j < d; j++) {
    const std = Math.sqrt(scales[j] / n)
    const floor = minScales && j < minScales.length ? minScales[j] : 1e-8
    scales[j] = std > 1e-12 ? Math.max(std, floor) : Math.max(1, floor)
  }

  const standardized = samples.map((s) => s.features.map((v, j) => (v - means[j]) / scales[j]))
  return { means, scales, standardized }
}

/** Gaussian elimination with partial pivoting for two RHS vectors sharing the same matrix; avoids redundant allocation. */
export function solveSymmetricSystemPair(
  matrix: readonly (readonly number[])[],
  rhsA: readonly number[],
  rhsB: readonly number[],
  diagBoost = 0,
): [number[], number[]] {
  const n = rhsA.length
  const stride = n + 2
  const buf = new Float64Array(n * stride)
  for (let i = 0; i < n; i++) {
    const src = matrix[i]!
    const base = i * stride
    for (let j = 0; j < n; j++) buf[base + j] = src[j]!
    if (diagBoost !== 0) buf[base + i] += diagBoost
    buf[base + n] = rhsA[i]!
    buf[base + n + 1] = rhsB[i]!
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col
    let pivotAbs = Math.abs(buf[col * stride + col]!)
    for (let row = col + 1; row < n; row++) {
      const candidate = Math.abs(buf[row * stride + col]!)
      if (candidate > pivotAbs) {
        pivotAbs = candidate
        pivotRow = row
      }
    }
    if (pivotRow !== col) {
      const aOff = col * stride
      const bOff = pivotRow * stride
      for (let k = col; k < stride; k++) {
        const tmp = buf[aOff + k]!
        buf[aOff + k] = buf[bOff + k]!
        buf[bOff + k] = tmp
      }
    }
    const pivOff = col * stride
    const rawDiag = buf[pivOff + col]!
    const diag = Math.abs(rawDiag) > 1e-12 ? rawDiag : 1e-12
    for (let row = col + 1; row < n; row++) {
      const rowOff = row * stride
      const factor = buf[rowOff + col]! / diag
      if (factor === 0) continue
      for (let k = col; k < stride; k++) {
        buf[rowOff + k] -= factor * buf[pivOff + k]!
      }
    }
  }

  const solA = new Array<number>(n).fill(0)
  const solB = new Array<number>(n).fill(0)
  for (let row = n - 1; row >= 0; row--) {
    const rowOff = row * stride
    let sumA = buf[rowOff + n]!
    let sumB = buf[rowOff + n + 1]!
    for (let k = row + 1; k < n; k++) {
      const coeff = buf[rowOff + k]!
      sumA -= coeff * solA[k]!
      sumB -= coeff * solB[k]!
    }
    const rawDiag = buf[rowOff + row]!
    const diag = Math.abs(rawDiag) > 1e-12 ? rawDiag : 1e-12
    solA[row] = sumA / diag
    solB[row] = sumB / diag
  }
  return [solA, solB]
}

/** Gaussian elimination with partial pivoting on a symmetric positive-definite matrix; does not mutate `matrix`. */
export function solveSymmetricSystem(matrix: readonly (readonly number[])[], rhs: readonly number[]): number[] {
  return solveSymmetricSystemPair(matrix, rhs, rhs)[0]
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Gaussian RBF Kernel Ridge Regression with LOGO cross-validation over (gamma, lambda).
 */
export class RbfRidgeRegressor implements GazeModel {
  readonly kind = 'rbf'
  private readonly gammaScales: readonly number[]
  private readonly lambdas: readonly number[]
  private readonly defaultMinScales: readonly number[] | undefined
  private means: number[] = []
  private scales: number[] = []
  private trainX: number[][] = []
  private alphaX: number[] = []
  private alphaY: number[] = []
  private interceptX = 0
  private interceptY = 0
  private gamma = 0.1
  private lambda = 0.01
  private lastCvErrorPx: number | null = null

  constructor(
    gammaScales: readonly number[] = DEFAULT_RBF_GAMMA_SCALES,
    lambdas: readonly number[] = DEFAULT_RBF_LAMBDAS,
    minScales?: readonly number[],
  ) {
    this.gammaScales = gammaScales
    this.lambdas = lambdas
    this.defaultMinScales = minScales
  }

  get cvErrorPx(): number | null {
    return this.lastCvErrorPx
  }

  get selectedGamma(): number {
    return this.gamma
  }

  get selectedLambda(): number {
    return this.lambda
  }

  fit(samples: readonly CalibrationSample[], minScales = this.defaultMinScales): void {
    if (samples.length < 3 || samples[0].features.length === 0) {
      this.reset()
      return
    }
    const d = samples[0].features.length
    const gammas = this.gammaScales.map((s) => s / d)
    const { bestGamma, bestLambda, cvErrorPx } = selectRbfLogoCv(samples, gammas, this.lambdas, minScales)
    this.gamma = bestGamma
    this.lambda = bestLambda
    this.lastCvErrorPx = cvErrorPx
    const model = fitRbfRidge(samples, bestGamma, bestLambda, minScales)
    this.means = model.means
    this.scales = model.scales
    this.trainX = model.trainX
    this.alphaX = model.alphaX
    this.alphaY = model.alphaY
    this.interceptX = model.interceptX
    this.interceptY = model.interceptY
  }

  predict(features: readonly number[]): Point | null {
    if (this.trainX.length === 0 || features.length !== this.means.length) return null
    const z = features.map((v, j) => (v - this.means[j]) / this.scales[j])
    let x = this.interceptX
    let y = this.interceptY
    for (let i = 0; i < this.trainX.length; i++) {
      const k = rbfKernel(z, this.trainX[i], this.gamma)
      x += this.alphaX[i] * k
      y += this.alphaY[i] * k
    }
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
  }

  reset(): void {
    this.means = []
    this.scales = []
    this.trainX = []
    this.alphaX = []
    this.alphaY = []
    this.interceptX = 0
    this.interceptY = 0
    this.lastCvErrorPx = null
  }
}

interface RbfModel {
  means: number[]
  scales: number[]
  trainX: number[][]
  alphaX: number[]
  alphaY: number[]
  interceptX: number
  interceptY: number
  gamma: number
}

function fitRbfRidge(
  samples: readonly CalibrationSample[],
  gamma: number,
  lambda: number,
  minScales?: readonly number[],
): RbfModel {
  const n = samples.length
  const { means, scales, standardized } = standardizeFeatures(samples, minScales)
  let meanX = 0
  let meanY = 0
  for (const s of samples) {
    meanX += s.target.x
    meanY += s.target.y
  }
  meanX /= n
  meanY /= n
  const tx = samples.map((s) => s.target.x - meanX)
  const ty = samples.map((s) => s.target.y - meanY)

  const kMat: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) {
    kMat[i][i] = 1 + lambda
    for (let j = i + 1; j < n; j++) {
      const k = rbfKernel(standardized[i], standardized[j], gamma)
      kMat[i][j] = k
      kMat[j][i] = k
    }
  }
  const [alphaX, alphaY] = solveSymmetricSystemPair(kMat, tx, ty)
  return { means, scales, trainX: standardized, alphaX, alphaY, interceptX: meanX, interceptY: meanY, gamma }
}

function selectRbfLogoCv(
  samples: readonly CalibrationSample[],
  gammas: readonly number[],
  lambdas: readonly number[],
  minScales?: readonly number[],
): { bestGamma: number; bestLambda: number; cvErrorPx: number | null } {
  const uniqueGroups = [...new Set(samples.map((s) => s.group))]
  if (uniqueGroups.length < 2) {
    return {
      bestGamma: gammas[Math.floor(gammas.length / 2)],
      bestLambda: lambdas[Math.floor(lambdas.length / 2)],
      cvErrorPx: null,
    }
  }
  const foldCount = Math.min(uniqueGroups.length, MAX_CV_FOLDS)
  const foldByGroup = new Map<number, number>()
  uniqueGroups.forEach((g, idx) => foldByGroup.set(g, idx % foldCount))

  const folds = Array.from({ length: foldCount }, (_, fold) => {
    const train = samples.filter((s) => foldByGroup.get(s.group) !== fold)
    const val = samples.filter((s) => foldByGroup.get(s.group) === fold)
    const { means, scales, standardized } = standardizeFeatures(train, minScales)
    let meanX = 0
    let meanY = 0
    for (const s of train) {
      meanX += s.target.x
      meanY += s.target.y
    }
    meanX /= train.length
    meanY /= train.length
    const tx = train.map((s) => s.target.x - meanX)
    const ty = train.map((s) => s.target.y - meanY)
    const trainDistSq = pairwiseDistSq(standardized, standardized)
    const valStd = val.map((s) => s.features.map((v, j) => (v - means[j]) / scales[j]))
    const valDistSq = pairwiseDistSq(valStd, standardized)
    return { trainLen: train.length, val, meanX, meanY, tx, ty, trainDistSq, valDistSq }
  })

  let bestGamma = gammas[0]
  let bestLambda = lambdas[0]
  let bestMedian = Infinity
  for (const gamma of gammas) {
    const foldKernels = folds.map((f) => ({
      ...f,
      kTrainBase: f.trainDistSq.map((row) => row.map((sq) => Math.exp(-gamma * sq))),
      kVal: f.valDistSq.map((row) => row.map((sq) => Math.exp(-gamma * sq))),
    }))
    for (const lambda of lambdas) {
      const errors: number[] = []
      for (const f of foldKernels) {
        if (f.trainLen < 2 || f.val.length === 0) continue
        const [alphaX, alphaY] = solveSymmetricSystemPair(f.kTrainBase, f.tx, f.ty, lambda)
        for (let r = 0; r < f.val.length; r++) {
          const kRow = f.kVal[r]
          let px = f.meanX
          let py = f.meanY
          for (let i = 0; i < f.trainLen; i++) {
            px += alphaX[i] * kRow[i]
            py += alphaY[i] * kRow[i]
          }
          errors.push(Math.hypot(px - f.val[r].target.x, py - f.val[r].target.y))
        }
      }
      const score = median(errors)
      if (score !== null && score < bestMedian) {
        bestMedian = score
        bestGamma = gamma
        bestLambda = lambda
      }
    }
  }
  return { bestGamma, bestLambda, cvErrorPx: Number.isFinite(bestMedian) ? bestMedian : null }
}

function pairwiseDistSq(a: readonly (readonly number[])[], b: readonly (readonly number[])[]): number[][] {
  const d = a[0]?.length ?? 0
  return a.map((rowA) =>
    b.map((rowB) => {
      let sq = 0
      for (let j = 0; j < d; j++) {
        const diff = rowA[j] - rowB[j]
        sq += diff * diff
      }
      return sq
    }),
  )
}

function rbfKernel(a: readonly number[], b: readonly number[], gamma: number): number {
  let sq = 0
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i]
    sq += d * d
  }
  return Math.exp(-gamma * sq)
}

export interface AdaptiveCalibrationSample {
  base: readonly number[]
  poly: readonly number[]
  target: Point
  group: number
}

/** Evens out sample counts per cluster and caps total samples so RBF LOGO-CV stays fast on 150+ points. */
export function subsampleBalanced(
  samples: readonly CalibrationSample[],
  maxPerGroup = 6,
  maxTotal = 72,
): CalibrationSample[] {
  const byGroup = new Map<number, CalibrationSample[]>()
  for (const sample of samples) {
    const bucket = byGroup.get(sample.group)
    if (bucket) bucket.push(sample)
    else byGroup.set(sample.group, [sample])
  }
  const picked: CalibrationSample[] = []
  const groupCount = byGroup.size
  const perGroupCap = Math.max(2, Math.min(maxPerGroup, Math.floor(maxTotal / Math.max(1, groupCount))))
  for (const bucket of byGroup.values()) {
    if (bucket.length <= perGroupCap) {
      picked.push(...bucket)
      continue
    }
    const step = bucket.length / perGroupCap
    for (let i = 0; i < perGroupCap; i++) picked.push(bucket[Math.floor(i * step)])
  }
  return picked.slice(0, maxTotal)
}

export class AdaptiveGazeRegressor {
  private readonly polyReg = new RidgeGazeRegressor()
  private readonly rbfReg = new RbfRidgeRegressor()
  private readonly minScales: { base?: readonly number[]; poly?: readonly number[] } | undefined
  private active: 'poly' | 'rbf' | null = null

  constructor(minScales?: { base?: readonly number[]; poly?: readonly number[] }) {
    this.minScales = minScales
  }

  get selectedKind(): 'poly' | 'rbf' | null {
    return this.active
  }

  get cvErrorPx(): number | null {
    if (this.active === 'poly') return this.polyReg.cvErrorPx
    if (this.active === 'rbf') return this.rbfReg.cvErrorPx
    return null
  }

  get modelLabel(): string {
    if (this.active === 'rbf') return `adaptive:rbf(γ=${this.rbfReg.selectedGamma.toFixed(3)},λ=${this.rbfReg.selectedLambda})`
    if (this.active === 'poly') return `adaptive:poly(λx=${this.polyReg.selectedLambdaX},λy=${this.polyReg.selectedLambdaY})`
    return 'adaptive:none'
  }

  fit(samples: readonly AdaptiveCalibrationSample[], minScales = this.minScales): void {
    if (samples.length < 3) {
      this.reset()
      return
    }
    const polySamples: CalibrationSample[] = samples.map((s) => ({
      features: s.poly,
      target: s.target,
      group: s.group,
    }))
    const baseSamples: CalibrationSample[] = subsampleBalanced(
      samples.map((s) => ({ features: s.base, target: s.target, group: s.group })),
    )
    this.polyReg.fit(polySamples, minScales?.poly)
    this.rbfReg.fit(baseSamples, minScales?.base)
    const polyCv = this.polyReg.cvErrorPx ?? Infinity
    const rbfCv = this.rbfReg.cvErrorPx ?? Infinity
    this.active = rbfCv < polyCv ? 'rbf' : 'poly'
  }

  predict(features: { base: readonly number[]; poly: readonly number[] }): Point | null {
    if (this.active === 'rbf') return this.rbfReg.predict(features.base)
    if (this.active === 'poly') return this.polyReg.predict(features.poly)
    return null
  }

  reset(): void {
    this.polyReg.reset()
    this.rbfReg.reset()
    this.active = null
  }

  /** Returns top linear Y/X weights when `poly` is selected; returns `[]` for non-parametric RBF. */
  getTopFeatureWeights(
    featureNames?: readonly string[],
    axis: 'x' | 'y' = 'y',
    limit = 6,
  ): FeatureWeight[] {
    if (this.active !== 'poly') return []
    return this.polyReg.getTopFeatureWeights(featureNames, axis, limit)
  }
}

export interface StableCalibrationSample {
  features: readonly number[]
  target: Point
  group: number
}

const STABLE_LAMBDAS = [0.1, 0.5, 2, 8, 30, 100] as const
const MAD_Z_CUTOFF = 3.0
const Z_WINSOR_LIMIT = 3.2
const IRLS_ITERS = 6
const IRLS_HUBER_K = 1.35

function softClipZ(z: number): number {
  return Z_WINSOR_LIMIT * Math.tanh(z / Z_WINSOR_LIMIT)
}

function medianNum(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) * 0.5
}

/** Rejects per-cluster feature spikes beyond 3.0 MAD while keeping at least the 2 cleanest samples per cluster. */
function denoiseClustersMad(
  samples: readonly StableCalibrationSample[],
  minScales: readonly number[],
): StableCalibrationSample[] {
  const byGroup = new Map<number, StableCalibrationSample[]>()
  for (const s of samples) {
    const bucket = byGroup.get(s.group)
    if (bucket) bucket.push(s)
    else byGroup.set(s.group, [s])
  }
  const d = samples[0]!.features.length
  const kept: StableCalibrationSample[] = []
  for (const bucket of byGroup.values()) {
    if (bucket.length < 3) {
      kept.push(...bucket)
      continue
    }
    const meds = new Array<number>(d)
    const mads = new Array<number>(d)
    for (let j = 0; j < d; j++) {
      const col = bucket.map((s) => s.features[j]!)
      const med = medianNum(col)
      const devs = col.map((v) => Math.abs(v - med))
      meds[j] = med
      mads[j] = Math.max(1.4826 * medianNum(devs), minScales[j] ?? 0.02, 1e-4)
    }
    const scored = bucket.map((sample) => {
      let maxZ = 0
      for (let j = 0; j < d; j++) {
        const z = Math.abs(sample.features[j]! - meds[j]!) / mads[j]!
        if (z > maxZ) maxZ = z
      }
      return { sample, maxZ }
    })
    scored.sort((a, b) => a.maxZ - b.maxZ)
    for (let i = 0; i < scored.length; i++) {
      if (i < 2 || scored[i]!.maxZ <= MAD_Z_CUTOFF) kept.push(scored[i]!.sample)
    }
  }
  return kept
}

function fitMeanAndScales(
  samples: readonly StableCalibrationSample[],
  minScales: readonly number[],
): { means: number[]; scales: number[] } {
  const n = samples.length
  const d = samples[0]!.features.length
  const means = new Array<number>(d).fill(0)
  for (const s of samples) {
    for (let j = 0; j < d; j++) means[j]! += s.features[j]!
  }
  for (let j = 0; j < d; j++) means[j]! /= n

  const vars = new Array<number>(d).fill(0)
  for (const s of samples) {
    for (let j = 0; j < d; j++) {
      const diff = s.features[j]! - means[j]!
      vars[j]! += diff * diff
    }
  }
  const scales = new Array<number>(d)
  for (let j = 0; j < d; j++) {
    const std = Math.sqrt(vars[j]! / n)
    const floor = minScales[j] ?? 0.02
    scales[j] = std > 1e-12 ? Math.max(std, floor) : Math.max(1, floor)
  }
  return { means, scales }
}

function projectRow(
  raw: readonly number[],
  means: readonly number[],
  scales: readonly number[],
  indices: readonly number[],
  curveIndices: readonly number[],
): number[] {
  const out = new Array<number>(indices.length + curveIndices.length)
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i]!
    out[i] = softClipZ((raw[idx]! - means[idx]!) / scales[idx]!)
  }
  for (let i = 0; i < curveIndices.length; i++) {
    const idx = curveIndices[i]!
    const t = Math.tanh(softClipZ((raw[idx]! - means[idx]!) / scales[idx]!))
    out[indices.length + i] = t * t
  }
  return out
}

interface HuberFit1D {
  weights: number[]
  intercept: number
}

function fitHuberRidge1D(zRows: readonly (readonly number[])[], targets: readonly number[], lambda: number): HuberFit1D {
  const n = zRows.length
  const d = zRows[0]!.length
  const w = new Array<number>(n).fill(1)
  let weights = new Array<number>(d).fill(0)
  let intercept = medianNum(targets)

  for (let iter = 0; iter < IRLS_ITERS; iter++) {
    let wSum = 0
    const meanZ = new Array<number>(d).fill(0)
    let meanY = 0
    for (let row = 0; row < n; row++) {
      const wi = w[row]!
      wSum += wi
      meanY += wi * targets[row]!
      const zRow = zRows[row]!
      for (let j = 0; j < d; j++) meanZ[j]! += wi * zRow[j]!
    }
    if (wSum <= 1e-9) break
    meanY /= wSum
    for (let j = 0; j < d; j++) meanZ[j]! /= wSum

    const xtx: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0))
    const rhs = new Array<number>(d).fill(0)
    for (let row = 0; row < n; row++) {
      const wi = w[row]!
      const zRow = zRows[row]!
      const dy = targets[row]! - meanY
      for (let i = 0; i < d; i++) {
        const ci = zRow[i]! - meanZ[i]!
        rhs[i]! += wi * ci * dy
        for (let j = i; j < d; j++) {
          xtx[i]![j]! += wi * ci * (zRow[j]! - meanZ[j]!)
        }
      }
    }
    for (let i = 0; i < d; i++) {
      xtx[i]![i]! += lambda
      for (let j = 0; j < i; j++) xtx[i]![j] = xtx[j]![i]!
    }
    weights = solveSymmetricSystem(xtx, rhs)
    let shift = 0
    for (let j = 0; j < d; j++) shift += weights[j]! * meanZ[j]!
    intercept = meanY - shift

    if (iter === IRLS_ITERS - 1) break
    const absRes = new Array<number>(n)
    for (let row = 0; row < n; row++) {
      const zRow = zRows[row]!
      let pred = intercept
      for (let j = 0; j < d; j++) pred += zRow[j]! * weights[j]!
      absRes[row] = Math.abs(targets[row]! - pred)
    }
    const mad = 1.4826 * medianNum(absRes)
    const delta = IRLS_HUBER_K * Math.max(0.02, mad)
    for (let row = 0; row < n; row++) {
      const r = absRes[row]!
      w[row] = r <= delta ? 1 : delta / r
    }
  }
  return { weights, intercept }
}

function selectHuberLambda1D(
  samples: readonly StableCalibrationSample[],
  axis: 'x' | 'y',
  indices: readonly number[],
  curveIndices: readonly number[],
  minScales: readonly number[],
): { bestLambda: number; cvMedian: number | null } {
  const groups = [...new Set(samples.map((s) => s.group))]
  if (groups.length < 2) {
    return { bestLambda: STABLE_LAMBDAS[2], cvMedian: null }
  }
  const foldCount = Math.min(groups.length, MAX_CV_FOLDS)
  const foldByGroup = new Map<number, number>()
  groups.forEach((g, idx) => foldByGroup.set(g, idx % foldCount))

  const folds = Array.from({ length: foldCount }, (_, fold) => {
    const train = samples.filter((s) => foldByGroup.get(s.group) !== fold)
    const val = samples.filter((s) => foldByGroup.get(s.group) === fold)
    if (train.length < 2 || val.length === 0) return null
    const { means, scales } = fitMeanAndScales(train, minScales)
    const trainZ = train.map((s) => projectRow(s.features, means, scales, indices, curveIndices))
    const valZ = val.map((s) => projectRow(s.features, means, scales, indices, curveIndices))
    const trainTarget = train.map((s) => (axis === 'x' ? s.target.x : s.target.y))
    const valTarget = val.map((s) => (axis === 'x' ? s.target.x : s.target.y))
    return { trainZ, valZ, trainTarget, valTarget }
  }).filter((f): f is NonNullable<typeof f> => f !== null)

  let bestLambda: number = STABLE_LAMBDAS[2]
  let bestMedian = Infinity
  for (const lambda of STABLE_LAMBDAS) {
    const errs: number[] = []
    for (const f of folds) {
      const fit = fitHuberRidge1D(f.trainZ, f.trainTarget, lambda)
      for (let i = 0; i < f.valZ.length; i++) {
        const z = f.valZ[i]!
        let pred = fit.intercept
        for (let j = 0; j < z.length; j++) pred += z[j]! * fit.weights[j]!
        errs.push(Math.abs(pred - f.valTarget[i]!))
      }
    }
    const score = median(errs)
    if (score !== null && score < bestMedian) {
      bestMedian = score
      bestLambda = lambda
    }
  }
  return { bestLambda, cvMedian: Number.isFinite(bestMedian) ? bestMedian : null }
}

/**
 * High-stability gaze regressor using per-cluster MAD denoising, smooth tanh z-winsorization,
 * Huber-IRLS Ridge regression on separate low-dimensional X/Y subspaces, and a bounded Y curve option.
 */
export class StableGazeRegressor {
  private readonly minScales: readonly number[]
  private means: number[] = []
  private scales: number[] = []
  private xIndices: number[] = []
  private yIndices: number[] = []
  private yCurveIndices: number[] = []
  private xWeights: number[] = []
  private yWeights: number[] = []
  private xIntercept = 0
  private yIntercept = 0
  private lambdaX = 2
  private lambdaY = 2
  private curvedY = false
  private lastCvX: number | null = null
  private lastCvY: number | null = null
  private fitted = false

  constructor(minScales: readonly number[] = STABLE_MIN_SCALES) {
    this.minScales = minScales
  }

  get cvErrorPx(): number | null {
    if (this.lastCvX === null || this.lastCvY === null) return null
    return Math.hypot(this.lastCvX, this.lastCvY)
  }

  get cvErrorYPx(): number | null {
    return this.lastCvY
  }

  get modelLabel(): string {
    if (!this.fitted) return 'huber:none'
    return `huber:${this.curvedY ? 'curveY' : 'linY'}(λx=${this.lambdaX},λy=${this.lambdaY})`
  }

  fit(samples: readonly StableCalibrationSample[], minScales = this.minScales): void {
    if (samples.length < 3 || samples[0]!.features.length === 0) {
      this.reset()
      return
    }
    const d = samples[0]!.features.length
    const denoised = denoiseClustersMad(samples, minScales)
    if (denoised.length < 3) {
      this.reset()
      return
    }

    const xIdx = X_FEATURE_INDICES.filter((i) => i < d)
    const yIdx = Y_FEATURE_INDICES.filter((i) => i < d)
    const yCurve = Y_CURVE_INDICES.filter((i) => i < d)
    this.xIndices = xIdx.length > 0 ? xIdx : Array.from({ length: d }, (_, i) => i)
    this.yIndices = yIdx.length > 0 ? yIdx : Array.from({ length: d }, (_, i) => i)

    const { bestLambda: lx, cvMedian: cvX } = selectHuberLambda1D(denoised, 'x', this.xIndices, [], minScales)
    const linY = selectHuberLambda1D(denoised, 'y', this.yIndices, [], minScales)
    const curvY =
      yCurve.length > 0
        ? selectHuberLambda1D(denoised, 'y', this.yIndices, yCurve, minScales)
        : { bestLambda: linY.bestLambda, cvMedian: null }

    const useCurvedY =
      curvY.cvMedian !== null && linY.cvMedian !== null && curvY.cvMedian < linY.cvMedian * 0.92
    this.curvedY = useCurvedY
    this.yCurveIndices = useCurvedY ? yCurve : []
    this.lambdaX = lx
    this.lambdaY = useCurvedY ? curvY.bestLambda : linY.bestLambda
    this.lastCvX = cvX
    this.lastCvY = useCurvedY ? curvY.cvMedian : linY.cvMedian

    const { means, scales } = fitMeanAndScales(denoised, minScales)
    this.means = means
    this.scales = scales

    const trainZX = denoised.map((s) => projectRow(s.features, means, scales, this.xIndices, []))
    const trainZY = denoised.map((s) => projectRow(s.features, means, scales, this.yIndices, this.yCurveIndices))
    const fitX = fitHuberRidge1D(trainZX, denoised.map((s) => s.target.x), this.lambdaX)
    const fitY = fitHuberRidge1D(trainZY, denoised.map((s) => s.target.y), this.lambdaY)

    this.xWeights = fitX.weights
    this.xIntercept = fitX.intercept
    this.yWeights = fitY.weights
    this.yIntercept = fitY.intercept
    this.fitted = true
  }

  predict(features: readonly number[]): Point | null {
    if (!this.fitted || features.length !== this.means.length) return null
    const zx = projectRow(features, this.means, this.scales, this.xIndices, [])
    const zy = projectRow(features, this.means, this.scales, this.yIndices, this.yCurveIndices)
    let x = this.xIntercept
    for (let i = 0; i < zx.length; i++) x += zx[i]! * this.xWeights[i]!
    let y = this.yIntercept
    for (let i = 0; i < zy.length; i++) y += zy[i]! * this.yWeights[i]!
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
  }

  reset(): void {
    this.means = []
    this.scales = []
    this.xIndices = []
    this.yIndices = []
    this.yCurveIndices = []
    this.xWeights = []
    this.yWeights = []
    this.xIntercept = 0
    this.yIntercept = 0
    this.lastCvX = null
    this.lastCvY = null
    this.curvedY = false
    this.fitted = false
  }

  getTopFeatureWeights(axis: 'x' | 'y' = 'y', limit = 6): FeatureWeight[] {
    if (!this.fitted) return []
    const baseIndices = axis === 'x' ? this.xIndices : this.yIndices
    const curveIndices = axis === 'x' ? [] : this.yCurveIndices
    const weights = axis === 'x' ? this.xWeights : this.yWeights
    const items: FeatureWeight[] = weights.map((weight, pos) => {
      if (pos < baseIndices.length) {
        const idx = baseIndices[pos]!
        return { name: STABLE_FEATURE_NAMES[idx] ?? `f${idx}`, weight }
      }
      const cIdx = curveIndices[pos - baseIndices.length]!
      const baseName = STABLE_FEATURE_NAMES[cIdx] ?? `f${cIdx}`
      return { name: `${baseName}.tanh²`, weight }
    })
    return items.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, limit)
  }
}
