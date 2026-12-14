// What Whisper heard, made ready to use: it marks silence and noises in brackets ("[BLANK_AUDIO]", "(coughs)",
// "*music*") and starts with a space. Pure, so it can be tested without a browser.

const NOT_SPEECH = /\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g

/** The words spoken, in single spaces; '' when Whisper heard no words at all. */
export function cleanTranscript(raw: string): string {
  return raw.replace(NOT_SPEECH, ' ').replace(/\s+/g, ' ').trim()
}
