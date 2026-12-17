import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_READER_PREFS,
  getReaderPrefsSnapshot,
  resetReaderPrefs,
  setReaderPrefs,
  setReaderPrefsAccount,
} from './readerPrefs.ts'

class MemoryStorage {
  private values = new Map<string, string>()
  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
  removeItem(key: string): void {
    this.values.delete(key)
  }
  clear(): void {
    this.values.clear()
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { localStorage: MemoryStorage }).localStorage = new MemoryStorage()
  setReaderPrefsAccount(null)
})

describe('reader preferences', () => {
  it('uses defaults on empty storage', () => {
    expect(getReaderPrefsSnapshot()).toEqual(DEFAULT_READER_PREFS)
  })

  it('isolates preferences per account', () => {
    setReaderPrefsAccount('alice')
    setReaderPrefs({ ...DEFAULT_READER_PREFS, fontSize: 'lg' })

    setReaderPrefsAccount('bob')
    expect(getReaderPrefsSnapshot()).toEqual(DEFAULT_READER_PREFS)

    setReaderPrefsAccount('alice')
    expect(getReaderPrefsSnapshot().fontSize).toBe('lg')
  })

  it('falls back safely for corrupt JSON and invalid enums', () => {
    localStorage.setItem('pagepal-prefs:alice', '{bad json')
    setReaderPrefsAccount('alice')
    expect(getReaderPrefsSnapshot()).toEqual(DEFAULT_READER_PREFS)

    localStorage.setItem('pagepal-prefs:alice', JSON.stringify({
      fontFamily: 'comic-sans',
      fontSize: 'huge',
      spacing: null,
      columnWidth: 'thin',
      pageTint: 'neon',
      paragraphSpotlight: 'yes',
    }))
    setReaderPrefsAccount('alice')
    expect(getReaderPrefsSnapshot()).toEqual(DEFAULT_READER_PREFS)
  })

  it('reset restores the exact defaults', () => {
    setReaderPrefs({
      fontFamily: 'literata',
      fontSize: 'lg',
      spacing: 'wide',
      columnWidth: 'narrow',
      pageTint: 'cocoa',
      paragraphSpotlight: true,
    })
    resetReaderPrefs()
    expect(getReaderPrefsSnapshot()).toEqual(DEFAULT_READER_PREFS)
  })
})
