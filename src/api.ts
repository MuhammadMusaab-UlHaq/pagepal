// Calls to the PagePal server on this laptop. Every failure is thrown as an ApiError.
import { setApiReachability } from './apiReachability.ts'
import type {
  DocSummary,
  EpochMs,
  NewDoc,
  OpenSession,
  QuizQuestion,
  ReadingPosition,
  ReadingMark,
  SessionEvent,
  StudyDoc,
} from './types.ts'

export const UNREACHABLE_MESSAGE = "PagePal on this laptop isn't responding. Check that it's still running, then try again."

export class ApiError extends Error {
  readonly status: number // HTTP status; 0 when the server couldn't be reached
  readonly code: string   // the server's error code, such as 'wrongCredentials'
  constructor(status: number, code: string) {
    super(`${status} ${code}`)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

let signedOutHandler: (() => void) | null = null

/**
 * `handler` runs when a call finds that the session has ended (a 401). getMe, signIn and signUp don't
 * call it: their callers expect that answer. Returns a function that removes the handler.
 */
export function onSignedOut(handler: () => void): () => void {
  signedOutHandler = handler
  return () => {
    if (signedOutHandler === handler) signedOutHandler = null
  }
}

// Aborted when the account signs out, so a PDF still being added isn't saved to whoever signs in next.
let accountController = new AbortController()

/** Aborted when the student signs out or the session ends. */
export function accountSignal(): AbortSignal {
  return accountController.signal
}

function endAccount() {
  accountController.abort()
  accountController = new AbortController()
}

interface CallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  keepalive?: boolean
  reportsSignOut?: boolean
  signal?: AbortSignal
}

async function call(
  path: string,
  { method = 'GET', body, keepalive = false, reportsSignOut = true, signal }: CallOptions = {},
): Promise<Response> {
  let response: Response
  try {
    response = await fetch(path, {
      method,
      // The server takes only JSON for POST, PUT and DELETE, even with no body, which other sites can't forge.
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      keepalive,
      signal,
    })
  } catch {
    if (!signal?.aborted) setApiReachability('unreachable')
    throw new ApiError(0, 'unreachable')
  }
  setApiReachability('reachable')
  if (response.ok) return response
  const error = new ApiError(response.status, await errorCode(response))
  if (response.status === 401 && reportsSignOut) {
    endAccount()
    signedOutHandler?.()
  }
  throw error
}

async function callJson<T>(path: string, options?: CallOptions): Promise<T> {
  return (await call(path, options)).json() as Promise<T>
}

async function errorCode(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null)
  return typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
    ? body.error
    : 'unknown'
}

interface Account {
  username: string
}

/** The signed-in username. A 401 means nobody is signed in in this browser. */
export async function getMe(): Promise<string> {
  return (await callJson<Account>('/api/me', { reportsSignOut: false })).username
}

/** Creates the account and signs in. Returns the username. */
export async function signUp(username: string, password: string): Promise<string> {
  const body = { username, password }
  return (await callJson<Account>('/api/auth/sign-up', { method: 'POST', body, reportsSignOut: false })).username
}

/** Returns the username as it was created, which may differ in case from what was typed. */
export async function signIn(username: string, password: string): Promise<string> {
  const body = { username, password }
  return (await callJson<Account>('/api/auth/sign-in', { method: 'POST', body, reportsSignOut: false })).username
}

export async function signOut(): Promise<void> {
  endAccount()
  await call('/api/auth/sign-out', { method: 'POST' })
}

/** Newest first. */
export async function listDocs(): Promise<DocSummary[]> {
  return (await callJson<{ docs: DocSummary[] }>('/api/docs')).docs
}

/** Sends the PDF together with what readPdf found in it. Aborting `signal` stops the request. */
export async function addDoc(file: File, read: Omit<NewDoc, 'pdf'>, signal: AbortSignal): Promise<DocSummary> {
  // Read again rather than reusing readPdf's bytes: pdf.js takes over the buffer it is given.
  const newDoc: NewDoc = { ...read, pdf: await readAsBase64(file) }
  return (await callJson<{ doc: DocSummary }>('/api/docs', { method: 'POST', body: newDoc, signal })).doc
}

export async function getDoc(id: string): Promise<{ doc: StudyDoc; position: ReadingPosition | null }> {
  return callJson(docPath(id))
}

export async function getDocFile(id: string): Promise<Uint8Array> {
  return new Uint8Array(await (await call(`${docPath(id)}/file`)).arrayBuffer())
}

export async function saveMark(id: string, mark: ReadingMark) {
  await call(`${docPath(id)}/marks`, {method:'PUT', body:mark, signal:accountSignal(), keepalive:true})
}

