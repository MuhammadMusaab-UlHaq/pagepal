import { useContext, useEffect } from 'react'
import { BuddyReactions } from './buddy/reactions.ts'
import type { VoiceStatus } from '../voice/useVoiceInput.ts'

interface MicButtonProps {
  status: VoiceStatus
  level: number
  idleLabel: 'Speak' | 'Answer by voice'
  onStart: () => void
  onStop: () => void
}

export function MicButton({ status, level, idleLabel, onStart, onStop }: MicButtonProps) {
  const reactions = useContext(BuddyReactions)
  useEffect(() => {
    if (status === 'idle') return
    reactions?.voice(status)
    return () => reactions?.voice('idle')
  }, [reactions, status])
  const writing = status === 'writing'
  const listening = status === 'listening'
  return (
    <>
      <button
        type="button"
        className="mic-button"
        aria-disabled={writing || undefined}
        onClick={() => {
          if (writing) return
          if (listening) onStop()
          else onStart()
        }}
      >
        {writing ? 'Writing down what you said…' : listening ? 'Done speaking' : idleLabel}
      </button>
      {listening && (
        <div className="mic-level-row">
          <span className="mic-level-label">Mic level</span>
          <div
            className="mic-level-meter"
            role="meter"
            aria-label="Microphone level"
            aria-valuemin={0}
            aria-valuemax={5}
            aria-valuenow={level}
          >
            {Array.from({ length: 5 }, (_, index) => (
              <span key={index} className={index < level ? 'mic-level-step active' : 'mic-level-step'} />
            ))}
          </div>
          <span className="visually-hidden">{level} of 5</span>
        </div>
      )}
    </>
  )
}
