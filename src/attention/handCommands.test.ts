import { expect, it } from 'vitest'
import { HandCommands, type Features } from './handCommands.ts'

const neutral: Features = { center: { x: 0.5, y: 0.5 }, side: 'Left', sign: null }

it.each(['up', 'down'] as const)('recognizes %s once after a steady pose', (sign) => {
  const commands = new HandCommands()
  const pose = { ...neutral, sign }
  for (const at of [0, 100, 200, 300, 400]) expect(commands.frame(pose, at)).toBeUndefined()
  expect(commands.frame(pose, 500)?.kind).toBe(sign)
  expect(commands.frame(pose, 600)).toBeUndefined()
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
