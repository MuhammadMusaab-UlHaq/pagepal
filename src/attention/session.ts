// Browser only: the study session. One at a time, tied to the PDF it started on. Lifecycle:
// none → running ⇄ paused → ended. While it runs, the sensors, the camera (if the student chose it) and a TICK_MS
// tick feed the context layer; what comes out is logged and sent to the PagePal server on this laptop. The log
// never holds paragraph text or Signals.
//
// For React: useSyncExternalStore(subscribe, getSnapshot). Import as a namespace: `import * as session from …`.
import {
  accountSignal,
  ApiError,
  getOpenStudySession,
  sendSessionEvents,
  startStudySession,
} from '../api.ts'
import { MAX_SESSION_EVENTS_PER_REQUEST } from '../limits.ts'
import type { AttentionState, EpochMs, Intervention, OpenSession, SessionEvent, Signal, StudyDoc } from '../types.ts'
import { forgetPose, holdPoses, resetGaze, resetGazeWindow as resetCameraGazeWindow, setGazeOn, startCamera, type CameraStatus } from './camera.ts'
import { ContextLayer, type CameraStopCause, type LayerDebugState, type LayerOutput, type OfferTrigger } from './contextLayer.ts'
import { startSensors } from './sensors.ts'
import {
  BROWSER_FIND_BLUR_WAIT_MS,
  GAZE_MAX_ERROR_PX,
  KEEPALIVE_MAX_BODY_BYTES,
  LOG_SEND_INTERVAL_S,
  SESSION_PAUSE_LIMIT_S,
  SLEEP_TICK_GAP_S,
  TICK_MS,
} from './thresholds.ts'

export type { OfferTrigger } from './contextLayer.ts'

export type SessionStatus = 'none' | 'running' | 'paused' | 'ended'

/** Whether to use the camera in sessions, remembered on this laptop for each account. */
export type CameraChoice = 'on' | 'off' | 'notAsked'

/** The camera runs only while a session runs and the choice is on. */
export type SessionCamera = CameraStatus

/**
 * Gaze, from the last calibration in the camera check: not calibrated ('off'), or calibrated and accurate
 * enough ('on') or not ('tooRough'). Kept across Pause and Resume; dropped when the session ends or the camera
 * is turned off or stops working.
 */
export type GazeStatus = 'off' | 'on' | 'tooRough'

/** The paragraph under a point in the window (client pixels), from whichever view the reader shows. */
export type ParagraphLocator = (clientX: number, clientY: number) => string | null

export interface SessionOffer {
  intervention: Intervention
  trigger: OfferTrigger // what made it, for wording the ask
}

export interface SessionSnapshot {
  status: SessionStatus
  docId: string | null      // the PDF the session belongs to; null with status 'none'
  activeMinutes: number     // whole minutes not paused or away, across the whole session
  offer: SessionOffer | null
  canUndoEnd: boolean       // shown as ended by endSoftly(), which undoEnd() can still take back
  logFailing: boolean       // the last try to save the log failed; it is retried every LOG_SEND_INTERVAL_S
  // Whole minutes not paused or away of the last session, when it ended because its pause passed
  // SESSION_PAUSE_LIMIT_S; null otherwise, and once another session starts.
  endedAfterPauseLimit: number | null
  camera: SessionCamera
  cameraChoice: CameraChoice
  cameraSkipped: boolean // turned off for this session only, while cameraChoice stays 'on'
  faceMissing: boolean   // camera is on, and the context layer's stretch has no face in view
  gaze: GazeStatus
}

interface Current {
  id: string
  docId: string | null // null once its PDF was removed
  status: 'running' | 'paused' | 'ended'
  activeMs: number     // not away, up to runningSince
  runningSince: EpochMs | null
  awaySince: EpochMs | null // the context layer's state has been away since then; not yet taken off activeMs
  // Set by endSoftly(): the status it came from, and when End session was pressed. Paused meanwhile, and shown
  // as ended.
  softEnded: { from: 'running' | 'paused'; at: EpochMs } | null
  pausedAt: EpochMs | null
  layer: ContextLayer | null // made on start, or on the first resume after a reload
  offer: SessionOffer | null
  stopRunning: AbortController | null // stops the sensors and the tick
  stopCamera: AbortController | null  // while the camera is starting or on
  cameraSkipped: boolean
  receive: ((signal: Signal) => void) | null // every Signal goes through it to the layer; made each time it runs
  checkSlept: ((at: EpochMs) => void) | null  // before anything reaches the layer; made each time it runs
  // A session brought back after a reload may still be running in another tab, so what its log is missing is
  // written only once this tab resumes or ends it.
  unloggedPauseAt: EpochMs | null  // the page closed without logging its pause
  unansweredOfferId: string | null // an offer that was on screen before the reload, which now expires
  restoredState: AttentionState    // the last state in the log; 'focused' for a new session
}

