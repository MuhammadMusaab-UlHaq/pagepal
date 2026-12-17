import { HandCommands, type Features, type HandCommand } from './handCommands.ts'
import { drawHandFrame, type DebugFrame, handDebug, reportHand, resetHandDebug } from './handDiag.ts'
import { subscribeHandFrames } from './camera.ts'
import { HandIntent, STALE_MS, type Hand, type HandAction, type HandState } from './handIntent.ts'

const LOAD_TIMEOUT_MS = 15000
const WORK_TIMEOUT_MS = 2000
const FPS_WINDOW_MS = 10000
const NORMAL_HZ = 12
const LOW_HZ = 8
const FRAME_WIDTH = 480

export type HandStatus = HandState | 'loading' | 'blocked' | 'failed' | 'slow'

export function trackHands(
  blocked: () => boolean,
  status: (state: HandStatus) => void,
  gesture: (command: HandCommand) => void,
  action: (command: HandAction | null) => void,
) {
  if (import.meta.env.DEV) resetHandDebug('loading')
  const intent = new HandIntent()
  let gestures = new HandCommands()
  const events = new AbortController()
  let worker: Worker
  try {
    worker = new Worker(new URL('./handWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    status('failed')
    if (import.meta.env.DEV) resetHandDebug('failed')
    return () => {
      if (import.meta.env.DEV) resetHandDebug()
    }
  }
  let ready = false
  let busy = false
  let generation = 0
  let lastSent = -Infinity
  let lastResult = -Infinity
  let lastInput = -Infinity
  let sampleHz = NORMAL_HZ
  let baseline = 0
  let windowStart = 0
  let fpsSum = 0
  let fpsCount = 0
  let state: HandStatus = 'loading'
  const timeout = window.setTimeout(() => fail('failed'), LOAD_TIMEOUT_MS)
  const watchdog = window.setInterval(() => {
    const now = performance.now()
    if (busy && now - lastSent > WORK_TIMEOUT_MS) fail('failed')
    else if (ready && now - lastResult > STALE_MS && lastResult !== -Infinity) reset()
  }, 30)

  function publish(next: HandStatus) {
    if (import.meta.env.DEV && handDebug) handDebug.status = next
    if (next !== state) status(next)
    state = next
  }
  function reset() {
    if (import.meta.env.DEV && handDebug) {
      handDebug.latencyMs = handDebug.pinch = null
      handDebug.count = 0
    }
    if (import.meta.env.DEV) drawHandFrame()
    gestures = new HandCommands()
    gesture({ kind: 'clear' })
    generation++
    intent.reset()
    action(null)
    lastResult = -Infinity
    if (ready) publish('waiting')
  }
  function interrupt() {
    lastInput = performance.now()
    reset()
  }
  function gated() {
    return document.hidden || !document.hasFocus() || performance.now() - lastInput < 300 || blocked()
  }
  for (const name of ['pointerdown', 'wheel', 'keydown', 'blur', 'visibilitychange', 'resize']) {
    window.addEventListener(name, interrupt, { capture: true, passive: true, signal: events.signal })
  }

  const unsubscribe = subscribeHandFrames((video, fps) => {
    try {
      const at = performance.now()
      if (fps && (!baseline || !ready)) baseline = fps
      if (!ready) return
      if (gated()) {
        if (state !== 'blocked') {
          reset()
          publish('blocked')
        }
        windowStart = fpsSum = fpsCount = 0
        return
      }
      if (busy || at - lastSent < 1000 / sampleHz) return
      if (fps && baseline) {
        windowStart ||= at
        fpsSum += fps
        fpsCount++
        if (at - windowStart >= FPS_WINDOW_MS) {
          if (fpsSum / fpsCount < baseline * 0.9) {
            if (sampleHz === LOW_HZ) return fail('slow')
            sampleHz = LOW_HZ
          }
          windowStart = fpsSum = fpsCount = 0
        }
      }
      busy = true
      lastSent = at
      const token = generation
      createImageBitmap(video, {
        resizeWidth: FRAME_WIDTH,
        resizeHeight: Math.round((FRAME_WIDTH * video.videoHeight) / video.videoWidth),
      })
        .then((bitmap) => {
          if (events.signal.aborted || token !== generation || gated()) {
            bitmap.close()
            busy = false
            return
          }
          worker.postMessage(
            {
              bitmap,
              at,
              generation,
              preview: import.meta.env.DEV && !!document.querySelector('[data-hand-preview]'),
            },
            [bitmap],
          )
        })
        .catch(() => fail('failed'))
    } catch {
      // A hand capture error must never stop head pose or gaze.
      fail('failed')
    }
  })

  worker.onerror = () => fail('failed')
  worker.onmessage = ({
    data,
  }: MessageEvent<
    | 'failed'
    | 'ready'
    | {
        at: number
        generation: number
        hand: Hand | null
        count: number
        extra: Features | null
        frame?: DebugFrame
      }
  >) => {
    if (import.meta.env.DEV && typeof data === 'object' && data.frame) {
      if (!events.signal.aborted && data.generation === generation && !gated()) drawHandFrame(data.frame)
      data.frame.bitmap.close()
    }
    if (events.signal.aborted) return
    if (data === 'failed') return fail('failed')
    if (data === 'ready') {
      clearTimeout(timeout)
      ready = true
      publish('waiting')
      return
    }
    busy = false
    if (data.generation !== generation) return
    if (gated() || performance.now() - data.at > STALE_MS) return reset()
    lastResult = data.at
    const before = intent.state
    const command = intent.frame(data.hand, data.at)
    if (before === 'drag' && intent.state !== 'drag') action(null)
    if (import.meta.env.DEV) {
      if (handDebug && before !== 'drag' && intent.state === 'drag') {
        handDebug.movedPx = 0
        handDebug.lastAction = ''
      }
      reportHand(data.hand, data.count, performance.now() - data.at, command)
    }
    publish(intent.state)
    const other = gestures.frame(data.extra, intent.state, data.at)
    if (other) {
      if (import.meta.env.DEV && handDebug && other.kind !== 'clear') {
        handDebug.lastAction =
          other.kind === 'zoom' ? (other.direction > 0 ? 'Zoom in' : 'Zoom out') : other.kind
        handDebug.movedPx = 0
      }
      gesture(other)
    }
    if (command) action(command)
  }
  function stop() {
    events.abort()
    unsubscribe()
    clearTimeout(timeout)
    clearInterval(watchdog)
    if (import.meta.env.DEV) drawHandFrame()
    worker.terminate()
    action(null)
  }
  function fail(reason: 'failed' | 'slow') {
    if (events.signal.aborted) return
    stop()
    publish(reason)
  }
  return () => {
    stop()
    if (import.meta.env.DEV) resetHandDebug()
  }
}
