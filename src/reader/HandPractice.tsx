import { useImperativeHandle, useState, type RefObject } from 'react'
import type { Feedback } from '../attention/handTracking.ts'
import type { HandCommand } from '../attention/handCommands.ts'
import type { HandAction } from '../attention/handIntent.ts'

const instructions = {
  'Swipe left': 'Sweep your open palm left to advance.',
  'Swipe right': 'Sweep your open palm right to go back.',
  'Thumbs up': 'Hold your thumb up to accept a suggestion.',
  'Thumbs down': 'Hold your thumb down to dismiss a suggestion.',
}
type Name = keyof typeof instructions
const names = Object.keys(instructions) as Name[]
export interface PracticeHandle {
  feedback: (sample: Feedback) => void
  recognize: (action: HandAction | HandCommand) => void
}
export function HandPractice({
  ref,
  strip,
  label,
}: {
  ref: RefObject<PracticeHandle | null>
  strip: RefObject<HTMLDivElement | null>
  label: string
}) {
  const [sample, setSample] = useState<Feedback>()
  const [goal, setGoal] = useState<Name>('Swipe left')
  const [seen, setSeen] = useState<Name[]>([])
  const [last, setLast] = useState('')
  function hit(name: Name, result: string = name) {
    setSeen((previous) => (previous.includes(name) ? previous : [...previous, name]))
    setLast(result)
  }
  useImperativeHandle(ref, () => ({
    feedback: setSample,
    recognize(event) {
      if ('turn' in event) return hit(event.turn > 0 ? 'Swipe left' : 'Swipe right')
      if (event.kind === 'up') hit('Thumbs up', 'Suggestion accepted')
      if (event.kind === 'down') hit('Thumbs down', 'Suggestion dismissed')
    },
  }))
  function restart() {
    setSeen([])
    setLast('')
    setGoal('Swipe left')
    const node = strip.current
    if (node) node.scrollTo(0, (node.scrollHeight - node.clientHeight) / 2)
  }
  return (
    <div className="practice-grid">
      <div>
        <canvas data-hand-preview="" aria-label="Mirrored camera with hand landmarks" />
        <div className="practice-stats">
          <b role="status">{label}</b>
          <span>
            {sample
              ? sample.count + (sample.count === 1 ? ' hand · ' : ' hands · ') + sample.pose
              : 'Waiting for camera'}
          </span>
          <span title="Frame delay · Measured / target rate">
            {sample ? sample.delay + ' ms · ' + (sample.actualHz ?? '–') + '/' + sample.rate + ' Hz' : '–'}
          </span>
        </div>
        <progress
          className="practice-hold"
          aria-label="Gesture hold progress"
          value={sample?.progress ?? 0}
          max={1}
        />
        {import.meta.env.DEV && <div id="hand-debug-slot" />}
        <div className="practice-stage">
          <div className="hand-sample" ref={strip} tabIndex={0} aria-label="Practice scrolling">
            {['Dawn', 'Morning', 'Noon', 'Afternoon', 'Dusk', 'Evening', 'Midnight'].map((word, i) => (
              <div key={word}>
                <span>0{i + 1}</span>
                {word}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div>
        <div className="practice-heading">
          <b>
            {seen.length} of {names.length} detected
          </b>
          <button onClick={restart}>Reset</button>
        </div>
        <div className="practice-list">
          {names.map((name) => (
            <button key={name} type="button" aria-pressed={goal === name} onClick={() => setGoal(name)}>
              <span>{seen.includes(name) ? '✓' : '○'}</span> {name}
            </button>
          ))}
        </div>
        <p>{instructions[goal]}</p>
        <div className="practice-result" role="status">
          <b>{last || 'No gestures yet'}</b>
          <div>Relax your hand between gestures.</div>
        </div>
      </div>
    </div>
  )
}