interface QueuedEvent {
  sessionId: string
  event: SessionEvent
}

let current: Current | null = null
let endedAfterPauseLimit: number | null = null
let lastParagraphId: string | null = null
let windowBlurred = false
let browserFindKeyAt = -Infinity
let queue: QueuedEvent[] = []
let sendChain: Promise<void> = Promise.resolve()
let endSent: Promise<void> = Promise.resolve() // the flush of the last end()
let logFailing = false
let starting = false
let skipStartingCamera = false
let loading: Promise<void> | null = null
let watchedAccount: AbortSignal | null = null
let listenersInstalled = false
let account: string | null = null
let cameraChoice: CameraChoice = 'notAsked'
let camera: SessionCamera = 'off'
let cameraRun: AbortController | null = null // the latest camera start: an earlier one may still be stopping
let gaze: GazeStatus = 'off'
let locator: ParagraphLocator | null = null
const listeners = new Set<() => void>()
let snapshot: SessionSnapshot = makeSnapshot(Date.now())

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getSnapshot(): SessionSnapshot {
  return snapshot
}

/** Read-only session + attention-layer state for the opt-in live gaze debug overlay. */
export function getDebugSnapshot(): {
  status: SessionStatus
  camera: SessionCamera
  gaze: GazeStatus
  faceMissing: boolean
  layer: LayerDebugState | null
} {
  return {
    status: snapshot.status,
    camera: snapshot.camera,
    gaze: snapshot.gaze,
    faceMissing: snapshot.faceMissing,
    layer: current?.layer?.getDebugState(Date.now()) ?? null,
  }
}

/** Forces gaze tracking on when calibration error exceeded the study cutoff, strictly for dev testing. */
export function forceGazeOnForDebug(): boolean {
  if (!current) return false
  setGazeOn(true)
  gaze = 'on'
  current.layer?.setGazeInUse(true)
  publish()
  return true
}

/** The account signed in, whose camera choice applies. */
export function setAccount(username: string): void {
  account = username
  const saved = localStorage.getItem(cameraChoiceKey(username))
  cameraChoice = saved === 'on' || saved === 'off' ? saved : 'notAsked'
  publish()
}

/** A new account is asked again, even if one with the same name chose before `data/` was deleted. */
export function forgetCameraChoice(username: string): void {
  localStorage.removeItem(cameraChoiceKey(username))
}

/**
 * Whether to use the camera, remembered for this account on this laptop. A running session's camera starts or
 * stops now; a paused one's follows on resume.
 */
export function setCameraOn(on: boolean): void {
  cameraChoice = on ? 'on' : 'off'
  skipStartingCamera = false
  if (account !== null) localStorage.setItem(cameraChoiceKey(account), cameraChoice)
  if (current) current.cameraSkipped = false
  if (current?.status === 'running') {
    if (on) {
      startSessionCamera(current)
    } else {
      stopSessionCamera(current)
      cameraStopped(current, 'turnedOff')
    }
  }
  if (!on) dropGaze()
  publish()
}

/**
 * Stops the camera for this session only, keeping the account's saved choice for the next session.
 * Turning the camera back on in the buddy card clears this.
 */
export function skipCamera(): void {
  if (starting) skipStartingCamera = true
  if (!current) return
  current.cameraSkipped = true
  if (current.status === 'running') {
    stopSessionCamera(current)
    cameraStopped(current, 'turnedOff')
  }
  dropGaze()
  publish()
}

/** Ends any look-away stretch, and holds head poses back, while the student adjusts the camera in the camera check. */
export function checkingCamera(): void {
  if (current?.status !== 'running') return
  holdPoses()
  cameraStopped(current, 'checking')
}

/** The camera check starts calibrating gaze: the last calibration goes, and gaze is off until this one is done. */
export function startCalibration(): void {
  dropGaze()
  publish()
}

