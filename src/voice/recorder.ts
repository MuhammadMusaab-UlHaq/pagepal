// Browser only: records one short answer or question from the microphone, in memory, and gives it back as
// 16 kHz mono samples for Whisper. Nothing is saved or sent. The microphone is released as soon as it stops, so
// the browser's mic indicator goes off.
//
// MediaRecorder, then decode and resample, rather than capturing at 16 kHz directly: Firefox refuses to connect a
// microphone to an AudioContext at another rate than its own, and this way works in every browser.
import { endOfSpeech, isSilent, rms } from './endOfSpeech.ts'
import { LEVEL_CHECK_MS, MAX_RECORDING_MS, WHISPER_SAMPLE_RATE } from './voiceThresholds.ts'

/** Why a recording gave nothing: the student said nothing, or stopped it themselves before it was used. */
export type NoRecording = 'silent' | 'cancelled'

export interface Recording {
  /** Stops listening and uses what was said, as Done speaking does. */
  stop(): void
  /** Stops listening and throws it away. */
  cancel(): void
  /** The samples, or why there are none. Rejects when the microphone or decoding failed. */
  done: Promise<Float32Array | NoRecording>
}

export function canRecord(): boolean {
  return typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in window
}

/**
 * Asks for the microphone and starts recording. Rejects with the browser's DOMException when the microphone is
 * blocked (NotAllowedError) or missing (NotFoundError). Stops by itself once the student has spoken and gone
 * quiet, when nothing is said, or after MAX_RECORDING_MS.
 */
export async function startRecording(
  maxMs: number = MAX_RECORDING_MS,
  onLevel?: (rms: number) => void,
): Promise<Recording> {
  // Made before the first await, while the press still counts as the student's: browsers only let a page start
  // audio from a click.
  const audio = new AudioContext()
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
  } catch (error) {
    void audio.close()
    throw error
  }
  void audio.resume()

  const recorder = new MediaRecorder(stream)
  const chunks: Blob[] = []
  recorder.addEventListener('dataavailable', (event) => {
    if (event.data.size > 0) chunks.push(event.data)
  })

  // Loudness, for stopping by itself.
  const analyser = audio.createAnalyser()
  analyser.fftSize = 2048
  audio.createMediaStreamSource(stream).connect(analyser)
  const levels = new Float32Array(analyser.fftSize)
  const watch = endOfSpeech(performance.now())
  let cancelled = false
  let quiet = false

  function finish() {
    clearInterval(levelTimer)
    clearTimeout(maxTimer)
    if (recorder.state !== 'inactive') recorder.stop()
    for (const track of stream.getTracks()) track.stop()
  }

  const levelTimer = setInterval(() => {
    analyser.getFloatTimeDomainData(levels)
    const level = rms(levels)
    onLevel?.(level)
    const state = watch.update(level, performance.now())
    if (state === 'noSpeech') quiet = true
    if (state !== 'listening') finish()
  }, LEVEL_CHECK_MS)
  const maxTimer = setTimeout(finish, maxMs)

  const stopped = new Promise<void>((resolve) => recorder.addEventListener('stop', () => resolve(), { once: true }))
  recorder.start()

  const done = (async (): Promise<Float32Array | NoRecording> => {
    try {
      await stopped
      if (cancelled) return 'cancelled'
      if (quiet || chunks.length === 0) return 'silent'
      const samples = await toWhisperSamples(new Blob(chunks, { type: recorder.mimeType }), audio)
      return isSilent(samples) ? 'silent' : samples
    } finally {
      void audio.close()
    }
  })()

  return {
    stop: finish,
    cancel() {
      cancelled = true
      finish()
    },
    done,
  }
}

/** Decodes the recording and mixes it down to one channel at 16 kHz. */
async function toWhisperSamples(recording: Blob, audio: AudioContext): Promise<Float32Array> {
  const decoded = await audio.decodeAudioData(await recording.arrayBuffer())
  const length = Math.max(1, Math.ceil(decoded.duration * WHISPER_SAMPLE_RATE))
  const offline = new OfflineAudioContext(1, length, WHISPER_SAMPLE_RATE)
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start()
  // A copy: the samples are handed over to the Whisper worker, and an AudioBuffer's own can't be.
  return (await offline.startRendering()).getChannelData(0).slice()
}
