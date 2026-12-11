// The context layer: fixed rules that turn Signals into an AttentionState and decide when to offer help.
// Plain TypeScript with no DOM; the caller passes in the time, so tests can run on a fake clock. Every call
// returns what came of it, in order, for the session to log and show.
import { MAX_INTERVENTION_PARAGRAPHS } from '../limits.ts'
import type {
  AttentionState,
  EpochMs,
  Intervention,
  InterventionKind,
  Section,
  SessionEvent,
  Signal,
  WhyNow,
} from '../types.ts'
import type { HeadPose } from './headPose.ts'
import { RereadTracker, type RereadDebugState, type RereadSpot } from './rereading.ts'
import {
  AWAY_AFTER_S,
  GAZE_REREAD_SETTLE_S,
  IDLE_CHECK_S,
  NOT_NOW_QUIET_S,
  OFFER_GAP_S,
  POSE_HOLD_MS,
  QUIZ_MIN_PARAGRAPHS,
  QUIZ_MIN_SECTION_S,
  RECAP_AFTER_AWAY_S,
  RECAP_PARAGRAPHS,
  REREAD_COUNT,
  REREAD_WINDOW_S,
  SIGNAL_PERSIST_S,
} from './thresholds.ts'

const SECTION_TITLE_MAX_CHARS = 80 // keeps "why now" under the server's limit

/** What made an offer, so the buddy can word its ask ("Welcome back" or "Still with me?"). */
export type OfferTrigger = 'cameBack' | 'idle' | 'rereading' | 'sectionEnd'

export type LayerOutput =
  | Extract<SessionEvent, { type: 'stateChanged' }>
  | { type: 'interventionOffered'; at: EpochMs; intervention: Intervention; trigger: OfferTrigger }
  | Extract<SessionEvent, { type: 'interventionAnswered' }> // 'expired' from the layer, or the student's answer

/** How far a stretch away from the page has gone: on another tab or app, or turned away from the camera. */
type StretchLevel = 'none' | 'drifted' | 'away'

/** Why the camera stretch ended without a return: turned off, stopped working, or opened in the camera check. */
export type CameraStopCause = 'turnedOff' | 'failed' | 'checking'

export interface LayerDebugState {
  state: AttentionState
  gazeInUse: boolean
  hidden: boolean
  blurred: boolean
  cameraStretched: boolean
  offerOpen: InterventionKind | null
  offerCooldownLeftMs: number
  explainQuietLeftMs: number
  gazeReread: RereadDebugState
  scrollReread: RereadDebugState
  paragraphIds: readonly string[]
}

interface SectionVisit {
  sectionIndex: number
  enteredAt: EpochMs
  pausedMsAtEntry: number
  seen: Set<number> // paragraph indexes that were current
}

export class ContextLayer {
  private readonly sections: Section[]
  private readonly paragraphIds: string[]        // reading order
  private readonly sectionOfParagraph: number[]  // by paragraph index
  private readonly indexById = new Map<string, number>()
  private readonly makeId: () => string
  private readonly rereading = new RereadTracker() // by scrolling back
  private readonly gazeRereading = new RereadTracker({ settleS: GAZE_REREAD_SETTLE_S, reachAfterSettle: true })
  // Gaze is calibrated and accurate enough. Rereads then come from the eyes only: they follow a scroll-back too,
  // so counting both would count it twice. Scrolling still gives the current paragraph for recaps and quizzes.
  private gazeInUse = false

  private state: AttentionState = 'focused'
  private paused = false
  private pausedAt: EpochMs = 0
  private pausedMs = 0
  private hidden = false
  private blurred = false
  private elsewhereSince: EpochMs | null = null
  private hiddenAt: EpochMs | null = null // when the tab was first hidden while elsewhere; null if it wasn't
  private elsewhereLevel: StretchLevel = 'none'
  private leftAtIndex: number | null = null
  // The camera's stretch, from turning away or leaving its view until facing the screen again. It runs beside
  // the stretch on another tab or app, and the state shows the more serious of the two.
  private cameraSince: EpochMs | null = null
  private noFaceSince: EpochMs | null = null // within the camera's stretch, out of its view since then
  private cameraLostFace = false             // the camera's stretch has had time out of its view
  private cameraLevel: StretchLevel = 'none'
  private cameraLeftAtIndex: number | null = null
  private lastInputAt: EpochMs
  private idleReported = false
  private currentIndex: number | null = null
  private visit: SectionVisit | null = null
  private openOffer: Intervention | null = null
  private lastOfferAt: EpochMs | null = null
  private quietUntil = new Map<InterventionKind, EpochMs>()