/**
 * The camera check has calibrated gaze and measured its error in pixels (null if it couldn't). Gaze is used
 * from now on only if the error is within GAZE_MAX_ERROR_PX. A calibration that finishes after the camera has
 * stopped or the session has paused or ended counts for nothing: stopping dropped its samples.
 */
export function finishCalibration(errorPx: number | null): GazeStatus {
  if (camera !== 'on' || current?.status !== 'running') return gaze
  gaze = errorPx !== null && errorPx <= GAZE_MAX_ERROR_PX ? 'on' : 'tooRough'
  setGazeOn(gaze === 'on')
  current?.layer?.setGazeInUse(gaze === 'on')
  publish()
  return gaze
}

/** The reader's view gives where its paragraphs are on screen; null while it shows none. Never sees the gaze. */
export function setParagraphLocator(locate: ParagraphLocator | null): void {
  locator = locate
}

/** Drops stale gaze-paragraph votes when navigation or reflow changes what text is visible, keeping calibration. */
export function resetGazeWindow(): void {
  if (current?.status === 'running') resetCameraGazeWindow()
}

/**
 * Brings back the account's open session, paused, as after a reload. One paused for longer than
 * SESSION_PAUSE_LIMIT_S, or whose PDF was removed, is ended instead. Call when the reader opens.
 * Rejects with the ApiError if the server can't be asked.
 */
export function loadOpenSession(): Promise<void> {
  installListeners()
  if (current && current.status !== 'ended') {
    if (pauseLimitPassedAt(current, Date.now()) !== null) return endAfterPauseLimit(current)
    return Promise.resolve()
  }
  loading ??= restore().finally(() => {
    loading = null
  })
  return loading
}

/**
 * Forgets the reader's paragraph, so a stale one from this PDF or another never starts the next session. A soft
 * end becomes final.
 */
export function readerClosed(): void {
  lastParagraphId = null
  if (current?.softEnded) void end()
}

/**
 * Starts a session on `doc`, ending any other first. `readerGone` is aborted when the reader closes; a session
 * whose start is answered after that is paused straight away. Rejects with the ApiError if the server refuses.
 */
export async function start(doc: StudyDoc, readerGone: AbortSignal): Promise<void> {
  if (starting || (current?.status === 'running' && current.docId === doc.id)) return
  starting = true
  try {
    installListeners()
    if (current && current.status !== 'ended') await end()
    const started = await startStudySession(doc.id)
    watchAccount()
    endedAfterPauseLimit = null
    current = {
      id: started.id,
      docId: doc.id,
      status: 'paused',
      activeMs: 0,
      runningSince: null,
      awaySince: null,
      softEnded: null,
      pausedAt: null,
      layer: null,
      offer: null,
      stopRunning: null,
      stopCamera: null,
      cameraSkipped: skipStartingCamera,
      receive: null,
      checkSlept: null,
      unloggedPauseAt: null,
      unansweredOfferId: null,
      restoredState: 'focused',
    }
    run(current, doc, started.startedAt)
    if (readerGone.aborted) pause()
  } finally {
    starting = false
    skipStartingCamera = false
  }
}

/** For leaving the reader, and the Pause button. */
export function pause(): void {
  if (current?.status !== 'running') return
  const now = Date.now()
  stop(current, now)
  current.layer?.pause(now)
  current.status = 'paused'
  current.pausedAt = now
  log({ type: 'paused', at: now })
  publish()
  void flush()
}

/** Resumes a paused session on its own PDF. One paused for longer than SESSION_PAUSE_LIMIT_S ends instead. */
export function resume(doc: StudyDoc): void {
  if (current?.status !== 'paused' || current.docId !== doc.id || current.softEnded !== null) return
  const now = Date.now()
  if (pauseLimitPassedAt(current, now) !== null) {
    void endAfterPauseLimit(current)
    return
  }
  logReplayGaps(current, now)
  log({ type: 'resumed', at: now })
  run(current, doc, now)
}

/**
 * Ends the session, or makes a soft end final; an unanswered offer expires. One paused past
 * SESSION_PAUSE_LIMIT_S ended when it passed it, and a soft end when End session was pressed, whichever came
 * first. Resolves once the log is sent (or failed to send), also when called again meanwhile.
 */
