import { describe, expect, it } from 'vitest'
import { features, HandCommands, type Features } from './handCommands.ts'

const neutral: Features = { center: { x: 0.5, y: 0.5 }, side: 'Left', sign: null }

function makeFistLandmarks(thumb: { base: [number, number]; ip: [number, number]; tip: [number, number] }) {
  const p = Array.from({ length: 21 }, () => ({ x: 0.55, y: 0.55 }))
  p[0] = { x: 0.575, y: 0.7 }
  p[5] = { x: 0.5, y: 0.5 }
  p[6] = { x: 0.5, y: 0.52 }
  p[8] = { x: 0.5, y: 0.62 }
  for (const [mcp, pip, tip, x] of [
    [9, 10, 12, 0.55],
    [13, 14, 16, 0.6],
    [17, 18, 20, 0.65],
  ] as const) {
    p[mcp] = { x, y: 0.5 }
    p[pip] = { x, y: 0.52 }
    p[tip] = { x, y: 0.62 }
  }
  p[2] = { x: thumb.base[0], y: thumb.base[1] }
  p[3] = { x: thumb.ip[0], y: thumb.ip[1] }
  p[4] = { x: thumb.tip[0], y: thumb.tip[1] }
  return p
}

describe('HandCommands', () => {
  it.each(['up', 'down'] as const)('recognizes %s once after a steady pose and locks until neutral release', (sign) => {
    const commands = new HandCommands()
    const pose = { ...neutral, sign }
    for (const at of [0, 100, 200, 300, 400, 500]) expect(commands.frame(pose, at)).toBeUndefined()
    expect(commands.frame(pose, 600)?.kind).toBe(sign)
    // Continuous hold generates no duplicates
    for (const at of [700, 900, 1200]) expect(commands.frame(pose, at)).toBeUndefined()

    // Requires neutral release before reactivation
    expect(commands.frame(neutral, 1300)?.kind).toBe('clear')
    for (const at of [1400, 1500, 1600, 1700, 1800, 1900]) expect(commands.frame(pose, at)).toBeUndefined()
    expect(commands.frame(pose, 2000)?.kind).toBe(sign)
  })

  it('ignores brief accidental poses shorter than the required hold duration', () => {
    const commands = new HandCommands()
    const pose = { ...neutral, sign: 'up' as const }
    for (const at of [0, 100, 200, 300, 400]) expect(commands.frame(pose, at)).toBeUndefined()
    expect(commands.frame(neutral, 500)?.kind).toBe('clear')
    expect(commands.progress).toBe(0)
  })

  it('pauses during tracking loss and cancels on release', () => {
    const commands = new HandCommands()
    const pose = { ...neutral, sign: 'up' as const }
    for (const at of [0, 100, 200]) commands.frame(pose, at)
    const held = commands.progress
    commands.frame(null, 300)
    commands.frame(pose, 500)
    expect(commands.progress).toBe(held)
    commands.frame(neutral, 600)
    expect(commands.progress).toBe(0)
  })
})

describe('thumb pose features', () => {
  it('accepts upright thumbs-up and naturally pronated thumbs-down while rejecting a resting fist', () => {
    const up = makeFistLandmarks({ base: [0.45, 0.48], ip: [0.45, 0.36], tip: [0.45, 0.24] })
    const pronatedDown = makeFistLandmarks({ base: [0.45, 0.55], ip: [0.39, 0.65], tip: [0.33, 0.75] })
    const restingFist = makeFistLandmarks({ base: [0.47, 0.58], ip: [0.47, 0.52], tip: [0.49, 0.46] })

    expect(features(up, 480, 360, 'Right').sign).toBe('up')
    expect(features(pronatedDown, 480, 360, 'Right').sign).toBe('down')
    expect(features(restingFist, 480, 360, 'Right').sign).toBeNull()
  })
})