  /** `makeId` gives each offer its id. */
  constructor(sections: Section[], { now, makeId }: { now: EpochMs; makeId: () => string }) {
    this.sections = sections
    this.paragraphIds = []
    this.sectionOfParagraph = []
    sections.forEach((section, sectionIndex) => {
      for (const paragraph of section.paragraphs) {
        this.indexById.set(paragraph.id, this.paragraphIds.length)
        this.paragraphIds.push(paragraph.id)
        this.sectionOfParagraph.push(sectionIndex)
      }
    })
    this.makeId = makeId
    this.lastInputAt = now
  }

  get currentState(): AttentionState {
    return this.state
  }

  /** The offer still waiting for an answer, if any. */
  get offer(): Intervention | null {
    return this.openOffer
  }

  /** Gaze has been calibrated well enough to use, or has stopped being used. */
  setGazeInUse(inUse: boolean): void {
    if (inUse === this.gazeInUse) return
    this.gazeInUse = inUse
    this.gazeRereading.reset()
  }

  /** Whether the camera's stretch has persisted with no face in view. */
  get faceMissing(): boolean {
    return !this.paused && this.cameraLevel !== 'none' && this.noFaceSince !== null
  }

  /** Read-only snapshot for the opt-in live gaze debug overlay. */
  getDebugState(now: EpochMs): LayerDebugState {
    const cooldownEnd = this.lastOfferAt === null ? 0 : this.lastOfferAt + OFFER_GAP_S * 1000
    const explainQuietEnd = this.quietUntil.get('explain') ?? 0
    return {
      state: this.state,
      gazeInUse: this.gazeInUse,
      hidden: this.hidden,
      blurred: this.blurred,
      cameraStretched: this.cameraSince !== null,
      offerOpen: this.openOffer?.kind ?? null,
      offerCooldownLeftMs: Math.max(0, cooldownEnd - now),
      explainQuietLeftMs: Math.max(0, explainQuietEnd - now),
      gazeReread: this.gazeRereading.getDebugState(now),
      scrollReread: this.rereading.getDebugState(now),
      paragraphIds: this.paragraphIds,
    }
  }

  signal(signal: Signal): LayerOutput[] {
    const out: LayerOutput[] = []
    if (this.paused) return out
    switch (signal.type) {
      case 'pageVisibility':
        this.hidden = !signal.visible
        if (this.hidden) this.cameraHidden(signal.at, out)
        this.elsewhereChanged(signal.at, out)
        break
      case 'windowFocus':
        this.blurred = !signal.focused
        this.elsewhereChanged(signal.at, out)
        break
      case 'activity':
        this.input(signal.at, out)
        break
      case 'scroll':
        this.input(signal.at, out)
        this.paragraphChanged(signal.currentParagraphId, signal.jump, signal.at, out)
        break
      case 'gaze':
        // Not while the student is elsewhere or turned away: the eyes aren't on the page then.
        if (this.gazeInUse && !this.hidden && !this.blurred && this.cameraSince === null) {
          this.gazeChanged(signal.paragraphId, signal.at, out)
        }
        break
      case 'headPose':
        if (!this.hidden) this.poseChanged(signal.pose, signal.at, out) // a hidden tab gets no frames
        break
    }
    return out
  }

  /** Call about once a second while the session runs. */
  tick(now: EpochMs): LayerOutput[] {
    const out: LayerOutput[] = []
    if (this.paused) return out
    this.checkElsewhere(now, out)
    // A head pose arrives once it has held for POSE_HOLD_MS, stamped from when it began, so the camera's
    // thresholds wait that long: a pose that began before one would otherwise come in after it had counted.
    this.checkCamera(now - POSE_HOLD_MS, out)
    const stretch = this.elsewhereSince !== null || this.cameraSince !== null
    if (!stretch && !this.idleReported && now - this.lastInputAt >= IDLE_CHECK_S * 1000) {
      this.idleReported = true
      const idle = formatDuration(IDLE_CHECK_S * 1000)
      this.setState('drifted', `No scrolling, typing or mouse movement for ${idle}`, now, out)
      const ids = this.recapIds(this.currentIndex)
      this.tryOffer('recap', 'idle', ids, now, out, {
        detected: `No scrolling, typing or mouse movement for ${idle}`,
        threshold: `After ${idle.replace(/^(\d+) /, '$1 quiet ')}`, // "After 3 quiet minutes"
        action: `A check-in, with a recap of ${lastParagraphs(ids.length)}`,
      })
    }
    const spot = this.rereading.tick(now)
    if (spot && !this.gazeInUse) this.stuck(spot, 'scroll', now, out)
    const furthestBefore = this.gazeRereading.furthest
    this.afterGaze(this.gazeRereading.tick(now), furthestBefore, now, out)
    return out
  }

