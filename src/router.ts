// The app's addresses, kept in the browser's history so Back and Forward work. No router package.
import { useSyncExternalStore, type MouseEvent } from 'react'

export type Route =
  | { name: 'signIn' }
  | { name: 'library' }
  | { name: 'reader'; docId: string; paragraphId: string | null }
  | { name: 'summary'; sessionId: string }

export const SIGN_IN_PATH = '/sign-in'
export const LIBRARY_PATH = '/'
const READER_PATH = /^\/read\/([^/]+)$/
const SUMMARY_PATH = /^\/sessions\/([^/]+)$/

export function readerPath(docId: string): string {
  return `/read/${encodeURIComponent(docId)}`
}

export function readerParagraphPath(docId: string, paragraphId: string): string {
  return `${readerPath(docId)}?paragraph=${encodeURIComponent(paragraphId)}`
}

/** A study session's summary. */
export function summaryPath(sessionId: string): string {
  return `/sessions/${encodeURIComponent(sessionId)}`
}

/** Null for an address the app doesn't have. */
export function routeFromPath(path: string): Route | null {
  if (!path.startsWith('/') || path.startsWith('//')) return null
  let url: URL
  try {
    url = new URL(path, 'http://pagepal.local')
  } catch {
    return null
  }
  if (url.origin !== 'http://pagepal.local') return null
  if (url.pathname === SIGN_IN_PATH) return { name: 'signIn' }
  if (url.pathname === LIBRARY_PATH) return { name: 'library' }
  const reader = READER_PATH.exec(url.pathname)
  if (reader) {
    const docId = safePathSegment(reader[1])
    if (docId === null) return null
    const values = url.searchParams.getAll('paragraph')
    const paragraphId = values.length === 1 ? values[0] : null
    return { name: 'reader', docId, paragraphId: safeParagraphId(paragraphId) }
  }
  const summary = SUMMARY_PATH.exec(url.pathname)
  if (!summary) return null
  const sessionId = safePathSegment(summary[1])
  return sessionId === null ? null : { name: 'summary', sessionId }
}

function safePathSegment(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value)
    return decoded.length > 0 && decoded.length <= 256 && !decoded.includes('/') && !decoded.includes('\\')
      ? decoded
      : null
  } catch {
    return null
  }
}

function safeParagraphId(value: string | null): string | null {
  return value !== null && value.length <= 256 && /^[A-Za-z0-9_-]+$/.test(value) ? value : null
}

/** Pushes a history entry, or with `replace` swaps the current one, so Back skips it. */
export function navigate(path: string, { replace = false } = {}): void {
  if (replace) {
    history.replaceState(null, '', path)
    // Chrome keeps a tab title for each history entry and updates it only when document.title changes, so
    // after Back or Forward a replaced entry would keep the title of the screen it used to show.
    const title = document.title
    document.title = ''
    document.title = title
  } else if (path !== `${location.pathname}${location.search}`) {
    history.pushState(null, '', path)
  }
  // pushState and replaceState don't fire popstate themselves; usePath listens for it.
  window.dispatchEvent(new PopStateEvent('popstate'))
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange)
  return () => window.removeEventListener('popstate', onChange)
}

function currentPath(): string {
  return `${location.pathname}${location.search}`
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, currentPath)
}

/** For links inside the app: a plain click navigates in place; Ctrl-click and middle-click still open a new tab. */
export function followLink(event: MouseEvent<HTMLAnchorElement>, path: string): void {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  navigate(path)
}
