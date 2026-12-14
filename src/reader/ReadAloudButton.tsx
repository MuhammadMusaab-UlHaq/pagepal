import { useEffect } from 'react'
import { speak, stopSpeaking, useSpeech } from '../voice/speech.ts'

interface ReadAloudButtonProps {
  speechKey: string // names this answer, so only its own button shows Stop
  text: string
}

/**
 * Read aloud, then Stop reading while it speaks. Not shown when the browser has no on-device voice. A new
 * answer, or the card going away, stops the reading.
 */
export function ReadAloudButton({ speechKey, text }: ReadAloudButtonProps) {
  const { canSpeak, speakingKey } = useSpeech()
  useEffect(() => () => stopSpeaking(speechKey), [speechKey, text])
  if (!canSpeak) return null
  const speaking = speakingKey === speechKey
  return (
    <button type="button" onClick={() => (speaking ? stopSpeaking(speechKey) : speak(speechKey, text))}>
      {speaking ? 'Stop reading' : 'Read aloud'}
    </button>
  )
}
