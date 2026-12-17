import { describe, expect, it } from 'vitest'
import { isReaderShortcutAllowed } from './readerShortcuts.ts'

describe('isReaderShortcutAllowed', () => {
  it('allows bare keys from the reader area', () => {
    expect(isReaderShortcutAllowed({})).toBe(true)
    expect(isReaderShortcutAllowed({ target: { tagName: 'DIV' } })).toBe(true)
  })

  it('ignores modified and repeated keys', () => {
    expect(isReaderShortcutAllowed({ ctrlKey: true })).toBe(false)
    expect(isReaderShortcutAllowed({ metaKey: true })).toBe(false)
    expect(isReaderShortcutAllowed({ altKey: true })).toBe(false)
    expect(isReaderShortcutAllowed({ repeat: true })).toBe(false)
  })

  it('ignores typing controls and editable content', () => {
    for (const tagName of ['input', 'textarea', 'select']) {
      expect(isReaderShortcutAllowed({ target: { tagName } })).toBe(false)
    }
    expect(isReaderShortcutAllowed({ target: { isContentEditable: true } })).toBe(false)
    expect(isReaderShortcutAllowed({ target: { contentEditable: 'true' } })).toBe(false)
  })
})
