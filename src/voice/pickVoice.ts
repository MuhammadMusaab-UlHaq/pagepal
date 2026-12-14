// Which of the browser's voices reads the buddy's answers aloud. Only a voice that runs on this laptop
// (localService) may be used: Chrome's "Google …" voices send the text to Google to turn it into speech, and the
// buddy's answers stay off the network apart from Groq.

/** The parts of a SpeechSynthesisVoice this needs, so it can be tested without a browser. */
export interface VoiceInfo {
  lang: string
  localService: boolean
  default: boolean
}

/**
 * An on-device English voice: the browser's default if it is one, else the first in the user's own English
 * (`preferredLang`, e.g. en-GB), else any English one. Null when there is none, and then nothing is read aloud.
 */
export function pickVoice<V extends VoiceInfo>(voices: readonly V[], preferredLang: string): V | null {
  const local = voices.filter((voice) => voice.localService && isEnglish(voice.lang))
  return (
    local.find((voice) => voice.default) ??
    local.find((voice) => sameLang(voice.lang, preferredLang)) ??
    local[0] ??
    null
  )
}

function isEnglish(lang: string): boolean {
  return lang.toLowerCase().startsWith('en')
}

// Chrome on Windows reports "en-GB", other places "en_GB".
function sameLang(a: string, b: string): boolean {
  return a.replace('_', '-').toLowerCase() === b.replace('_', '-').toLowerCase()
}
