// When to stop listening, from how loud the microphone is: after the student has spoken and then gone quiet, or
// when they say nothing at all. Pure, and given the time, so it can be tested without a microphone.
import { END_SILENCE_MS, NO_SPEECH_GIVE_UP_MS, SILENCE_FRAME_MS, SPEECH_LEVEL_RMS, WHISPER_SAMPLE_RATE } from './voiceThresholds.ts'

export type ListenState = 'listening' | 'ended' | 'noSpeech'

export interface EndOfSpeech {
  /** The loudness now (RMS) at `now` (ms): still listening, ended after speech, or nothing was said. */
  update(level: number, now: number): ListenState
}

export function endOfSpeech(startedAt: number): EndOfSpeech {
  let spoke = false
  let quietSince = startedAt
  return {
    update(level, now) {
      if (level >= SPEECH_LEVEL_RMS) {
        spoke = true
        quietSince = now
        return 'listening'
      }
      if (!spoke) return now - startedAt >= NO_SPEECH_GIVE_UP_MS ? 'noSpeech' : 'listening'
      return now - quietSince >= END_SILENCE_MS ? 'ended' : 'listening'
    },
  }
}

/** The RMS loudness of some samples (-1..1); 0 for none. */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (const sample of samples) sum += sample * sample
  return Math.sqrt(sum / samples.length)
}

/**
 * True when no stretch of a 16 kHz recording is loud enough to be speech. Whisper writes words even for
 * silence ("you", "Thank you."), so a silent recording is never sent to it.
 */
export function isSilent(samples: Float32Array): boolean {
  const frame = Math.round((SILENCE_FRAME_MS / 1000) * WHISPER_SAMPLE_RATE)
  for (let start = 0; start < samples.length; start += frame) {
    if (rms(samples.subarray(start, start + frame)) >= SPEECH_LEVEL_RMS) return false
  }
  return true
}
