import { expect, test } from 'vitest'
import { exitWait, IdleSchedule, intention, MAX_WAIT_MS, type Signals } from './timing.ts'
import exits from './exits.json'

const reading: Signals = {
  status: 'running', offer: null, offerId: null, accepted: null, writing: false,
  speaking: false, listening: false, quiz: false, feedback: null,
}

test('pause overrides speech and resuming greets the reader', () => {
  const paused = { ...reading, status: 'paused' as const, speaking: true }
  expect(intention(paused)).toBe('sleep')
  expect(intention(reading, paused)).toBe('returning')
  expect(intention({ ...reading, quiz: true, feedback: 'correct' })).toBe('correct')
})

test('idle clips respect the initial delay and page turn cooldown', () => {
  const idle = new IdleSchedule()
  idle.reset(0, () => .5)
  expect(idle.choose(179999)).toBeNull()
  expect(idle.choose(180000, () => .5)).toBe('turn')
  expect(idle.choose(240000)).toBeNull()
})

test('interruptions have bounded waits across all clips', () => {
  for (const id of Object.keys(exits) as (keyof typeof exits)[]) {
    expect(exitWait(id, 1, 'sleep')).toBe(0)
    for (let i = 0; i < exits[id].length; i++) {
      const wait = exitWait(id, i / 24, 'notice')
      if (!(wait >= 0 && wait <= MAX_WAIT_MS)) throw Error(id + ' frame ' + i)
    }
  }
})
