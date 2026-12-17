// Browser only: Speak → listen → write down, for any place the student can answer by voice. Shown only when the
// browser can record and npm run get-voice-model has been run. The audio stays in this browser (recorder.ts,
// whisper.ts); only the words come back, to the caller, who decides what to do with them.
import { useEffect, useRef, useState } from 'react'
import { canRecord, startRecording, type Recording } from './recorder.ts'
import { microphoneLevelFromRms } from './microphoneLevel.ts'
import { stopSpeaking } from './speech.ts'
import { cleanTranscript } from './transcript.ts'
import { speechModelInstalled, transcribe, warmUpSpeech } from './whisper.ts'

export type VoiceStatus = 'idle' | 'listening' | 'writing'

/** Why nothing came of a press of Speak. */
export type VoiceTrouble = 'blocked' | 'noMic' | 'silent' | 'failed'

export interface VoiceInput {
  available: boolean // the Speak button shows only when this is true
  status: VoiceStatus
  trouble: VoiceTrouble | null // until the next press of Speak
  level: number
  start: () => void
  stop: () => void // Done speaking: use what was said so far
  cancel: () => void // throw it away, as when the question is sent another way
}

export function useVoiceInput(onText: (text: string) => void, maxMs?: number): VoiceInput {
  const [available, setAvailable] = useState(false)
  const [status, setStatus] = useState<VoiceStatus>('idle')
  const [trouble, setTrouble] = useState<VoiceTrouble | null>(null)
  const [level, setLevel] = useState(0)
  const levelRef = useRef(0)
  const run = useRef<{ abort: AbortController; recording: Recording | null } | null>(null)
  const onTextRef = useRef(onText)
  useEffect(() => {
    onTextRef.current = onText
  })

  useEffect(() => {
    if (!canRecord()) return
    let live = true
    void speechModelInstalled().then((installed) => {
      if (live) setAvailable(installed)
    })
    return () => {
      live = false
    }
  }, [])

  // Leaving the page part that listens stops the microphone and drops whatever was being written down.
  useEffect(() => () => stopRun(run.current, true), [])

  async function start() {
    if (run.current) return
    const current = { abort: new AbortController(), recording: null as Recording | null }
    run.current = current
    const { signal } = current.abort
    setTrouble(null)
    levelRef.current = 0
    setLevel(0)
    setStatus('listening')
    stopSpeaking() // or the microphone would hear the buddy reading aloud
    warmUpSpeech() // the model loads while the student talks
    const end = (problem: VoiceTrouble | null) => {
      if (run.current !== current) return
      run.current = null
      levelRef.current = 0
      setLevel(0)
      setStatus('idle')
      setTrouble(problem)
    }
    try {
      current.recording = await startRecording(maxMs, (rms) => {
        const nextLevel = microphoneLevelFromRms(rms)
        if (nextLevel === levelRef.current) return
        levelRef.current = nextLevel
        setLevel(nextLevel)
      })
    } catch (error) {
      end(micTrouble(error))
      return
    }
    if (signal.aborted) {
      current.recording.cancel()
      return
    }
    try {
      const recorded = await current.recording.done
      if (signal.aborted || recorded === 'cancelled') return
      if (recorded === 'silent') return end('silent')
      levelRef.current = 0
      setLevel(0)
      setStatus('writing')
      const text = cleanTranscript(await transcribe(recorded, signal))
      if (signal.aborted) return
      if (!text) return end('silent')
      end(null)
      onTextRef.current(text)
    } catch {
      if (!signal.aborted) end('failed')
    }
  }

  function cancel() {
    stopRun(run.current, true)
    run.current = null
    levelRef.current = 0
    setLevel(0)
    setStatus('idle')
  }

  return {
    available,
    status,
    trouble,
    level,
    start: () => void start(),
    stop: () => stopRun(run.current, false),
    cancel,
  }
}

function stopRun(current: { abort: AbortController; recording: Recording | null } | null, drop: boolean) {
  if (!current) return
  if (drop) {
    current.abort.abort()
    current.recording?.cancel()
  } else {
    current.recording?.stop()
  }
}

function micTrouble(error: unknown): VoiceTrouble {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'noMic'
  return 'failed'
}
