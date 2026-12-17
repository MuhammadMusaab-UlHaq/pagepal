import type { DocSummary, EpochMs } from '../types.ts'

/** Relative phrases are English-only; locale is used only to format calendar date strings. */
export function formatRelativeTime(lastReadAt: EpochMs | null, now: EpochMs, locale: string): string {
  if (lastReadAt === null) return 'Not started yet'
  const diff = now - lastReadAt
  if (diff < 60_000) return 'Just now'
  if (diff < 3_600_000) {
    const minutes = Math.floor(diff / 60_000)
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
  }

  const nowDate = new Date(now)
  const readDate = new Date(lastReadAt)
  const sameDay =
    nowDate.getFullYear() === readDate.getFullYear() &&
    nowDate.getMonth() === readDate.getMonth() &&
    nowDate.getDate() === readDate.getDate()
  if (sameDay) {
    const hours = Math.floor(diff / 3_600_000)
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  }

  const yesterday = new Date(nowDate)
  yesterday.setDate(yesterday.getDate() - 1)
  if (
    yesterday.getFullYear() === readDate.getFullYear() &&
    yesterday.getMonth() === readDate.getMonth() &&
    yesterday.getDate() === readDate.getDate()
  ) {
    return 'Yesterday'
  }

  const options: Intl.DateTimeFormatOptions =
    nowDate.getFullYear() === readDate.getFullYear()
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' }
  return new Intl.DateTimeFormat(locale, options).format(readDate)
}

export function computeReadingProgress(currentPage: number | null, pageCount: number): number | null {
  if (currentPage === null || pageCount <= 0) return null
  return Math.max(0, Math.min(1, currentPage / pageCount))
}

export function filterAndSortDocs(
  docs: DocSummary[],
  query: string,
  sortBy: 'lastRead' | 'title' | 'addedAt',
): DocSummary[] {
  const needle = query.trim().toLocaleLowerCase()
  const filtered = needle === '' ? [...docs] : docs.filter((doc) => doc.name.toLocaleLowerCase().includes(needle))
  if (sortBy === 'title') {
    return filtered.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || b.addedAt - a.addedAt,
    )
  }
  if (sortBy === 'lastRead') {
    return filtered.sort((a, b) => {
      if (a.lastReadAt === null && b.lastReadAt === null) return b.addedAt - a.addedAt
      if (a.lastReadAt === null) return 1
      if (b.lastReadAt === null) return -1
      return b.lastReadAt - a.lastReadAt || b.addedAt - a.addedAt
    })
  }
  return filtered.sort((a, b) => b.addedAt - a.addedAt)
}