  /** Nothing is sensed or offered until resume. An open offer stays open. */
  pause(now: EpochMs): LayerOutput[] {
    if (!this.paused) {
      this.paused = true
      this.pausedAt = now
    }
    return []
  }

  /**
   * Timers restart: being elsewhere, looking away, idle, and rereading. The next paragraph reported becomes the
   * furthest.
   */
  resume(now: EpochMs): LayerOutput[] {
    const out: LayerOutput[] = []
    if (!this.paused) return out
    this.paused = false
    this.pausedMs += now - this.pausedAt
    this.hidden = false
    this.blurred = false
    this.elsewhereSince = null
    this.hiddenAt = null
    this.elsewhereLevel = 'none'
    this.endCameraStretch()
    this.lastInputAt = now
    this.idleReported = false
    this.rereading.reset()
    this.gazeRereading.reset()
    this.setState('focused', 'Session resumed', now, out)
    return out
  }

  /** The camera stopped: turned off, or it failed. Its stretch ends without a recap. */
  cameraStopped(now: EpochMs, cause: CameraStopCause): LayerOutput[] {
    const out: LayerOutput[] = []
    if (this.paused || this.cameraSince === null) return out
    this.checkCamera(now, out)
    const counted = this.cameraLevel !== 'none'
    this.endCameraStretch()
    const reason =
      cause === 'turnedOff'
        ? 'Camera turned off'
        : cause === 'checking'
          ? 'Checking the camera'
          : 'Camera stopped working'
    if (counted) this.setState(stateOf(this.elsewhereLevel), reason, now, out)
    return out
  }

  /** The student's answer to the open offer. Ignored for any other id. */
  answer(interventionId: string, response: 'accepted' | 'notNow', now: EpochMs): LayerOutput[] {
    const offer = this.openOffer
    if (!offer || offer.id !== interventionId) return []
    if (response === 'notNow') this.quietUntil.set(offer.kind, now + NOT_NOW_QUIET_S * 1000)
    this.openOffer = null
    return [{ type: 'interventionAnswered', at: now, interventionId, response }]
  }

  /** The session ended: an open offer expires. */
  end(now: EpochMs): LayerOutput[] {
    const out: LayerOutput[] = []
    this.expireOffer(now, out)
    this.paused = true
    return out
  }

  private elsewhereChanged(at: EpochMs, out: LayerOutput[]): void {
    const elsewhere = this.hidden || this.blurred
    if (this.hidden) this.hiddenAt ??= at
    if (elsewhere && this.elsewhereSince === null) {
      this.elsewhereSince = at
      this.leftAtIndex = this.currentIndex
      this.rereading.interrupt()
      this.gazeRereading.interrupt()
      return
    }
    if (elsewhere || this.elsewhereSince === null) return

    // Back. Thresholds crossed since the last tick count first.
    this.checkElsewhere(at, out)
    const goneMs = at - this.elsewhereSince
    const wasHidden = this.hiddenAt !== null
    this.elsewhereSince = null
    this.hiddenAt = null
    this.elsewhereLevel = 'none'
    this.lastInputAt = at
    if (goneMs < SIGNAL_PERSIST_S * 1000) {
      this.input(at, out) // a short glance away after an idle stretch still means the student is here
      return
    }
    this.idleReported = false
    const back = `Back after ${formatDuration(goneMs)} on another tab or app`
    if (this.cameraLevel === 'none') {
      this.setState('focused', back, at, out)
    } else {
      const still = this.noFaceSince === null ? 'turned away from the screen' : "out of the camera's view"
      this.setState(this.cameraLevel, `${back}, but still ${still}`, at, out)
    }
    if (!wasHidden || goneMs < RECAP_AFTER_AWAY_S * 1000) return
    const ids = this.recapIds(this.leftAtIndex)
    this.tryOffer('recap', 'cameBack', ids, at, out, {
      detected: `You were on another tab or app for ${formatDuration(goneMs)}`,
      threshold: `After ${formatDuration(RECAP_AFTER_AWAY_S * 1000)} away`,
      action: `A recap of ${lastParagraphs(ids.length)} before you left`,
    })
  }