export function end(): Promise<void> {
  if (!current || current.status === 'ended') return endSent
  const session = current
  const now = Date.now()
  const at = Math.min(pauseLimitPassedAt(session, now) ?? now, session.softEnded?.at ?? now)
  if (session.status === 'running') stop(session, at)
  dropGaze()
  logReplayGaps(session, at)
  handle(session, session.layer?.end(at) ?? [])
  log({ type: 'sessionEnded', at })
  session.status = 'ended'
  session.softEnded = null
  session.offer = null
  publish()
  endSent = flush()
  return endSent
}

/**
 * The End session button. The session pauses and shows as ended, but only the pause is logged, so undoEnd()
 * can take it back. end() makes it final: when another session starts, the reader closes, the student signs
 * out or the page goes away.
 */
export function endSoftly(): void {
  if (!current || current.status === 'ended' || current.softEnded !== null) return
  current.softEnded = { from: current.status, at: Date.now() }
  if (current.status === 'running') pause()
  else publish()
}

/** Takes back endSoftly(): a session that was running resumes, as with resume(), and a paused one stays paused. */
export function undoEnd(doc: StudyDoc): void {
  if (current?.status !== 'paused' || current.softEnded === null) return
  const wasRunning = current.softEnded.from === 'running'
  current.softEnded = null
  if (wasRunning) resume(doc)
  publish()
}

/** The student's answer to the offer on screen. */
export function answer(offerId: string, response: 'accepted' | 'notNow'): void {
  if (!current?.layer) return
  handle(current, current.layer.answer(offerId, response, Date.now()))
}

/**
 * The student finished the quiz of an accepted offer. Logged once, with the score only: never the questions,
 * which hold the PDF's text. A quiz left unfinished isn't logged; its offer already shows it was accepted.
 */
export function quizAnswered(offerId: string, correct: number, total: number): void {
  // The server refuses events after the session's end.
  if (!current || current.status === 'ended') return
  log({ type: 'quizAnswered', at: Date.now(), interventionId: offerId, correct, total })
}

/** The student asked the buddy a question in chat. Only the time is logged, never the question or the answer. */
export function chatAsked(): void {
  // The server refuses events after the session's end.
  if (!current || current.status === 'ended') return
  log({ type: 'chatAsked', at: Date.now() })
}

/**
 * The reader's current paragraph (on the reading line) changed; null when there is none. Call it once when a
 * doc opens too. `jump`: deliberate navigation (outline, search, links, page box, zoom, view switch), which
 * never counts as rereading.
 */
export function paragraphChanged(paragraphId: string | null, jump: boolean): void {
  lastParagraphId = paragraphId
  if (current?.status !== 'running' || !current.layer) return
  // While the window is blurred the student isn't scrolling the page: Chrome's find bar is moving it to a match.
  const at = Date.now()
  const layer = current.layer
  handle(current, layer.signal({ type: 'scroll', at, currentParagraphId: paragraphId, jump: jump || windowBlurred }))
}

/**
 * Chrome's own find was asked for with its key (in Text view, where the reader leaves it to Chrome). Its find
 * bar takes focus from the page, which would otherwise look like a switch to another app.
 */
export function browserFindKeyPressed(): void {
  browserFindKeyAt = Date.now()
}

/** Every offer the context layer makes goes through here. */
function offer(session: Current, intervention: Intervention, trigger: OfferTrigger): void {
  // The study's "interventions off" switch goes here.
  session.offer = { intervention, trigger }
  log({ type: 'interventionOffered', at: intervention.at, intervention })
}

