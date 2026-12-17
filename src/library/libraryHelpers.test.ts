import { describe, expect, it } from 'vitest'
import type { DocSummary } from '../types.ts'
import { computeReadingProgress, filterAndSortDocs, formatRelativeTime } from './libraryHelpers.ts'

function at(year: number, month: number, day: number, hour = 12): number {
  return new Date(year, month, day, hour).getTime()
}

function doc(id: string, name: string, addedAt: number, lastReadAt: number | null = null): DocSummary {
  return { id, name, addedAt, lastReadAt, currentPage: null, pageCount: 10, sectionCount: 1, paragraphCount: 1, hasThumbnail: false }
}

describe('formatRelativeTime', () => {
  it('uses the null, clock-skew and minute ladders', () => {
    const now = at(2026, 0, 15)
    expect(formatRelativeTime(null, now, 'en-US')).toBe('Not started yet')
    expect(formatRelativeTime(now - 30_000, now, 'en-US')).toBe('Just now')
    expect(formatRelativeTime(now + 30_000, now, 'en-US')).toBe('Just now')
    expect(formatRelativeTime(now - 60_000, now, 'en-US')).toBe('1 minute ago')
    expect(formatRelativeTime(now - 5 * 60_000, now, 'en-US')).toBe('5 minutes ago')
  })

  it('formats hours and previous day without midnight ambiguity', () => {
    const now = at(2026, 0, 15, 12)
    expect(formatRelativeTime(at(2026, 0, 15, 10), now, 'en-US')).toBe('2 hours ago')
    expect(formatRelativeTime(at(2026, 0, 14, 12), now, 'en-US')).toBe('Yesterday')
  })

  it('formats same-year and different-year calendar dates', () => {
    expect(formatRelativeTime(at(2026, 9, 14), at(2026, 11, 20), 'en-US')).toBe('Oct 14')
    expect(formatRelativeTime(at(2025, 9, 14), at(2026, 11, 20), 'en-US')).toBe('Oct 14, 2025')
  })
})

describe('reading progress and sorting', () => {
  it('clamps reading progress', () => {
    expect(computeReadingProgress(null, 10)).toBeNull()
    expect(computeReadingProgress(3, 0)).toBeNull()
    expect(computeReadingProgress(3, 10)).toBe(0.3)
    expect(computeReadingProgress(20, 10)).toBe(1)
  })

  it('filters case-insensitively and sorts numerically by title', () => {
    const docs = [doc('1', 'Chapter 10', 100), doc('2', 'chapter 2', 200), doc('3', 'Other', 300)]
    expect(filterAndSortDocs(docs, 'chapter', 'title').map((item) => item.id)).toEqual(['2', '1'])
  })

  it('puts unread documents last in last-read sort', () => {
    const docs = [doc('u', 'Unread', 500), doc('a', 'A', 300, 100), doc('b', 'B', 400, 200)]
    expect(filterAndSortDocs(docs, '', 'lastRead').map((item) => item.id)).toEqual(['b', 'a', 'u'])
  })
})
