import { useState, type ReactNode } from 'react'
import { followLink, LIBRARY_PATH, readerPath } from '../router.ts'
import { currentTheme, setTheme } from '../theme.ts'
import { LibraryIcon, MoonIcon, ReadingIcon, SignOutIcon } from './icons.tsx'

interface AppShellProps {
  username: string
  readingDocId: string | null // the doc on screen while the reader shows; null in the library
  onSignOut: () => void
  children: ReactNode // the screen, with its own <main>
}

/** The icon rail on the left of every signed-in screen, and the screen beside it. */
export function AppShell({ username, readingDocId, onSignOut, children }: AppShellProps) {
  const [dark, setDark] = useState(() => currentTheme() === 'dark')

  function toggleDark() {
    setTheme(dark ? 'light' : 'dark')
    setDark(!dark)
  }

  return (
    <div className="app-shell">
      <nav className="icon-rail" aria-label="PagePal">
        <ul className="rail-links">
          <li>
            <a
              className="rail-item"
              href={LIBRARY_PATH}
              aria-current={readingDocId === null ? 'page' : undefined}
              onClick={(event) => followLink(event, LIBRARY_PATH)}
            >
              <LibraryIcon />
              Library
            </a>
          </li>
          {readingDocId !== null && (
            <li>
              <a
                className="rail-item"
                href={readerPath(readingDocId)}
                aria-current="page"
                onClick={(event) => followLink(event, readerPath(readingDocId))}
              >
                <ReadingIcon />
                Reading
              </a>
            </li>
          )}
        </ul>
        <div className="rail-actions">
          <button type="button" className="rail-item" aria-pressed={dark} onClick={toggleDark}>
            <MoonIcon />
            Dark mode
          </button>
          <button type="button" className="rail-item rail-sign-out" title={`Signed in as ${username}`} onClick={onSignOut}>
            <SignOutIcon />
            Sign out
          </button>
        </div>
      </nav>
      {children}
    </div>
  )
}
