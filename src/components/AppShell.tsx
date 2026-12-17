import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SettingsDrawer } from './SettingsDrawer.tsx'
import { StatusTray } from './StatusTray.tsx'
import { useFocusMode } from '../focusMode.ts'
import { followLink, LIBRARY_PATH, readerPath } from '../router.ts'
import { currentTheme, setTheme } from '../theme.ts'
import { LibraryIcon, MoonIcon, ReadingIcon, AccountIcon, PagePalMark, SettingsIcon } from './icons.tsx'

interface AppShellProps {
  username: string
  readingDocId: string | null // the doc on screen while the reader shows; null in the library
  onSignOut: () => void
  children: ReactNode // the screen, with its own <main>
}

/** The icon rail on the left of every signed-in screen, and the screen beside it. */
export function AppShell({ username, readingDocId, onSignOut, children }: AppShellProps) {
  const [dark, setDark] = useState(() => currentTheme() === 'dark')
  const focusMode = useFocusMode()
  const [accountOpen, setAccountOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const accountTriggerRef = useRef<HTMLButtonElement>(null)
  const accountPopoverRef = useRef<HTMLDivElement>(null)
  const settingsTriggerRef = useRef<HTMLButtonElement>(null)

  function toggleDark() {
    setTheme(dark ? 'light' : 'dark')
    setDark(!dark)
  }

  function closeAccount(returnFocus = true) {
    setAccountOpen(false)
    if (returnFocus) accountTriggerRef.current?.focus()
  }

  useEffect(() => {
    if (!accountOpen) return
    accountPopoverRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (accountPopoverRef.current?.contains(target) || accountTriggerRef.current?.contains(target)) return
      closeAccount()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [accountOpen])

  return (
    <div className={focusMode ? 'app-shell focus-mode' : 'app-shell'}>
      {!focusMode && (
        <nav className="icon-rail" aria-label="PagePal">
          <div className="rail-mark" title="PagePal"><PagePalMark /></div>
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
              Dark
            </button>
            <div className="settings-drawer-anchor">
              <button
                ref={settingsTriggerRef}
                type="button"
                className="rail-item"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen((open) => !open)}
              >
                <SettingsIcon />
                Settings
              </button>
              {settingsOpen && (
                <SettingsDrawer onClose={() => setSettingsOpen(false)} triggerRef={settingsTriggerRef} />
              )}
            </div>
            <div className="account-popover-anchor">
              <button
                ref={accountTriggerRef}
                type="button"
                className="rail-item"
                aria-expanded={accountOpen}
                onClick={() => setAccountOpen((open) => !open)}
              >
                <AccountIcon />
                Account
              </button>
              {accountOpen && (
                <div
                  ref={accountPopoverRef}
                  className="account-popover"
                  role="dialog"
                  aria-label="Account"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.stopPropagation()
                      event.preventDefault()
                      closeAccount()
                    }
                  }}
                >
                  <strong>Signed in as {username}</strong>
                  <p>Signing out ends your study session</p>
                  <div className="actions">
                    <button type="button" onClick={() => closeAccount()}>Cancel</button>
                    <button type="button" className="primary" onClick={onSignOut}>Sign out</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </nav>
      )}
      {children}
      <StatusTray />
    </div>
  )
}