function run(session: Current, doc: StudyDoc, now: EpochMs): void {
  session.status = 'running'
  session.runningSince = now
  session.pausedAt = null
  if (session.layer) {
    handle(session, session.layer.resume(now))
  } else {
    session.layer = new ContextLayer(doc.sections, { now, makeId: () => crypto.randomUUID() })
    // A new layer starts focused; the log may have left the student stuck or away before a reload.
    if (session.restoredState !== 'focused') log({ type: 'stateChanged', at: now, state: 'focused', reason: 'Session resumed' })
  }
  const layer = session.layer
  layer.setGazeInUse(gaze === 'on')
  // Where the student is now becomes the furthest point reached; nothing before it counts as rereading.
  handle(session, layer.signal({ type: 'scroll', at: now, currentParagraphId: lastParagraphId, jump: true }))

  const controller = new AbortController()
  session.stopRunning = controller
  let lastTickAt = now
  // Before anything reaches the layer: after the laptop wakes, the student can come back to the tab before the
  // first tick, and that return mustn't count the sleep as time away.
  const checkSlept = (at: EpochMs) => {
    if (at - lastTickAt > SLEEP_TICK_GAP_S * 1000 && document.visibilityState === 'visible') {
      slept(session, layer, lastTickAt, at)
    }
    lastTickAt = at
  }
  session.checkSlept = checkSlept
  session.receive = (signal) => {
    checkSlept(signal.at)
    if (signal.type === 'windowFocus') {
      windowBlurred = !signal.focused
      if (!signal.focused && signal.at - browserFindKeyAt <= BROWSER_FIND_BLUR_WAIT_MS) {
        browserFindKeyAt = -Infinity
        return // Chrome's find bar took focus. The focus that ends it is passed on, and changes nothing.
      }
    }
    handle(session, layer.signal(signal))
  }
  startSensors(session.receive, controller.signal)
  if (cameraChoice === 'on' && !session.cameraSkipped) startSessionCamera(session)
  const tick = setInterval(() => {
    const tickAt = Date.now()
    checkSlept(tickAt)
    const before = snapshot.activeMinutes
    handle(session, layer.tick(tickAt))
    if (activeMinutes(session, tickAt) !== before) publish()
  }, TICK_MS)
  controller.signal.addEventListener('abort', () => clearInterval(tick))
  publish()
}

/** The laptop slept from `from` to `to`. That counts as a pause: nothing could be sensed, and nobody read. */
function slept(session: Current, layer: ContextLayer, from: EpochMs, to: EpochMs): void {
  if (session.runningSince !== null) session.activeMs += from - session.runningSince
  endAway(session, from)
  session.runningSince = to
  layer.pause(from)
  log({ type: 'paused', at: from })
  log({ type: 'resumed', at: to })
  handle(session, layer.resume(to))
  forgetPose() // resuming ended the camera's stretch, so a pose that hasn't changed must be sent again
  // Resuming forgets whether the window has focus. The page is visible, or this wouldn't be called.
  handle(session, layer.signal({ type: 'windowFocus', at: to, focused: !windowBlurred }))
}

function stop(session: Current, now: EpochMs): void {
  if (session.runningSince !== null) session.activeMs += now - session.runningSince
  endAway(session, now)
  session.runningSince = null
  session.stopRunning?.abort()
  session.stopRunning = null
  stopSessionCamera(session)
}

function startSessionCamera(session: Current): void {
  if (session.stopCamera || !session.receive) return
  const controller = new AbortController()
  session.stopCamera = controller
  cameraRun = controller
  startCamera(
    session.receive,
    (status) => {
      if (cameraRun !== controller) return // a newer start has taken over the status
      camera = status
      if (status === 'blocked' || status === 'failed') {
        session.stopCamera = null
        cameraStopped(session, 'failed')
        dropGaze()
      }
      publish()
    },
    (clientX, clientY) => locator?.(clientX, clientY) ?? null,
    controller.signal,
  )
}

/** The camera reports 'stopping', then 'off' once its light is off. */
function stopSessionCamera(session: Current): void {
  if (session.stopCamera) {
    session.stopCamera.abort()
    session.stopCamera = null
  } else if (camera === 'blocked' || camera === 'failed') {
    camera = 'off' // already off: only the reason why goes
  }
}

function cameraStopped(session: Current, cause: CameraStopCause): void {
  if (!session.layer) return
  const now = Date.now()
  session.checkSlept?.(now) // a camera that stops as the laptop wakes mustn't count the sleep as time away
  handle(session, session.layer.cameraStopped(now, cause))
}

/** Forgets the calibration: the next camera check calibrates again. */
function dropGaze(): void {
  gaze = 'off'
  resetGaze()
  current?.layer?.setGazeInUse(false)
}

function cameraChoiceKey(username: string): string {
  return `pagepal-camera:${username}`
}

/** Time in the away state isn't time together. */
function endAway(session: Current, at: EpochMs): void {
  if (session.awaySince === null) return
  session.activeMs -= at - session.awaySince
  session.awaySince = null
}

function handle(session: Current, outputs: LayerOutput[]): void {
  const faceMissingBefore = snapshot.faceMissing
  if (outputs.length === 0) {
    if (isFaceMissing(session) !== faceMissingBefore) publish()
    return
  }
  for (const output of outputs) {
    if (output.type === 'interventionOffered') {
      offer(session, output.intervention, output.trigger)
    } else {
      log(output)
      if (output.type === 'stateChanged') {
        if (output.state === 'away') session.awaySince ??= output.at
        else endAway(session, output.at)
      }
      if (output.type === 'interventionAnswered' && session.offer?.intervention.id === output.interventionId) {
        session.offer = null
      }
    }
  }
  publish()
}

