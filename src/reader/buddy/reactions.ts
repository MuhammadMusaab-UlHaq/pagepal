import { createContext } from 'react'
import type { VoiceStatus } from '../../voice/useVoiceInput.ts'

export const BuddyReactions = createContext<{
  voice: (status: VoiceStatus) => void
  answer: (correct: boolean | null) => void
} | null>(null)
