// Browser only: speech to text with Whisper, run in a Web Worker in this browser. The recording goes to the
// worker and nowhere else: not to Groq, not to Google, not even to the PagePal server on this laptop. The model
// itself comes from that server (npm run get-voice-model puts it there), so nothing is fetched from the internet.

export const WHISPER_MODEL = 'whisper-tiny.en'
export const WHISPER_MODELS_PATH = '/whisper/models/'

/** Main thread → worker. `load` starts loading the model early, so the first answer comes sooner. */
export type WhisperRequest = { type: 'load' } | { type: 'transcribe'; id: number; audio: Float32Array }

/** Worker → main thread. */
export type WhisperReply = { id: number; text: string } | { id: number; failed: true }

let installed: Promise<boolean> | null = null
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, { resolve: (text: string) => void; reject: (error: Error) => void }>()

/**
 * Whether npm run get-voice-model has been run. Asked once per page load; until it says yes, the mic buttons
 * don't show.
 */
export function speechModelInstalled(): Promise<boolean> {
  installed ??= fetch(`${WHISPER_MODELS_PATH}${WHISPER_MODEL}/config.json`, { method: 'HEAD' }).then(
    (response) => response.ok,
    () => false,
  )
  return installed
}

function getWorker(): Worker {
  if (worker) return worker
  const started = new Worker(new URL('./whisperWorker.ts', import.meta.url), { type: 'module' })
  started.addEventListener('message', (event: MessageEvent<WhisperReply>) => {
    const reply = event.data
    const waiting = pending.get(reply.id)
    if (!waiting) return // given up on: aborted
    pending.delete(reply.id)
    if ('failed' in reply) waiting.reject(new Error('Speech to text failed'))
    else waiting.resolve(reply.text)
  })
  // The worker itself broke (it couldn't load, say). Everyone waiting is told, and the next call starts afresh.
  started.addEventListener('error', () => {
    for (const waiting of pending.values()) waiting.reject(new Error('Speech to text stopped working'))
    pending.clear()
    started.terminate()
    if (worker === started) worker = null
  })
  worker = started
  return started
}

/** Starts loading the model, as when the mic is first pressed, so it's ready by the time the student stops talking. */
export function warmUpSpeech(): void {
  const request: WhisperRequest = { type: 'load' }
  getWorker().postMessage(request)
}

/**
 * The raw text Whisper hears in `audio` (16 kHz mono samples); see cleanTranscript() for using it. The worker
 * can't stop halfway, so aborting only stops waiting for its answer. The samples are handed over, not copied.
 */
export function transcribe(audio: Float32Array, signal: AbortSignal): Promise<string> {
  if (signal.aborted) return Promise.reject(signal.reason)
  const id = nextId++
  return new Promise<string>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    signal.addEventListener(
      'abort',
      () => {
        if (pending.delete(id)) reject(signal.reason)
      },
      { once: true },
    )
    const request: WhisperRequest = { type: 'transcribe', id, audio }
    getWorker().postMessage(request, [audio.buffer])
  })
}
