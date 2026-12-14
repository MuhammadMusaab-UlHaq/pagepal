import { useState } from 'react'
import { useVoiceInput } from '../voice/useVoiceInput.ts'
import { SHORT_REPLY_MAX_MS } from '../voice/voiceThresholds.ts'
import { notUnderstoodText, voiceStatusText, voiceTroubleText } from './offerText.ts'

interface VoiceReplyProps {
  kind: 'offer' | 'quiz'
  prompt: string // what to say, shown while listening
  /** Acts on what was heard; false when it wasn't an answer, and the student is told what was heard. */
  onHeard: (text: string) => boolean
}

/**
 * Answer by voice, beside the buttons that do the same. Not shown when the browser can't record or the speech
 * model isn't installed. Unclear replies do nothing but say what was heard, so the buttons are always the way out.
 */
export function VoiceReply({ kind, prompt, onHeard }: VoiceReplyProps) {
  const [notUnderstood, setNotUnderstood] = useState<string | null>(null)
  const voice = useVoiceInput((text) => {
    setNotUnderstood(onHeard(text) ? null : text)
  }, SHORT_REPLY_MAX_MS)

  if (!voice.available) return null
  return (
    <>
      <div className="offer-actions">
        {voice.status === 'idle' && (
          <button
            type="button"
            onClick={() => {
              setNotUnderstood(null)
              voice.start()
            }}
          >
            Answer by voice
          </button>
        )}
        {voice.status === 'listening' && (
          <button type="button" onClick={voice.stop}>
            Done speaking
          </button>
        )}
      </div>
      <div role="status" className="voice-status">
        {voice.status === 'listening' && <p className="buddy-writing">{prompt}</p>}
        {voice.status === 'writing' && <p className="buddy-writing">{voiceStatusText('writing')}</p>}
        {voice.status === 'idle' && voice.trouble && <p className="notice">{voiceTroubleText(voice.trouble)}</p>}
        {voice.status === 'idle' && notUnderstood !== null && <p className="notice">{notUnderstoodText(notUnderstood, kind)}</p>}
      </div>
    </>
  )
}
