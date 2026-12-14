import { describe, expect, it } from 'vitest'
import { cleanTranscript } from './transcript.ts'

describe('cleanTranscript', () => {
  it('trims the space Whisper starts with', () => {
    expect(cleanTranscript(' What does the context layer do?')).toBe('What does the context layer do?')
  })

  it('drops what Whisper marks as silence or noise', () => {
    expect(cleanTranscript('[BLANK_AUDIO]')).toBe('')
    expect(cleanTranscript(' (coughs) Yes, please. *music*')).toBe('Yes, please.')
    expect(cleanTranscript(' [inaudible]  not   now ')).toBe('not now')
  })
})
