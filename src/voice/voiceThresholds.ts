// Every tuning number for listening to the student. Levels are the RMS of samples in -1..1.

export const SPEECH_LEVEL_RMS = 0.02    // louder than this counts as speaking; a quiet room is well under it
export const END_SILENCE_MS = 1500      // quiet this long after speaking ends the recording, as a pause between sentences is shorter
export const NO_SPEECH_GIVE_UP_MS = 8000 // nothing said this long after pressing Speak: stop, rather than listen on
export const MAX_RECORDING_MS = 30_000   // a chat question is a sentence or two; Whisper tiny takes 30 s at most in one go
export const SHORT_REPLY_MAX_MS = 6000   // "yes", "not now", "B": a few words, so a recording past this is something else
export const LEVEL_CHECK_MS = 100      // how often the loudness is read while recording
export const WHISPER_SAMPLE_RATE = 16_000 // Hz, the only rate Whisper takes
export const SILENCE_FRAME_MS = 30      // a whole recording counts as silent when no frame this long reaches SPEECH_LEVEL_RMS
