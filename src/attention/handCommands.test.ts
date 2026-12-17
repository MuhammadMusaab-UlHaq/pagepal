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
