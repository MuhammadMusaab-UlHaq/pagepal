import { expect, it } from 'vitest'
import { HandCommands, type Features } from './handCommands.ts'

const neutral: Features = { point: { x: 0.5, y: 0.5 }, sign: null }
function armed() {
  const commands = new HandCommands()
  for (const at of [0, 100, 200, 300]) commands.frame(neutral, 'ready', at)
  return commands
}
it.each(['up', 'down', 'victory', 'point'] as const)('recognizes %s after a steady pose', (sign) => {
  const commands = armed()
  const pose = { ...neutral, sign }
  for (const at of [400, 500, 600, 700]) expect(commands.frame(pose, 'ready', at)).toBeUndefined()
  expect(commands.frame(pose, 'ready', 800)?.kind).toBe(sign)
  expect(commands.frame(pose, 'ready', 900)?.kind).toBe(sign === 'point' ? sign : undefined)
})
it('requires a new neutral hand after a hold or tracking loss', () => {
  const commands = armed()
  for (const at of [400, 500, 600, 700, 800]) expect(commands.frame(neutral, 'pinch', at)).toBeUndefined()
  expect(commands.frame(neutral, 'pinch', 900)?.kind).toBe('hold')
  expect(commands.frame(neutral, 'pinch', 1000)).toBeUndefined()
  commands.frame(null, 'waiting', 1100)
  for (let at = 1200; at <= 1900; at += 100) expect(commands.frame(neutral, 'pinch', at)).toBeUndefined()
})
it('requires two open hands before zoom and supports reversing direction', () => {
  const commands = new HandCommands()
  const pair = (gap: number, at: number, released = false) =>
    commands.frame({ ...neutral, pair: { gap, pinched: !released, released } }, 'waiting', at)
  expect(pair(0.3, 0)?.kind).toBe('clear')
  pair(0.4, 100, true)
  pair(0.4, 200)
  expect(pair(0.55, 400)).toEqual({ kind: 'zoom', direction: 1 })
  expect(pair(0.4, 600)).toBeUndefined()
  expect(pair(0.4, 800)).toEqual({ kind: 'zoom', direction: -1 })
})

it('damps fingertip jitter and clears the filter for a new point', () => {
  const commands = armed()
  const aim = (at: number, x: number) => commands.frame({ sign: 'point', point: { x, y: 0.5 } }, 'ready', at)
  for (let at = 400; at <= 800; at += 100) aim(at, 0.5)
  const result = aim(900, 0.51)
  if (result?.kind !== 'point') throw Error('Expected pointer')
  expect(result.point.x).toBeGreaterThan(0.5)
  expect(result.point.x).toBeLessThan(0.51)
  commands.frame(neutral, 'ready', 1000)
  for (let at = 1100; at < 1500; at += 100) aim(at, 0.9)
  expect(aim(1500, 0.9)).toMatchObject({ point: { x: expect.closeTo(0.9, 8) } })
})

it('keeps the zoom anchor between pinch thresholds', () => {
  const commands = new HandCommands()
  const send = (at: number, gap: number, pinched: boolean, stillPinched: boolean) =>
    commands.frame(
      { ...neutral, pair: { gap, pinched, stillPinched, released: !stillPinched } },
      'waiting',
      at,
    )
  send(0, 0.3, false, false)
  send(200, 0.3, true, true)
  send(300, 0.35, false, true)
  expect(send(400, 0.41, true, true)).toEqual({ kind: 'zoom', direction: 1 })
})
