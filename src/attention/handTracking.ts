import { HandCommands, type Features, type HandCommand } from './handCommands.ts'
import { drawHandFrame, type DebugFrame, handDebug, reportHand, resetHandDebug } from './handDiag.ts'
import { subscribeHandFrames } from './camera.ts'
import {
  HandIntent,
  POSE_GAP_MS,
  STALE_MS,
  type Hand,
  type HandAction,
  type HandState,
} from './handIntent.ts'

const LOAD_TIMEOUT_MS = 15000
const WORK_TIMEOUT_MS = 2000
const FPS_WINDOW_MS = 10000
const NORMAL_HZ = 12
const LOW_HZ = 8
const FRAME_WIDTH = 480

export type HandStatus = HandState | 'loading' | 'blocked' | 'failed' | 'pair' | 'release' | 'lag'
export interface Feedback {
  count: number
  pose: string
  progress: number
  pinch: number | null
  delay: number
  rate: number
  actualHz: number | null
}

export function trackHands(
  blocked: () => boolean,
  status: (state: HandStatus) => void,
  feedback: (frame: Feedback) => void,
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
  let nextCapture = 0
  let lastSent = -Infinity
  let lastResult = -Infinity
  let lastInput = -Infinity
  let sampleHz = NORMAL_HZ
  let baseline = 0
  let lastFeedback = -Infinity
  let recentFrames: number[] = []
  let windowStart = 0
  let fpsSum = 0
  let fpsCount = 0
  let state: HandStatus = 'loading'
  const timeout = window.setTimeout(() => fail('failed'), LOAD_TIMEOUT_MS)
  const watchdog = window.setInterval(() => {
    const now = performance.now()
    if (busy && now - lastSent > WORK_TIMEOUT_MS) fail('failed')
    else if (
      ready &&
      now - lastResult > (intent.state === 'drag' || intent.state === 'pinch' ? STALE_MS : POSE_GAP_MS) &&
      lastResult !== -Infinity
    ) {
      // A slow frame can still be in flight. Invalidating it here would starve the next result.
      intent.reset()
      gestures = new HandCommands()
      gesture({ kind: 'clear' })
      action(null)
      lastResult = -Infinity
      publish('lag')
    }
  }, 30)

  function publish(next: HandStatus) {
    if (import.meta.env.DEV && handDebug) handDebug.status = next
    if (next !== state) status(next)
    state = next
  }
  function reset(keepPreview = false) {
    if (import.meta.env.DEV && handDebug) {
      handDebug.latencyMs = handDebug.pinch = null
      handDebug.count = 0
    }
    if (!keepPreview) drawHandFrame()
    gestures = new HandCommands()
    gesture({ kind: 'clear' })
    generation++
    intent.reset()
    action(null)
    lastResult = -Infinity
    if (ready) publish('waiting')
  }
  function interrupt(event: Event) {
    const practicing =
      !!document.querySelector('.hand-practice[open]') && !document.hidden && document.hasFocus()
    lastInput =
      practicing && event.target instanceof Element && event.target.closest('.practice-grid')
        ? -Infinity
        : performance.now()
    reset(practicing)
  }
  function gated() {
    return document.hidden || !document.hasFocus() || performance.now() - lastInput < 300 || blocked()
  }
  for (const name of ['pointerdown', 'wheel', 'keydown', 'blur', 'visibilitychange', 'resize']) {
    window.addEventListener(name, interrupt, {
      capture: name !== 'blur',
      passive: true,
      signal: events.signal,
    })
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
      if (busy || at < nextCapture) return
      // Carry a small scheduling overshoot forward so a 15 Hz camera can deliver 12 Hz instead of 7.5.
      const interval = 1000 / sampleHz
      nextCapture =
        at - nextCapture >= interval ? at + interval : Math.max(nextCapture + interval, at + interval / 2)
      if (fps && baseline) {
        windowStart ||= at
        fpsSum += fps
        fpsCount++
        if (at - windowStart >= FPS_WINDOW_MS) {
          if (fpsSum / fpsCount < baseline * 0.9) {
            sampleHz = LOW_HZ
          } else if (fpsSum / fpsCount >= baseline * 0.97) sampleHz = NORMAL_HZ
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
              preview: !!document.querySelector('[data-hand-preview]'),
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
    if (typeof data === 'object' && data.frame) {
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
    if (gated()) return reset()
    const delay = performance.now() - data.at
    if (delay > STALE_MS) {
      intent.reset()
      gestures = new HandCommands()
      action(null)
      gesture({ kind: 'clear' })
      publish('lag')
      return
    }
    recentFrames = recentFrames.filter((at) => data.at - at <= 1500)
    recentFrames.push(data.at)
    lastResult = performance.now()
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
    const other = gestures.frame(data.extra, intent.state, data.at)
    if (other?.kind === 'hold') intent.finishHold()
    const pair = data.extra?.pair
    publish(
      pair
        ? 'pair'
        : !data.hand
          ? 'waiting'
          : gestures.needsRelease && intent.state === 'ready'
            ? 'release'
            : intent.state,
    )
    if (gestures.candidate || data.at - lastFeedback >= 150 || command || (other && other.kind !== 'clear')) {
      lastFeedback = data.at
      feedback({
        count: data.count,
        progress: gestures.progress,
        delay: Math.round(delay),
        rate: sampleHz,
        actualHz:
          recentFrames.length < 3
            ? null
            : Math.round((1000 * (recentFrames.length - 1)) / (data.at - recentFrames[0])),
        pinch: data.hand?.pinch ?? null,
        pose: pair
          ? pair.pinched
            ? 'Both pinched'
            : pair.released
              ? 'Both open'
              : 'Two hands'
          : (gestures.candidate ??
            (data.hand?.open ? 'Open palm' : data.hand ? 'Relaxed' : data.count ? 'Move closer' : 'No hand')),
      })
    }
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
    drawHandFrame()
    worker.terminate()
    action(null)
  }
  function fail(reason: 'failed') {
    if (events.signal.aborted) return
    stop()
    publish(reason)
  }
  return () => {
    stop()
    if (import.meta.env.DEV) resetHandDebug()
  }
}
