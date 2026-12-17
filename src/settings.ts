import { useSyncExternalStore } from 'react'

export interface AppSettings {
  speechVoiceURI: string | null
  speechRate: number
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  speechVoiceURI: null,
  speechRate: 1,
}

const STORAGE_PREFIX = 'pagepal-settings:'

let account: string | null = null
let snapshot = readSettings()
const listeners = new Set<() => void>()

function storageKey(): string {
  return `${STORAGE_PREFIX}${account ?? 'guest'}`
}

function readSettings(): AppSettings {
  let raw: unknown = null
  try {
    raw = typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem(storageKey()) ?? 'null')
  } catch {
    raw = null
  }
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_APP_SETTINGS }
  const value = raw as Record<string, unknown>
  return {
    speechVoiceURI:
      typeof value.speechVoiceURI === 'string' && value.speechVoiceURI.length <= 512 ? value.speechVoiceURI : null,
    speechRate:
      typeof value.speechRate === 'number' && Number.isFinite(value.speechRate)
        ? Math.round(Math.max(0.8, Math.min(1.2, value.speechRate)) * 10) / 10
        : DEFAULT_APP_SETTINGS.speechRate,
  }
}

function publish(): void {
  snapshot = readSettings()
  listeners.forEach((listener) => listener())
}

export function setSettingsAccount(username: string | null): void {
  account = username
  publish()
}

export function getSettingsSnapshot(): AppSettings {
  return snapshot
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAppSettings(): AppSettings {
  return useSyncExternalStore(subscribeSettings, getSettingsSnapshot, getSettingsSnapshot)
}

export function updateAppSettings(patch: Partial<AppSettings>): void {
  const current = readSettings()
  const voiceURI =
    patch.speechVoiceURI === undefined
      ? current.speechVoiceURI
      : typeof patch.speechVoiceURI === 'string' && patch.speechVoiceURI.length <= 512
        ? patch.speechVoiceURI
        : patch.speechVoiceURI === null
          ? null
          : current.speechVoiceURI
  const speechRate =
    patch.speechRate === undefined || !Number.isFinite(patch.speechRate)
      ? current.speechRate
      : Math.round(Math.max(0.8, Math.min(1.2, patch.speechRate)) * 10) / 10
  const next = { speechVoiceURI: voiceURI, speechRate }
  try {
    localStorage.setItem(storageKey(), JSON.stringify(next))
  } catch {
    // Keep the in-memory setting when browser storage is unavailable.
  }
  snapshot = next
  listeners.forEach((listener) => listener())
}

export function resetAppSettings(): void {
  updateAppSettings(DEFAULT_APP_SETTINGS)
}