/** When a paused session passed SESSION_PAUSE_LIMIT_S, or null if it hasn't (or isn't paused). */
function pauseLimitPassedAt(session: Current, now: EpochMs): EpochMs | null {
  if (session.status !== 'paused' || session.pausedAt === null) return null
  const limitAt = session.pausedAt + SESSION_PAUSE_LIMIT_S * 1000
  return now > limitAt ? limitAt : null
}

/** Ends a session left paused past SESSION_PAUSE_LIMIT_S, and lets the reader say so. */
function endAfterPauseLimit(session: Current): Promise<void> {
  endedAfterPauseLimit = activeMinutes(session, Date.now())
  return end()
}

async function restore(): Promise<void> {
  const open = await getOpenStudySession()
  // A session started while this was loading wins. One ended here whose end is still being sent stays ended.
  if (!open || (current && (current.status !== 'ended' || current.id === open.id))) return
  watchAccount()
  const replayed = replay(open)
  current = replayed
  endedAfterPauseLimit = null
  if (open.docId === null) {
    await end()
  } else if (pauseLimitPassedAt(replayed, Date.now()) !== null) {
    await endAfterPauseLimit(replayed)
  } else {
    publish()
    return
  }
  // Ended without the student having seen it here, so it isn't shown as just ended. A session started while
  // the end was being sent stays.
  if (current === replayed) current = null
  publish()
}

/** The session as its log left it, paused. Nothing is logged here: see Current.unloggedPauseAt. */
function replay(open: OpenSession): Current {
  let activeMs = 0
  let runningSince: EpochMs | null = null
  let awaySince: EpochMs | null = null
  let pausedAt: EpochMs | null = null
  let lastAt = 0
  let openOfferId: string | null = null
  let state: AttentionState = 'focused'
  const endAwayAt = (at: EpochMs) => {
    if (awaySince !== null) activeMs -= at - awaySince
    awaySince = null
  }
  for (const event of open.events) {
    lastAt = Math.max(lastAt, event.at)
    if (event.type === 'sessionStarted' || event.type === 'resumed') {
      runningSince = event.at
      pausedAt = null
    } else if (event.type === 'paused') {
      if (runningSince !== null) activeMs += event.at - runningSince
      endAwayAt(event.at)
      runningSince = null
      pausedAt = event.at
    } else if (event.type === 'interventionOffered') {
      openOfferId = event.intervention.id
    } else if (event.type === 'interventionAnswered' && event.interventionId === openOfferId) {
      openOfferId = null
    } else if (event.type === 'stateChanged') {
      state = event.state
      if (event.state === 'away') awaySince ??= event.at
      else endAwayAt(event.at)
    }
  }
  endAwayAt(lastAt)
  const session: Current = {
    id: open.id,
    docId: open.docId,
    status: 'paused',
    activeMs,
    runningSince: null,
    awaySince: null,
    softEnded: null,
    pausedAt,
    layer: null,
    offer: null,
    stopRunning: null,
    stopCamera: null,
    cameraSkipped: false,
    receive: null,
    checkSlept: null,
    unloggedPauseAt: null,
    unansweredOfferId: openOfferId,
    restoredState: state,
  }
  if (runningSince !== null) {
    // The page closed without logging its pause. The last event is the latest time known to be in the session.
    session.activeMs += lastAt - runningSince
    session.pausedAt = lastAt
    session.unloggedPauseAt = lastAt
  }
  return session
}

/** Writes what replay() left out of the log, now that this tab resumes or ends the session at `at`. */
function logReplayGaps(session: Current, at: EpochMs): void {
  if (session.unloggedPauseAt !== null) log({ type: 'paused', at: session.unloggedPauseAt })
  if (session.unansweredOfferId !== null) {
    log({ type: 'interventionAnswered', at, interventionId: session.unansweredOfferId, response: 'expired' })
  }
  session.unloggedPauseAt = null
  session.unansweredOfferId = null
}

function log(event: SessionEvent): void {
  if (current) queue.push({ sessionId: current.id, event })
}