  /** Stamped when each threshold was crossed, which can be well before `now` if ticks were held up. */
  private checkElsewhere(now: EpochMs, out: LayerOutput[]): void {
    if (this.elsewhereSince === null) return
    const driftedAt = this.elsewhereSince + SIGNAL_PERSIST_S * 1000
    // With only the window blurred the page still shows, perhaps beside the student's notes, so that is never
    // away and earns no recap. Once the tab has been hidden, the whole stretch counts: away comes when it is
    // AWAY_AFTER_S long, or when the tab hides if that is later.
    const awayAt = this.hiddenAt === null ? null : Math.max(this.elsewhereSince + AWAY_AFTER_S * 1000, this.hiddenAt)
    if (this.elsewhereLevel === 'none' && now >= driftedAt) {
      this.elsewhereLevel = 'drifted'
      const reason = `On another tab or app for ${formatDuration(SIGNAL_PERSIST_S * 1000)}`
      if (this.cameraLevel !== 'away') this.setState('drifted', reason, driftedAt, out)
    }
    if (this.elsewhereLevel === 'drifted' && awayAt !== null && now >= awayAt) {
      this.elsewhereLevel = 'away'
      this.setState('away', `On another tab or app for ${formatDuration(awayAt - this.elsewhereSince)}`, awayAt, out)
    }
  }

  private poseChanged(pose: HeadPose, at: EpochMs, out: LayerOutput[]): void {
    if (pose === 'facing') {
      this.cameraBack(at, out)
      return
    }
    this.checkCamera(at, out) // thresholds crossed since the last tick count first, as the stretch was then
    if (this.cameraSince === null) {
      this.cameraSince = at
      this.cameraLeftAtIndex = this.currentIndex
    }
    if (pose === 'noFace') {
      this.noFaceSince ??= at
      this.cameraLostFace = true
      return
    }
    this.noFaceSince = null
    if (this.cameraLevel === 'away') {
      this.cameraLevel = 'drifted' // back at the desk, though not facing the screen
      const reason = "In the camera's view again, but turned away from the screen"
      if (this.elsewhereLevel !== 'away') this.setState('drifted', reason, at, out)
    }
  }

  /** Stamped when each threshold was crossed, as in checkElsewhere. */
  private checkCamera(now: EpochMs, out: LayerOutput[]): void {
    if (this.cameraSince === null) return
    const driftedAt = this.cameraSince + SIGNAL_PERSIST_S * 1000
    // Only being out of the camera's view counts as away: turned away, the student is still at the desk.
    const awayAt = this.noFaceSince === null ? null : this.noFaceSince + AWAY_AFTER_S * 1000
    if (this.cameraLevel === 'none' && now >= driftedAt) {
      this.cameraLevel = 'drifted'
      this.rereading.interrupt() // not when the stretch starts, so a glance at notes doesn't count
      this.gazeRereading.interrupt()
      const what = this.cameraLostFace ? "Face not in the camera's view" : 'Turned away from the screen'
      const reason = `${what} for ${formatDuration(SIGNAL_PERSIST_S * 1000)}`
      if (this.elsewhereLevel !== 'away') this.setState('drifted', reason, driftedAt, out)
    }
    if (this.cameraLevel === 'drifted' && awayAt !== null && now >= awayAt) {
      this.cameraLevel = 'away'
      this.setState('away', `Face not in the camera's view for ${formatDuration(AWAY_AFTER_S * 1000)}`, awayAt, out)
    }
  }