export async function removeDoc(id: string): Promise<void> {
  await call(docPath(id), { method: 'DELETE' })
}

/** keepalive lets the save finish when it is sent as the page closes. */
export async function savePosition(id: string, position: ReadingPosition): Promise<void> {
  await call(`${docPath(id)}/position`, { method: 'PUT', body: position, keepalive: true })
}

export interface StartedSession {
  id: string
  docId: string
  startedAt: EpochMs
}

/** Starts a study session on a doc. The server ends any other open session of this account. */
export async function startStudySession(docId: string): Promise<StartedSession> {
  const options: CallOptions = { method: 'POST', body: { docId }, signal: accountSignal() }
  return (await callJson<{ session: StartedSession }>('/api/sessions', options)).session
}

/** The account's study session that hasn't ended, with its log so far, or null. */
export async function getOpenStudySession(): Promise<OpenSession | null> {
  return (await callJson<{ session: OpenSession | null }>('/api/sessions/open', { signal: accountSignal() })).session
}

/** A study session as listed for its summary: ended, or still open (endedAt null). docId is null once its PDF was removed. */
export interface ListedSession {
  id: string
  docId: string | null
  startedAt: EpochMs
  endedAt: EpochMs | null
}

/** A session with its whole log, for its summary. */
export interface SessionLog extends ListedSession {
  events: SessionEvent[]
}

/** The account's study sessions, newest first; only those on `docId` when given. */
export async function listStudySessions(docId?: string): Promise<ListedSession[]> {
  const path = docId === undefined ? '/api/sessions' : `/api/sessions?docId=${encodeURIComponent(docId)}`
  return (await callJson<{ sessions: ListedSession[] }>(path, { signal: accountSignal() })).sessions
}

/** One session and its log. Another account's session is "not found", as a missing one is. */
export async function getStudySession(id: string, signal?: AbortSignal): Promise<SessionLog> {
  const signals = signal ? AbortSignal.any([signal, accountSignal()]) : accountSignal()
  return (await callJson<{ session: SessionLog }>(`/api/sessions/${encodeURIComponent(id)}`, { signal: signals })).session
}

/**
 * Adds events to a session's log. `keepalive` lets the request finish when it is sent as the page closes;
 * browsers allow it only for bodies up to 64 KiB, so it is for that case alone.
 */
export async function sendSessionEvents(sessionId: string, events: SessionEvent[], keepalive: boolean): Promise<void> {
  const path = `/api/sessions/${encodeURIComponent(sessionId)}/events`
  await call(path, { method: 'POST', body: { events }, keepalive })
}

/** What the buddy is asked about: paragraphs of a doc, by ID. The server reads their text itself. */
export interface BuddyAsk {
  docId: string
  paragraphIds: string[]
}

/**
 * The buddy's recap of these paragraphs. Each buddy call can take a few seconds while Groq writes; aborting
 * `signal` (or signing out) stops it, and then it rejects like an unreachable server, so check `signal.aborted`.
 */
export async function getRecap(ask: BuddyAsk, signal: AbortSignal): Promise<string> {
  return (await askBuddy<{ text: string }>('recap', ask, signal)).text
}

/** A simpler explanation of one paragraph. */
export async function getExplanation(ask: BuddyAsk, signal: AbortSignal): Promise<string> {
  return (await askBuddy<{ text: string }>('explain', ask, signal)).text
}

/** 1 or 2 questions on these paragraphs, already checked by the server. */
export async function getQuiz(ask: BuddyAsk, signal: AbortSignal): Promise<QuizQuestion[]> {
  return (await askBuddy<{ questions: QuizQuestion[] }>('quiz', ask, signal)).questions
}

/** The buddy's answer to a question about these paragraphs. */
export async function askAboutText(ask: BuddyAsk, question: string, signal: AbortSignal): Promise<string> {
  return (await askBuddy<{ text: string }>('chat', { ...ask, question }, signal)).text
}

function askBuddy<T>(route: string, body: BuddyAsk & { question?: string }, signal: AbortSignal): Promise<T> {
  return callJson<T>(`/api/buddy/${route}`, { method: 'POST', body, signal: AbortSignal.any([signal, accountSignal()]) })
}

export function thumbnailUrl(id: string): string {
  return `${docPath(id)}/thumbnail`
}

function docPath(id: string): string {
  return `/api/docs/${encodeURIComponent(id)}`
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      resolve(dataUrl.slice(dataUrl.indexOf(',') + 1)) // drops "data:application/pdf;base64,"
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
