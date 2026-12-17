// sensors → Signal → context layer → AttentionState + Intervention → reader and buddy UI.
// The UI never receives Signals. Signals are never stored or logged.

/** Milliseconds since the Unix epoch (Date.now()). Every timestamp uses it. */
export type EpochMs = number

/** A rectangle on one page, in PDF points, origin at the bottom-left of the page's user space (as in pdf.js text items). */
export interface Box {
  page: number // 1-based
  left: number
  bottom: number
  right: number
  top: number
}

export interface Paragraph {
  id: string   // 'p1', 'p2', … in reading order, unique in its doc; rendered as data-paragraph-id
  text: string // plain text, single spaces, no line breaks
  page: number // 1-based page the paragraph starts on, or its ordinal in a reflowable book
  boxes: Box[] // one per page or column the paragraph runs through, in reading order; empty for reflowable EPUB paragraphs
}

export interface Section {
  id: string              // 's1', 's2', …
  title: string | null    // null for text before the first heading
  titleBox: Box | null    // null when title is null
  paragraphs: Paragraph[] // empty when a heading is followed directly by another heading
}

/**
 * A PDF and the text found in it; the PagePal server on this laptop keeps both. No paragraphs means no
 * readable text (often a scan): the pages still show, but Text view and the buddy are off.
 */
export interface ReadingMark {
  paragraphId: string
  bookmark: boolean
  highlight: boolean
  note: string
}

export interface StudyDoc {
  marks?: ReadingMark[]
  format?: 'epub' // omitted for PDFs
  id: string          // given by the server
  name: string        // file name without ".pdf"
  addedAt: EpochMs
  pageCount: number
  sections: Section[] // reading order
}

export interface DocSummary {
  format?: 'epub' // omitted for PDFs
  id: string
  name: string
  addedAt: EpochMs
  pageCount: number
  sectionCount: number
  paragraphCount: number
  hasThumbnail: boolean
  lastReadAt: EpochMs | null
  currentPage: number | null
}

/** What the browser sends when a PDF is added. */
export interface NewDoc {
  format?: 'epub' // omitted for PDFs
  name: string
  pageCount: number
  sections: Section[]
  pdf: string              // base64
  thumbnail: string | null // JPEG, base64
}

export type Zoom = 'page-width' | number // a number is a factor: 1 = 100%

/** The PDF point at the top-left corner of the page area, as pdf.js reports it. */
export interface PdfLocation {
  pageNumber: number
  left: number
  top: number
  zoom: Zoom
}

/** Where the student stopped in a doc. */
export type ReadingPosition =
  | { view: 'pdf'; location: PdfLocation }
  | { view: 'text'; paragraphId: string; zoom: Zoom; page?: number } // page is optional for older saved text positions

/** Sensors → context layer. Sent when the value changes, except 'activity'. */
export type Signal =
  | { type: 'pageVisibility'; at: EpochMs; visible: boolean } // tab hidden or window minimised
  | { type: 'windowFocus'; at: EpochMs; focused: boolean }    // switched to another app
  | { type: 'activity'; at: EpochMs }                         // key, pointer, wheel or scroll; throttled
  // current = on the reading line. jump: deliberate navigation (outline, search, links, page box, zoom, view
  // switch), which never counts as rereading.
  | { type: 'scroll'; at: EpochMs; currentParagraphId: string | null; jump: boolean }
  | { type: 'gaze'; at: EpochMs; onScreen: boolean; paragraphId: string | null }
  | { type: 'headPose'; at: EpochMs; pose: 'facing' | 'turnedAway' | 'noFace' }

export type AttentionState = 'focused' | 'stuck' | 'drifted' | 'away'
export type InterventionKind = 'recap' | 'explain' | 'quiz'

/** Shown with every intervention, exactly as the context layer writes it. */
export interface WhyNow {
  detected: string  // 'You were on another tab for 42 s'
  threshold: string // 'A recap is offered after 30 s away'
  action: string    // 'Offering a short recap of the last 3 paragraphs'
}

/** An offer. Its text is written only after the student accepts. */
export interface Intervention {
  id: string
  kind: InterventionKind
  at: EpochMs
  paragraphIds: string[] // what it is about, reading order, at least one
  whyNow: WhyNow
}

/** 'expired': no answer before it was replaced or the session ended. */
export type InterventionResponse = 'accepted' | 'notNow' | 'expired'

/** One question of the buddy's quiz, as the server sends it: 3 options, `answer` is the index of the right one. */
export interface QuizQuestion {
  question: string
  options: string[]
  answer: number
}

/**
 * Session log, read by the session summary and the study export. Phase 2 saves it (events only) to the
 * PagePal server on this laptop, so a reload doesn't lose it.
 */
export type SessionEvent =
  | { type: 'sessionStarted'; at: EpochMs; docId: string }
  | { type: 'stateChanged'; at: EpochMs; state: AttentionState; reason: string }
  | { type: 'interventionOffered'; at: EpochMs; intervention: Intervention }
  | { type: 'interventionAnswered'; at: EpochMs; interventionId: string; response: InterventionResponse }
  | { type: 'quizAnswered'; at: EpochMs; interventionId: string; correct: number; total: number }
  | { type: 'chatAsked'; at: EpochMs } // the time only: never the question or the answer
  | { type: 'paused'; at: EpochMs }
  | { type: 'resumed'; at: EpochMs }
  | { type: 'sessionEnded'; at: EpochMs }

/** A study session that hasn't ended, as the server keeps it. Its first event is sessionStarted. */
export interface OpenSession {
  id: string
  docId: string | null // null once its PDF has been removed; the log stays
  events: SessionEvent[]
}