  /**
   * Facing the screen again. A glance changes nothing, not even the idle timer; after a longer stretch, a recap
   * as after another tab.
   */
  private cameraBack(at: EpochMs, out: LayerOutput[]): void {
    if (this.cameraSince === null) return
    this.checkCamera(at, out)
    const goneMs = at - this.cameraSince
    const counted = this.cameraLevel !== 'none'
    const lostFace = this.cameraLostFace
    const leftAtIndex = this.cameraLeftAtIndex
    this.endCameraStretch()
    if (!counted) return
    this.lastInputAt = at
    this.idleReported = false
    const gone = formatDuration(goneMs)
    const back = lostFace ? `Back in the camera's view after ${gone}` : `Back after ${gone} turned away from the screen`
    if (this.elsewhereLevel === 'none') this.setState('focused', back, at, out)
    else this.setState(this.elsewhereLevel, `${back}, but still on another tab or app`, at, out)
    if (goneMs < RECAP_AFTER_AWAY_S * 1000) return
    const ids = this.recapIds(leftAtIndex)
    const after = formatDuration(RECAP_AFTER_AWAY_S * 1000)
    this.tryOffer(
      'recap',
      'cameBack',
      ids,
      at,
      out,
      lostFace
        ? {
            detected: `The camera couldn't see your face for ${gone}`,
            threshold: `After ${after} out of view`,
            action: `A recap of ${lastParagraphs(ids.length)} before that`,
          }
        : {
            detected: `You were turned away from the screen for ${gone}`,
            threshold: `After ${after} turned away`,
            action: `A recap of ${lastParagraphs(ids.length)} before you turned away`,
          },
    )
  }

  /**
   * A hidden tab gets no frames, so the camera's stretch ends here, without a word. If it already counted, it
   * carries on as time on another tab or app from when it began, so the state holds until the student is back.
   */
  private cameraHidden(at: EpochMs, out: LayerOutput[]): void {
    if (this.cameraSince === null) return
    this.checkCamera(at, out)
    if (this.cameraLevel !== 'none') {
      if (this.elsewhereSince === null || this.cameraSince < this.elsewhereSince) {
        this.elsewhereSince = this.cameraSince
        this.leftAtIndex = this.cameraLeftAtIndex
      }
      if (this.elsewhereLevel !== 'away') this.elsewhereLevel = this.cameraLevel
    }
    this.endCameraStretch()
  }

  private endCameraStretch(): void {
    this.cameraSince = null
    this.noFaceSince = null
    this.cameraLostFace = false
    this.cameraLevel = 'none'
  }

  private input(at: EpochMs, out: LayerOutput[]): void {
    this.lastInputAt = at
    if (this.idleReported && this.elsewhereSince === null && this.cameraSince === null) {
      this.idleReported = false
      this.setState('focused', 'Scrolled, typed or moved the mouse again after being idle', at, out)
    }
  }

  private paragraphChanged(id: string | null, jump: boolean, at: EpochMs, out: LayerOutput[]): void {
    const index = id === null ? null : (this.indexById.get(id) ?? null)
    if (jump) this.gazeRereading.reset() // the eyes' furthest point starts again wherever the jump lands
    if (index === this.currentIndex && !jump) return
    this.currentIndex = index

    const furthestBefore = this.rereading.furthest
    const spot = this.rereading.paragraphChanged(index, jump, at)
    if (spot && !this.gazeInUse) this.stuck(spot, 'scroll', at, out)
    else if (this.state === 'stuck' && index !== null) {
      if (jump) this.setState('focused', 'Moved to another part of the PDF', at, out)
      else if (furthestBefore !== null && index > furthestBefore) this.setState('focused', 'Read on past the furthest point', at, out)
    }

    if (index === null) return
    const sectionIndex = this.sectionOfParagraph[index]
    if (this.visit && this.visit.sectionIndex !== sectionIndex) {
      if (!jump && sectionIndex > this.visit.sectionIndex) this.sectionEnded(this.visit, at, out)
      this.visit = null
    }
    this.visit ??= { sectionIndex, enteredAt: at, pausedMsAtEntry: this.pausedMs, seen: new Set() }
    this.visit.seen.add(index)
  }

  /** The paragraph the eyes are on changed; null when they're on none, or it's unclear which. */
  private gazeChanged(id: string | null, at: EpochMs, out: LayerOutput[]): void {
    const index = id === null ? null : (this.indexById.get(id) ?? null)
    const furthestBefore = this.gazeRereading.furthest
    this.afterGaze(this.gazeRereading.paragraphChanged(index, false, at), furthestBefore, at, out)
  }

  private afterGaze(spot: RereadSpot | null, furthestBefore: number | null, at: EpochMs, out: LayerOutput[]): void {
    if (spot) {
      this.stuck(spot, 'gaze', at, out)
      return
    }
    const furthest = this.gazeRereading.furthest
    if (this.state === 'stuck' && furthestBefore !== null && furthest !== null && furthest > furthestBefore) {
      this.setState('focused', 'Read on past the furthest point', at, out)
    }
  }

