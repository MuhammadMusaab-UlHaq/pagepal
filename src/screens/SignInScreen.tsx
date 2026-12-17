import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, signIn, signUp, UNREACHABLE_MESSAGE } from '../api.ts'
import { PagePalMark } from '../components/icons.tsx'
import * as session from '../attention/session.ts'

interface SignInScreenProps {
  notice: string | null // why the student is here, such as a session that ended
  onSignedIn: (username: string) => void
}

export function SignInScreen({ notice, onSignedIn }: SignInScreenProps) {
  const [creating, setCreating] = useState(false) // false: signing in to an existing account
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    document.title = creating ? 'Create an account – PagePal' : 'Sign in – PagePal'
  }, [creating])

  // On mount, and after switching modes: the heading says which form this is now.
  useEffect(() => {
    headingRef.current?.focus()
  }, [creating])

  function switchMode() {
    setCreating(!creating)
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (waiting) return
    setWaiting(true)
    setError('')
    const name = username.trim()
    try {
      const signedIn = await (creating ? signUp(name, password) : signIn(name, password))
      if (creating) session.forgetCameraChoice(signedIn)
      onSignedIn(signedIn)
    } catch (failure) {
      setError(errorMessage(failure, name))
      setWaiting(false)
    }
  }

  let buttonText = creating ? 'Create account' : 'Sign in'
  if (waiting) buttonText = creating ? 'Creating your account…' : 'Signing in…'

  return (
    <main className="sign-in-screen">
      <PagePalMark />
      <h1 ref={headingRef} tabIndex={-1}>
        {creating ? 'Create your PagePal account' : 'Sign in to PagePal'}
      </h1>
      <p className="intro">Your books and reading progress stay in your account on this laptop.</p>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="username">Username</label>
          {creating && (
            <p id="username-hint" className="field-hint">
              2 to 32 letters, numbers, dots, dashes or underscores. Your participant number works well; don't use your
              name or email.
            </p>
          )}
          <input
            id="username"
            name="username"
            autoComplete="username"
            spellCheck={false}
            aria-describedby={creating ? 'username-hint' : undefined}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          {creating && (
            <p id="password-hint" className="field-hint">
              At least 8 characters. PagePal can't reset a forgotten password, so pick one you'll remember.
            </p>
          )}
          <input
            id="password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete={creating ? 'new-password' : 'current-password'}
            aria-describedby={creating ? 'password-hint' : undefined}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <label className="check">
            <input type="checkbox" checked={showPassword} onChange={(event) => setShowPassword(event.target.checked)} />
            Show password
          </label>
        </div>
        {/* aria-disabled rather than disabled, so keyboard focus stays on the button while waiting */}
        <button type="submit" className="primary" aria-disabled={waiting || undefined}>
          {buttonText}
        </button>
        <p role="alert" className="form-error">
          {error}
        </p>
      </form>
      <p className="mode-switch">
        {creating ? 'Already have an account? ' : 'New to PagePal? '}
        <button type="button" className="link-button" onClick={switchMode}>
          {creating ? 'Sign in' : 'Create an account'}
        </button>
      </p>
    </main>
  )
}

function errorMessage(failure: unknown, username: string): string {
  switch (failure instanceof ApiError ? failure.code : null) {
    case 'wrongCredentials':
      return "That username and password don't match. Check them and try again."
    case 'usernameTaken':
      return `“${username}” is already taken on this laptop. Choose another, or sign in.`
    case 'invalidUsername':
      return 'Usernames use 2 to 32 letters, numbers, dots, dashes or underscores, with no spaces.'
    case 'invalidPassword':
      return 'Passwords need 8 to 128 characters.'
    default:
      return UNREACHABLE_MESSAGE
  }
}
