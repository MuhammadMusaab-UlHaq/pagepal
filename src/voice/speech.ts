// Browser only: reads the buddy's answers aloud when the student presses Read aloud, never on its own. Only an
// on-device voice is used (see pickVoice.ts), so the text never leaves the laptop for this. One answer is read
// at a time; reading another, Stop, or its card going away stops the one before.
import { useSyncExternalStore } from 'react'
import { getSettingsSnapshot, subscribeSettings } from '../settings.ts'
import { pickVoice } from './pickVoice.ts'

export interface SpeechVoiceOption {
  voiceURI: string
  name: string
  lang: string
}

export interface SpeechSnapshot {
  canSpeak: boolean // an on-device English voice exists
  speakingKey: string | null // which answer is being read, by the key its button gave
  voices: SpeechVoiceOption[]
  voicePreferenceURI: string | null
  speechRate: number
}

let started = false
let voice: SpeechSynthesisVoice | null = null
let speakingKey: string | null = null
// Kept here as well as in Chrome's queue: Chrome can drop an utterance nothing else refers to, and then never
// says it ended.
let current: SpeechSynthesisUtterance | null = null
let availableVoices: SpeechSynthesisVoice[] = []
let snapshot: SpeechSnapshot = {
  canSpeak: false,
  speakingKey: null,
  voices: [],
  voicePreferenceURI: null,
  speechRate: 1,
}
const listeners = new Set<() => void>()

function publish() {
  const settings = getSettingsSnapshot()
  snapshot = {
    canSpeak: voice !== null,
    speakingKey,
    voices: availableVoices.map(({ voiceURI, name, lang }) => ({ voiceURI, name, lang })),
    voicePreferenceURI: settings.speechVoiceURI,
    speechRate: settings.speechRate,
  }
  for (const listener of listeners) listener()
}

// Chrome lists its voices only after a moment, and says so with voiceschanged.
function start() {
  if (started || typeof window === 'undefined' || !('speechSynthesis' in window)) return
  started = true
  const refresh = () => {
    availableVoices = window.speechSynthesis
      .getVoices()
      .filter((candidate) => candidate.localService && candidate.lang.toLowerCase().startsWith('en'))
    const preference = getSettingsSnapshot().speechVoiceURI
    voice =
      availableVoices.find((candidate) => preference !== null && candidate.voiceURI === preference) ??
      pickVoice(availableVoices, navigator.language)
    publish()
  }
  subscribeSettings(refresh)
  window.speechSynthesis.addEventListener('voiceschanged', refresh)
  refresh()
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): SpeechSnapshot {
  return snapshot
}

export function useSpeech(): SpeechSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot)
}

/** Reads `text` aloud, stopping whatever was being read. `key` names it, so its button can show Stop. */
export function speak(key: string, text: string, onComplete?: () => void): void {
  if (!voice) return
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.voice = voice
  utterance.lang = voice.lang
  utterance.rate = getSettingsSnapshot().speechRate
  // cancel() ends the one before with an error too; only the current one may clear the state.
  const finished = () => {
    if (current !== utterance) return
    current = null
    speakingKey = null
    publish()
  }
  utterance.addEventListener('end', () => {
    if (current !== utterance) return
    finished()
    onComplete?.()
  })
  utterance.addEventListener('error', finished)
  current = utterance
  speakingKey = key
  publish()
  window.speechSynthesis.speak(utterance)
}

/** Stops reading: anything, or only the answer named `key` if that's the one being read. */
export function stopSpeaking(key?: string): void {
  if (speakingKey === null || (key !== undefined && key !== speakingKey)) return
  current = null
  speakingKey = null
  window.speechSynthesis.cancel()
  publish()
}