  private stuck(spot: RereadSpot, by: 'scroll' | 'gaze', at: EpochMs, out: LayerOutput[]): void {
    const over = formatDuration(at - spot.firstAt)
    const within = formatDuration(REREAD_WINDOW_S * 1000)
    const reason =
      by === 'scroll'
        ? `Scrolled back to the same spot ${spot.count} times in ${over}`
        : `Eyes went back to the same spot ${spot.count} times in ${over}`
    this.setState('stuck', reason, at, out)
    const ids = spot.indexes.map((index) => this.paragraphIds[index])
    this.tryOffer('explain', 'rereading', ids, at, out, {
      detected:
        by === 'scroll'
          ? `You scrolled back to the same part ${spot.count} times in ${over}`
          : `Your eyes went back to the same part ${spot.count} times in ${over}`,
      threshold:
        by === 'scroll'
          ? `After ${REREAD_COUNT} scroll-backs to one part within ${within}`
          : `After ${REREAD_COUNT} look-backs to one part within ${within}`,
      action: `A simpler explanation of ${ids.length === 1 ? 'that paragraph' : `those ${ids.length} paragraphs`}`,
    })
  }

  private sectionEnded(visit: SectionVisit, at: EpochMs, out: LayerOutput[]): void {
    const spentMs = at - visit.enteredAt - (this.pausedMs - visit.pausedMsAtEntry)
    if (spentMs < QUIZ_MIN_SECTION_S * 1000 || visit.seen.size < QUIZ_MIN_PARAGRAPHS) return
    const section = this.sections[visit.sectionIndex]
    const name =
      section.title === null ? 'the section you just finished' : `“${shorten(section.title, SECTION_TITLE_MAX_CHARS)}”`
    // A very long section is quizzed on its start; the server takes at most this many paragraphs per offer.
    const ids = section.paragraphs.slice(0, MAX_INTERVENTION_PARAGRAPHS).map((paragraph) => paragraph.id)
    let minimum = formatDuration(QUIZ_MIN_SECTION_S * 1000)
    if (QUIZ_MIN_PARAGRAPHS > 1) minimum += ` and ${QUIZ_MIN_PARAGRAPHS} paragraphs`
    this.tryOffer('quiz', 'sectionEnd', ids, at, out, {
      detected: `You spent ${formatDuration(spentMs)} on ${name} and moved on to the next section`,
      threshold: `When you move on from a section after at least ${minimum} in it`,
      action: `A short quiz on ${name}`,
    })
  }

  /** The paragraph at `index` and the ones just before it, reading order; none without a paragraph. */
  private recapIds(index: number | null): string[] {
    if (index === null) return []
    return this.paragraphIds.slice(Math.max(0, index - RECAP_PARAGRAPHS + 1), index + 1)
  }

  private tryOffer(
    kind: InterventionKind,
    trigger: OfferTrigger,
    paragraphIds: string[],
    at: EpochMs,
    out: LayerOutput[],
    whyNow: WhyNow,
  ): void {
    // No paragraph to talk about (for example a scan, which has no text): nothing to offer.
    if (paragraphIds.length === 0) return
    if (this.lastOfferAt !== null && at - this.lastOfferAt < OFFER_GAP_S * 1000) return
    if (at < (this.quietUntil.get(kind) ?? 0)) return
    this.expireOffer(at, out)
    const intervention: Intervention = { id: this.makeId(), kind, at, paragraphIds, whyNow }
    this.openOffer = intervention
    this.lastOfferAt = at
    out.push({ type: 'interventionOffered', at, intervention, trigger })
  }

  private expireOffer(at: EpochMs, out: LayerOutput[]): void {
    if (!this.openOffer) return
    out.push({ type: 'interventionAnswered', at, interventionId: this.openOffer.id, response: 'expired' })
    this.openOffer = null
  }

  private setState(state: AttentionState, reason: string, at: EpochMs, out: LayerOutput[]): void {
    if (state === this.state) return
    this.state = state
    out.push({ type: 'stateChanged', at, state, reason })
  }
}

function stateOf(level: StretchLevel): AttentionState {
  return level === 'none' ? 'focused' : level
}

/** '45 seconds', '1 minute', '2 minutes 10 seconds'. */
export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return plural(seconds, 'second')
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest === 0 ? plural(minutes, 'minute') : `${plural(minutes, 'minute')} ${plural(rest, 'second')}`
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? '' : 's'}`
}

function lastParagraphs(count: number): string {
  return count === 1 ? 'the last paragraph you read' : `the last ${count} paragraphs you read`
}

function shorten(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`
}
