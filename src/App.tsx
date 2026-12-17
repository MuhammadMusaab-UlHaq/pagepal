import { useEffect, useRef, useState } from 'react'
import { ApiError, getMe, onSignedOut, signOut, UNREACHABLE_MESSAGE } from './api.ts'
import * as session from './attention/session.ts'
import { AppShell } from './components/AppShell.tsx'
import { savePositionNow } from './reader/positionSaver.ts'
import { setReaderPrefsAccount } from './readerPrefs.ts'
import { setSettingsAccount } from './settings.ts'
import { LIBRARY_PATH, navigate, routeFromPath, SIGN_IN_PATH, usePath } from './router.ts'
import { LibraryScreen } from './screens/LibraryScreen.tsx'
import { ReaderScreen } from './screens/ReaderScreen.tsx'
import { SummaryScreen } from './screens/SummaryScreen.tsx'
import { SignInScreen } from './screens/SignInScreen.tsx'

const SIGNED_OUT_NOTICE = "You've been signed out. Sign in again to carry on."

type Auth =
  | { status: 'checking' }
  | { status: 'unreachable'; signingOut: boolean } // signingOut: "Try again" signs out again, not checks the session
  | { status: 'signedOut'; notice: string | null }
  | { status: 'signedIn'; username: string }

function App() {
  const [auth, setAuth] = useState<Auth>({ status: 'checking' })
  const [checkCount, setCheckCount] = useState(0) // "Try again" checks the session again
  const path = usePath()
  const route = routeFromPath(path)

  useEffect(() => {
    let ignore = false // StrictMode runs effects twice in development
    getMe().then(
      (username) => {
        if (!ignore) signedIn(username)
      },
      (error: unknown) => {
        if (ignore) return
        if (error instanceof ApiError && error.status === 401) setAuth({ status: 'signedOut', notice: null })
        else setAuth({ status: 'unreachable', signingOut: false })
      },
    )
    return () => {
      ignore = true
    }
  }, [checkCount])

  // The session ran out or was ended elsewhere. Only while signed in: a late answer after signing out says nothing new.
  useEffect(
    () =>
      onSignedOut(() => {
        setReaderPrefsAccount(null)
        setSettingsAccount(null)
        setAuth((current) => (current.status === 'signedIn' ? { status: 'signedOut', notice: SIGNED_OUT_NOTICE } : current))
      }),
    [],
  )

  // Keeps the address in step with the screen. Replacing rather than pushing means Back never returns to the
  // sign-in form, and unknown addresses don't stay in the history.
  useEffect(() => {
    const shown = routeFromPath(path)
    if (auth.status === 'signedOut' && shown?.name !== 'signIn') navigate(SIGN_IN_PATH, { replace: true })
    if (auth.status === 'signedIn' && (shown === null || shown.name === 'signIn')) navigate(LIBRARY_PATH, { replace: true })
  }, [auth.status, path])

  /** The session first, so it has the account's camera choice before the reader shows. */
  function signedIn(username: string) {
    session.setAccount(username)
    setReaderPrefsAccount(username)
    setSettingsAccount(username)
    setAuth({ status: 'signedIn', username })
  }

  /** If the server doesn't answer, the student is still signed in there, so the unreachable page tries again. */
  async function signOutNow() {
    await savePositionNow() // while the session still works
    // The study session ends with the sign-in. Never rejects: if the server is down, signing out fails next.
    await session.end()
    try {
      await signOut()
    } catch {
      setAuth({ status: 'unreachable', signingOut: true })
      return
    }
    setReaderPrefsAccount(null)
    setSettingsAccount(null)
    setAuth({ status: 'signedOut', notice: null })
  }

  function checkAgain() {
    setAuth({ status: 'checking' })
    setCheckCount((count) => count + 1)
  }

  if (auth.status === 'checking') return <main className="loading-screen"><p className="loading-status" role="status">Opening PagePal…</p></main>
  if (auth.status === 'unreachable') return <UnreachableScreen onTryAgain={auth.signingOut ? signOutNow : checkAgain} />
  if (auth.status === 'signedOut') {
    return <SignInScreen notice={auth.notice} onSignedIn={signedIn} />
  }
  const readingDocId = route?.name === 'reader' ? route.docId : null
  const readingParagraphId = route?.name === 'reader' ? route.paragraphId : null
  return (
    <AppShell username={auth.username} readingDocId={readingDocId} onSignOut={signOutNow}>
      {readingDocId !== null ? (
        <ReaderScreen
          key={`${readingDocId}:${readingParagraphId ?? ''}`}
          docId={readingDocId}
          initialParagraphId={readingParagraphId}
        />
      ) : route?.name === 'summary' ? (
        <SummaryScreen key={route.sessionId} sessionId={route.sessionId} />
      ) : (
        <LibraryScreen username={auth.username} />
      )}
    </AppShell>
  )
}

function UnreachableScreen({ onTryAgain }: { onTryAgain: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    document.title = "PagePal isn't responding"
    headingRef.current?.focus()
  }, [])

  return (
    <main className="message-screen">
      <h1 ref={headingRef} tabIndex={-1}>
        PagePal isn't responding
      </h1>
      <p>{UNREACHABLE_MESSAGE}</p>
      <button type="button" className="primary" onClick={onTryAgain}>
        Try again
      </button>
    </main>
  )
}

export default App
