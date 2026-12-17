import { describe, expect, it } from 'vitest'
import { buddyDockBadgeText } from './buddyDock.ts'

describe('buddyDockBadgeText', () => {
  it('only shows a badge for an open offer while collapsed', () => {
    expect(buddyDockBadgeText(true, true)).toBe('Suggestion waiting')
    expect(buddyDockBadgeText(true, false)).toBeNull()
    expect(buddyDockBadgeText(false, true)).toBeNull()
  })
})
