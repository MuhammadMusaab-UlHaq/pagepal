import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_APP_SETTINGS,
  getSettingsSnapshot,
  resetAppSettings,
  setSettingsAccount,
  updateAppSettings,
} from './settings.ts'

class MemoryStorage {
  private values = new Map<string, string>()
  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { localStorage: MemoryStorage }).localStorage = new MemoryStorage()
  setSettingsAccount(null)
})

describe('account settings', () => {
  it('keeps voice preferences separate by account', () => {
    setSettingsAccount('alice')
    updateAppSettings({ speechVoiceURI: 'local-voice', speechRate: 1.2 })
    setSettingsAccount('bob')
    expect(getSettingsSnapshot()).toEqual(DEFAULT_APP_SETTINGS)
    setSettingsAccount('alice')
    expect(getSettingsSnapshot()).toEqual({ speechVoiceURI: 'local-voice', speechRate: 1.2 })
  })

  it('bounds invalid stored values and resets preferences', () => {
    updateAppSettings({ speechRate: 8, speechVoiceURI: 'local-voice' })
    expect(getSettingsSnapshot().speechRate).toBe(1.2)
    resetAppSettings()
    expect(getSettingsSnapshot()).toEqual(DEFAULT_APP_SETTINGS)
  })
})
