import { useSyncExternalStore } from 'react'

export type ReaderFontFamily = 'lexend' | 'atkinson' | 'literata'
export type ReaderFontSize = 'sm' | 'md' | 'lg'
export type ReaderSpacing = 'cozy' | 'airy' | 'wide'
export type ReaderColumnWidth = 'narrow' | 'standard' | 'wide'
export type ReaderPageTint = 'theme' | 'oat' | 'ivory' | 'cocoa'

export interface ReaderPrefs {
  fontFamily: ReaderFontFamily
  fontSize: ReaderFontSize
  spacing: ReaderSpacing
  columnWidth: ReaderColumnWidth
  pageTint: ReaderPageTint
  paragraphSpotlight: boolean
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  fontFamily: 'lexend',
  fontSize: 'md',
  spacing: 'airy',
  columnWidth: 'standard',
  pageTint: 'theme',
  paragraphSpotlight: false,
}

let account: string | null = null
let snapshot = readPrefs()
const listeners = new Set<() => void>()

function storageKey(): string {
  return `pagepal-prefs:${account ?? 'guest'}`
}

function allowed<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  return typeof value === 'string' && values.includes(value as T) ? (value as T) : fallback
}

function readPrefs(): ReaderPrefs {
  let raw: unknown = null
  try {
    raw = typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem(storageKey()) ?? 'null')
  } catch {
    raw = null
  }
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_READER_PREFS }
  const value = raw as Record<string, unknown>
  return {
    fontFamily: allowed(value.fontFamily, ['lexend', 'atkinson', 'literata'], DEFAULT_READER_PREFS.fontFamily),
    fontSize: allowed(value.fontSize, ['sm', 'md', 'lg'], DEFAULT_READER_PREFS.fontSize),
    spacing: allowed(value.spacing, ['cozy', 'airy', 'wide'], DEFAULT_READER_PREFS.spacing),
    columnWidth: allowed(value.columnWidth, ['narrow', 'standard', 'wide'], DEFAULT_READER_PREFS.columnWidth),
    pageTint: allowed(value.pageTint, ['theme', 'oat', 'ivory', 'cocoa'], DEFAULT_READER_PREFS.pageTint),
    paragraphSpotlight: typeof value.paragraphSpotlight === 'boolean'
      ? value.paragraphSpotlight
      : DEFAULT_READER_PREFS.paragraphSpotlight,
  }
}

function publish(): void {
  snapshot = readPrefs()
  listeners.forEach((listener) => listener())
}

export function setReaderPrefsAccount(username: string | null): void {
  account = username
  publish()
}

export function getReaderPrefsSnapshot(): ReaderPrefs {
  return snapshot
}

export function subscribeReaderPrefs(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useReaderPrefs(): ReaderPrefs {
  return useSyncExternalStore(subscribeReaderPrefs, getReaderPrefsSnapshot, getReaderPrefsSnapshot)
}

export function setReaderPrefs(prefs: ReaderPrefs): void {
  const next = readPrefs()
  const merged: ReaderPrefs = {
    fontFamily: allowed(prefs.fontFamily, ['lexend', 'atkinson', 'literata'], next.fontFamily),
    fontSize: allowed(prefs.fontSize, ['sm', 'md', 'lg'], next.fontSize),
    spacing: allowed(prefs.spacing, ['cozy', 'airy', 'wide'], next.spacing),
    columnWidth: allowed(prefs.columnWidth, ['narrow', 'standard', 'wide'], next.columnWidth),
    pageTint: allowed(prefs.pageTint, ['theme', 'oat', 'ivory', 'cocoa'], next.pageTint),
    paragraphSpotlight: typeof prefs.paragraphSpotlight === 'boolean' ? prefs.paragraphSpotlight : next.paragraphSpotlight,
  }
  try {
    localStorage.setItem(storageKey(), JSON.stringify(merged))
  } catch {
    // The in-memory snapshot still updates on browsers that block storage.
  }
  snapshot = merged
  listeners.forEach((listener) => listener())
}

export function updateReaderPrefs(patch: Partial<ReaderPrefs>): void {
  setReaderPrefs({ ...snapshot, ...patch })
}

export function resetReaderPrefs(): void {
  setReaderPrefs({ ...DEFAULT_READER_PREFS })
}
