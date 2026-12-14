// The app's addresses, kept in the browser's history so Back and Forward work. No router package.
import { useSyncExternalStore, type MouseEvent } from 'react'

export type Route =
  | { name: 'signIn' }
  | { name: 'library' }
  | { name: 'reader'; docId: string }
  | { name: 'summary'; sessionId: string }

export const SIGN_IN_PATH = '/sign-in'
export const LIBRARY_PATH = '/'
const READER_PATH = /^\/read\/([^/]+)$/
const SUMMARY_PATH = /^\/sessions\/([^/]+)$/

export function readerPath(docId: string): string {
  return `/read/${docId}`
}

/** A study session's summary. */
export function summaryPath(sessionId: string): string {
  return `/sessions/${sessionId}`
}

/** Null for an address the app doesn't have. */
export function routeFromPath(path: string): Route | null {
  if (path === SIGN_IN_PATH) return { name: 'signIn' }
  if (path === LIBRARY_PATH) return { name: 'library' }
  const reader = READER_PATH.exec(path)
  if (reader) return { name: 'reader', docId: reader[1] }
  const summary = SUMMARY_PATH.exec(path)
  return summary ? { name: 'summary', sessionId: summary[1] } : null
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
  } else if (path !== location.pathname) {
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
  return location.pathname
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
