import { describe, expect, it } from 'vitest'
import { endOfSpeech, isSilent, rms } from './endOfSpeech.ts'
import { END_SILENCE_MS, NO_SPEECH_GIVE_UP_MS, SPEECH_LEVEL_RMS, WHISPER_SAMPLE_RATE } from './voiceThresholds.ts'

const LOUD = SPEECH_LEVEL_RMS * 3
const QUIET = SPEECH_LEVEL_RMS / 4

describe('endOfSpeech', () => {
  it('keeps listening through a short pause, and ends after a long one', () => {
    const watch = endOfSpeech(0)
    expect(watch.update(LOUD, 500)).toBe('listening')
    expect(watch.update(QUIET, 500 + END_SILENCE_MS - 100)).toBe('listening')
    expect(watch.update(LOUD, 500 + END_SILENCE_MS)).toBe('listening') // spoke again: the pause starts over
    expect(watch.update(QUIET, 500 + 2 * END_SILENCE_MS - 1)).toBe('listening')
    expect(watch.update(QUIET, 500 + 2 * END_SILENCE_MS)).toBe('ended')
  })

  it('waits for the student to start, then gives up if nothing is said', () => {
    const watch = endOfSpeech(1000)
    expect(watch.update(QUIET, 1000 + END_SILENCE_MS * 2)).toBe('listening')
    expect(watch.update(QUIET, 1000 + NO_SPEECH_GIVE_UP_MS)).toBe('noSpeech')
  })
})

describe('isSilent', () => {
  function tone(seconds: number, amplitude: number): Float32Array {
    const samples = new Float32Array(Math.round(seconds * WHISPER_SAMPLE_RATE))
    for (let i = 0; i < samples.length; i++) samples[i] = amplitude * Math.sin(i / 5)
    return samples
  }

  it('measures loudness', () => {
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5)
    expect(rms(new Float32Array())).toBe(0)
  })

  it('finds a quiet recording silent, and one with any speech in it not', () => {
    expect(isSilent(tone(2, 0.005))).toBe(true)
    expect(isSilent(new Float32Array())).toBe(true)
    const mostlyQuiet = tone(2, 0.005)
    mostlyQuiet.set(tone(0.2, 0.3), WHISPER_SAMPLE_RATE) // a short word in the middle
    expect(isSilent(mostlyQuiet)).toBe(false)
  })
})
