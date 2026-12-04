import { useSyncExternalStore } from 'react'
import * as session from '../attention/session.ts'

/** The study session as the reader shows it. Re-renders when it changes. */
export function useSession(): session.SessionSnapshot {
  return useSyncExternalStore(session.subscribe, session.getSnapshot)
}
