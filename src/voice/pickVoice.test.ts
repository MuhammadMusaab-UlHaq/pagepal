import { describe, expect, it } from 'vitest'
import { pickVoice, type VoiceInfo } from './pickVoice.ts'

function voice(name: string, lang: string, localService: boolean, isDefault = false): VoiceInfo & { name: string } {
  return { name, lang, localService, default: isDefault }
}

describe('pickVoice', () => {
  it('never picks a voice that sends the text away, even the default', () => {
    const voices = [voice('Google US English', 'en-US', false, true), voice('Microsoft Zira', 'en-US', true)]
    expect(pickVoice(voices, 'en-US')?.name).toBe('Microsoft Zira')
  })

  it("takes the browser's default when it is on-device", () => {
    const voices = [voice('Microsoft Zira', 'en-US', true), voice('Microsoft Hazel', 'en-GB', true, true)]
    expect(pickVoice(voices, 'en-US')?.name).toBe('Microsoft Hazel')
  })

  it("prefers the student's own English, however it is written", () => {
    const voices = [voice('Zira', 'en-US', true), voice('Hazel', 'en_GB', true)]
    expect(pickVoice(voices, 'en-GB')?.name).toBe('Hazel')
  })

  it('reads English answers in an English voice only', () => {
    const voices = [voice('Hedda', 'de-DE', true, true), voice('Zira', 'en-US', true)]
    expect(pickVoice(voices, 'de-DE')?.name).toBe('Zira')
  })

  it('is null with no on-device English voice', () => {
    expect(pickVoice([voice('Google UK English', 'en-GB', false), voice('Hedda', 'de-DE', true)], 'en-GB')).toBeNull()
    expect(pickVoice([], 'en-US')).toBeNull()
  })
})