/** Sends the waiting events after any send still in progress. Never rejects. */
function flush(keepalive = false): Promise<void> {
  sendChain = sendChain.then(() => sendQueued(keepalive))
  return sendChain
}

async function sendQueued(keepalive: boolean): Promise<void> {
  while (queue.length > 0) {
    const sessionId = queue[0].sessionId
    let count = queue.findIndex((queued) => queued.sessionId !== sessionId)
    if (count === -1) count = queue.length
    count = Math.min(count, MAX_SESSION_EVENTS_PER_REQUEST)
    if (keepalive) count = keepaliveBatchSize(queue.slice(0, count).map((queued) => queued.event))
    const batch = queue.splice(0, count)
    try {
      await sendSessionEvents(sessionId, batch.map((queued) => queued.event), keepalive)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return // signed out: forget() has cleared everything
      if (error instanceof ApiError && error.status === 400) {
        console.error(`Dropped ${batch.length} session events the server refused`) // sending them again won't help
        continue
      }
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        // The session ended elsewhere (another tab started one) or is gone, so the server won't take them.
        console.warn(`Dropped ${batch.length} session events: ${error.message}`)
        if (current?.id === sessionId && current.status !== 'ended') {
          if (current.status === 'running') stop(current, Date.now())
          current.status = 'ended'
          current.offer = null
          publish()
        }
        continue
      }
      queue.unshift(...batch)
      setLogFailing(true)
      return
    }
    setLogFailing(false)
  }
}

/** How many of `events`, from the first, fit in one keepalive request body. At least one, which always fits. */
export function keepaliveBatchSize(events: SessionEvent[]): number {
  const encoder = new TextEncoder()
  let bytes = '{"events":[]}'.length
  let count = 0
  while (count < events.length) {
    bytes += encoder.encode(JSON.stringify(events[count])).length + (count > 0 ? 1 : 0) // and a comma
    if (count > 0 && bytes > KEEPALIVE_MAX_BODY_BYTES) break
    count++
  }
  return count
}

function setLogFailing(failing: boolean): void {
  if (logFailing === failing) return
  logFailing = failing
  publish()
}

function installListeners(): void {
  if (listenersInstalled) return
  listenersInstalled = true
  window.addEventListener('pagehide', () => {
    pause()
    if (current?.softEnded) void end()
    // Straight away, not after a send in progress: the page may be gone before that one answers.
    void sendQueued(true)
  })
  // keepalive, as the tab may be closed next.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush(true)
  })
  setInterval(() => {
    if (queue.length > 0) void flush()
  }, LOG_SEND_INTERVAL_S * 1000)
}

/** Signing out, or finding the sign-in has ended, drops the session here; the server keeps what it has. */
function watchAccount(): void {
  const signal = accountSignal()
  if (signal === watchedAccount) return
  watchedAccount = signal
  signal.addEventListener('abort', forget, { once: true })
}

function forget(): void {
  if (current?.status === 'running') stop(current, Date.now())
  dropGaze() // the next account to sign in on this page calibrates for itself
  current = null
  skipStartingCamera = false
  endedAfterPauseLimit = null
  lastParagraphId = null
  queue = []
  logFailing = false
  publish()
}

function activeMinutes(session: Current, now: EpochMs): number {
  const running = session.runningSince === null ? 0 : now - session.runningSince
  const away = session.awaySince === null ? 0 : now - session.awaySince
  return Math.floor((session.activeMs + running - away) / 60_000)
}

function isFaceMissing(session: Current | null): boolean {
  return session?.status === 'running' && camera === 'on' && (session.layer?.faceMissing ?? false)
}

function makeSnapshot(now: EpochMs): SessionSnapshot {
  // The offer stays open in the context layer, for Undo.
  const softEnded = current?.status === 'paused' && current.softEnded !== null
  return {
    status: softEnded ? 'ended' : (current?.status ?? 'none'),
    docId: current?.docId ?? null,
    activeMinutes: current ? activeMinutes(current, now) : 0,
    offer: softEnded ? null : (current?.offer ?? null),
    canUndoEnd: softEnded,
    logFailing,
    endedAfterPauseLimit,
    camera,
    cameraChoice,
    cameraSkipped: !softEnded && current !== null && current.status !== 'ended' && current.cameraSkipped,
    faceMissing: !softEnded && isFaceMissing(current),
    gaze,
  }
}

function publish(): void {
  snapshot = makeSnapshot(Date.now())
  for (const listener of listeners) listener()
}
