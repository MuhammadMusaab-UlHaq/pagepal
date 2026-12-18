import { useImperativeHandle, useRef, useState, type RefObject } from 'react'
import type { Feedback } from '../attention/handTracking.ts'
import type { HandCommand } from '../attention/handCommands.ts'
import type { HandAction } from '../attention/handIntent.ts'

const poseNames: Record<string, string> = {
  up: 'Thumbs up',
  down: 'Thumbs down',
  victory: 'V sign',
  point: 'Point',
  hold: 'Pinch',
}

const instructions = {
  'Drag up': 'Pinch thumb and index finger, then pull upward. Release to stop.',
  'Drag down': 'Pinch, then pull downward. The sample follows your hand.',
  'Swipe left': 'Show an open palm, then sweep left to advance.',
  'Swipe right': 'Sweep your open palm right to go back.',
  Explain: 'Hold a pinch still for half a second to preview an explanation.',
  Bookmark: 'Hold a V with your index and middle fingers. Fold the others.',
  'Thumbs up': 'Make a fist with your thumb up. Confirm a preview or accept a sample offer.',
  'Thumbs down': 'Make a fist with your thumb down to dismiss or cancel.',
  Point: 'Point with your index finger. Hold briefly, then move the dot.',
  'Pet cat': 'Point at the cat on the sample and stroke sideways across its face.',
  'Zoom in': 'Show two open hands. Pinch both, then move them apart.',
  'Zoom out': 'Start with both hands open and apart. Pinch both, then move together.',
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
  const [goal, setGoal] = useState<Name>('Drag up')
  const [seen, setSeen] = useState<Name[]>([])
  const [last, setLast] = useState('')
  const [preview, setPreview] = useState('')
  const [scale, setScale] = useState(100)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const stroke = useRef<number | null>(null)
  const [pets, setPets] = useState(0)

  function hit(name: Name, result: string = name) {
    setSeen((previous) => (previous.includes(name) ? previous : [...previous, name]))
    setLast(result)
  }
  useImperativeHandle(ref, () => ({
    feedback: setSample,
    recognize(event) {
      if ('drag' in event) return hit(event.drag > 0 ? 'Drag up' : 'Drag down')
      if ('turn' in event) return hit(event.turn > 0 ? 'Swipe left' : 'Swipe right')
      if (event.kind === 'point') {
        const clamp = (n: number) => Math.min(1, Math.max(0, (n - 0.15) / 0.7))
        const x = clamp(event.point.x),
          y = clamp(event.point.y)
        setCursor({ x, y })
        if (!seen.includes('Point')) hit('Point')
        if (x > 0.7 && y > 0.17 && y < 0.83) {
          stroke.current ??= x
          if (Math.abs(x - stroke.current) > 0.055) {
            hit('Pet cat', 'Cat petted ♥')
            setPets((n) => n + 1)
            stroke.current = x
          }
        } else {
          stroke.current = null
          hit('Point')
        }
        return
      }
      stroke.current = null
      setCursor(null)
      if (event.kind === 'clear') return
      if (event.kind === 'zoom') {
        setScale((value) => Math.max(60, Math.min(180, value + 20 * event.direction)))
        hit(event.direction > 0 ? 'Zoom in' : 'Zoom out')
      } else if (event.kind === 'hold' || event.kind === 'victory') {
        const name = event.kind === 'hold' ? 'Explain' : 'Bookmark'
        hit(name, name + ' preview')
        setPreview(name)
      } else {
        const up = event.kind === 'up'
        hit(
          up ? 'Thumbs up' : 'Thumbs down',
          (preview || 'Sample offer') + (up ? ' confirmed' : ' dismissed'),
        )
        setPreview('')
      }
    },
  }))
  function restart() {
    setCursor(null)
    stroke.current = null
    setSeen([])
    setLast('')
    setPreview('')
    setScale(100)
    setPets(0)
    setGoal('Drag up')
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
              ? sample.count + (sample.count === 1 ? ' hand · ' : ' hands · ') + (poseNames[sample.pose] ?? sample.pose)
              : 'Waiting for camera'}
          </span>
          <span title="Thumb–index gap divided by palm width · Frame delay · Measured / target rate">
            Pinch {sample?.pinch?.toFixed(2) ?? '–'} ·{' '}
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
              <div key={word} style={{ fontSize: scale + '%' }}>
                <span>0{i + 1}</span>
                {word}
              </div>
            ))}
          </div>
          <div className="practice-cat">
            <span key={pets} aria-label="Cat">
              {pets ? '😻' : '🐱'}
            </span>
            {scale}%
          </div>
          {cursor && (
            <i className="hand-cursor" style={{ left: cursor.x * 100 + '%', top: cursor.y * 100 + '%' }} />
          )}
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
          <div>
            {preview
              ? 'Open your hand, then give a thumbs-up to confirm or thumbs-down to cancel.'
              : 'Open your hand between gestures.'}
          </div>
        </div>
      </div>
    </div>
  )
}
