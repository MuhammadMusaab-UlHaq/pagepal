// Browser only (Web Worker): runs Whisper on a recording, in this browser, so the page never freezes while it
// works. Everything it loads comes from the PagePal server on this laptop; remote models are switched off, and
// the ONNX runtime is pointed at local copies, as Transformers.js would otherwise fetch it from jsDelivr.
import { env, pipeline } from '@huggingface/transformers'
import { WHISPER_MODEL, WHISPER_MODELS_PATH, type WhisperReply, type WhisperRequest } from './whisper.ts'

env.allowRemoteModels = false
env.allowLocalModels = true
env.localModelPath = WHISPER_MODELS_PATH
const wasm = env.backends.onnx.wasm
if (!wasm) throw new Error("Transformers.js has no wasm backend here, so Whisper can't run")
wasm.wasmPaths = {
  mjs: '/whisper/ort/ort-wasm-simd-threaded.asyncify.mjs',
  wasm: '/whisper/ort/ort-wasm-simd-threaded.asyncify.wasm',
}

type Transcriber = (audio: Float32Array) => Promise<{ text: string } | { text: string }[]>

let loading: Promise<Transcriber> | null = null

// q8: the quantized files npm run get-voice-model downloads. wasm, not WebGPU: it works in every browser, and a
// short question takes well under a second on a laptop CPU.
function load(): Promise<Transcriber> {
  loading ??= pipeline('automatic-speech-recognition', WHISPER_MODEL, { dtype: 'q8', device: 'wasm' }).then(
    (asr) => (audio: Float32Array) => asr(audio) as Promise<{ text: string } | { text: string }[]>,
    (error: unknown) => {
      loading = null // so the next press tries again
      throw error
    },
  )
  return loading
}

function reply(message: WhisperReply) {
  self.postMessage(message)
}

self.addEventListener('message', (event: MessageEvent<WhisperRequest>) => {
  const request = event.data
  if (request.type === 'load') {
    load().catch(() => {}) // a transcribe request will say it failed
    return
  }
  load()
    .then((transcriber) => transcriber(request.audio))
    .then(
      (output) => reply({ id: request.id, text: Array.isArray(output) ? output.map((part) => part.text).join(' ') : output.text }),
      () => reply({ id: request.id, failed: true }), // never the audio or the error text: the page has no use for them
    )
})
