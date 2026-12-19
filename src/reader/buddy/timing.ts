import exits from './exits.json'
import poses from './poses.json'
import type { SessionStatus } from '../../attention/session.ts'
import type { InterventionKind } from '../../types.ts'

export type Clip = keyof typeof exits
export interface Signals {
  status: SessionStatus
  offer: InterventionKind | null
  offerId: string | null
  accepted: InterventionKind | null
  writing: boolean
  speaking: boolean
  listening: boolean
  quiz: boolean
  feedback: 'correct' | 'encourage' | null
}
export const FPS = 24
export const MAX_WAIT_MS = 1500
export const FADE_MS = 200
const MINUTE_MS = 60000

export function intention(s: Signals, before?: Signals): Clip {
  if (s.status === 'ended') return 'finish'
  if (s.status === 'paused') return 'sleep'
  if (s.listening) return 'listening'
  if (s.speaking) return 'speaking'
  if (s.writing) return 'thinking'
  if (s.feedback) return s.feedback
  if (s.quiz) return 'quiz'
  if (s.offer === 'recap') return 'notice'
  if (s.offer === 'explain') return 'stuck'
  if (s.offer) return s.offer
  if (s.accepted) return s.accepted
  if (before?.status === 'paused' && s.status === 'running') return 'returning'
  if (s.status === 'running' && before && before.status !== 'running') return 'welcome'
  return 'cat'
}

// Frame scores compare the face and paws to sampled frames of the reading loop.
// Each entry contains the mean pixel difference and matching reading frame.
export function frameAt(id: Clip, seconds: number) {
  return Math.min(exits[id].length - 1, Math.max(0, Math.floor(seconds * FPS)))
}

export function readingTime(id: Clip, seconds: number) {
  return exits[id][frameAt(id, seconds)][1] / FPS
}

export function exitWait(id: Clip, seconds: number, next: Clip) {
  if (next === 'sleep' || next === 'finish' || id === 'sleep' || id === 'finish') return 0
  const frame = frameAt(id, seconds)
  if (id === 'cat') {
    if (next === 'cat') return 0
    const match = poses[next][0] as number[]
    const preferred = match.find(i => i >= frame)
    return Math.min(180, ((preferred ?? exits.cat.length) - frame) * 1000 / FPS)
  }
  if (['listening', 'speaking', 'thinking', 'quiz'].includes(id)) return 0
  const scores = exits[id]
  const remaining = (scores.length - frame) * 1000 / FPS
  if (remaining <= MAX_WAIT_MS) return remaining
  let best = frame + Math.floor((MAX_WAIT_MS - FADE_MS) * FPS / 1000)
  for (let i = best - 1; i >= frame; i--) {
    if (scores[i][0] + 0.5 < scores[best][0]) best = i
  }
  return (best - frame) * 1000 / FPS
}

const cooldownMinutes = { turn: 3, glasses: 6, scratch: 10, stretch: 15, daydream: 15, yawn: 15 }
type Idle = keyof typeof cooldownMinutes
export class IdleSchedule {
  private last: Partial<Record<Idle, number>> = {}
  private sneezed = false
  due = 0

  reset(now: number, random = Math.random) {
    this.due = now + (2 + 2 * random()) * MINUTE_MS
  }

  choose(now: number, random = Math.random): Clip | null {
    if (now < this.due) return null
    const eligible = (Object.keys(cooldownMinutes) as Idle[]).filter(id =>
      now >= (id === 'yawn' ? 20 : cooldownMinutes[id]) * MINUTE_MS &&
      now - (this.last[id] ?? 0) >= cooldownMinutes[id] * MINUTE_MS)
    if (!eligible.length) return null
    this.reset(now, random)
    if (!this.sneezed && now >= 10 * MINUTE_MS && random() < .025) {
      this.sneezed = true
      return 'sneeze'
    }
    const id = eligible[Math.floor(random() * eligible.length)]
    this.last[id] = now
    return id === 'turn' && random() < .12 ? 'sticky' : id
  }
}
