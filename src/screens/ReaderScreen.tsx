import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import {
  ApiError,
  askAboutText,
  getDoc,
  getDocFile,
  getExplanation,
  saveMark,
  getQuiz,
  getRecap,
  listStudySessions,
  UNREACHABLE_MESSAGE,
} from '../api.ts'
import {
  locateParagraphInLayout,
  type ParagraphRect,
  type ViewportLayout,
} from '../attention/gaze.ts'
import { publishGazeDiag } from '../attention/gazeDiag.ts'
import * as session from '../attention/session.ts'
import { resetFocusMode, setFocusMode, useFocusMode } from '../focusMode.ts'
import { computeReadingProgress } from '../library/libraryHelpers.ts'
import { locationOfBox, paragraphAtLocation } from '../pdf/paragraphGeometry.ts'
import { loadPdfjs, PDFJS_DOCUMENT_OPTIONS } from '../pdf/pdfjs.ts'
import type { FindResult, JumpKind, PdfControls, ZoomState } from '../pdf/pdfViewer.ts'
import { BuddyPanel } from '../reader/BuddyPanel.tsx'
import { CameraDialog, type CameraDialogStep } from '../reader/CameraDialog.tsx'
import type { ChatPrefill, ChatTurn } from '../reader/ChatBox.tsx'
import { chatPages, chatParagraphIds } from '../reader/chatContext.ts'
import { HandControls } from '../reader/HandControls.tsx'
import { ReadingTools } from '../reader/ReadingTools.tsx'
import { ControlBar } from '../reader/ControlBar.tsx'
import { FindBar } from '../reader/FindBar.tsx'
import { GazeDebugOverlay } from '../reader/GazeDebugOverlay.tsx'
import { OutlinePanel, type OutlineItem } from '../reader/OutlinePanel.tsx'
import { buddyTrouble, chatNoText, type BuddyAnswer } from '../reader/offerText.ts'
import { PdfView } from '../reader/PdfView.tsx'
import { savePositionNow, savePositionSoon } from '../reader/positionSaver.ts'
import { SessionControls } from '../reader/SessionControls.tsx'
import { StudyingStatusPill } from '../reader/StudyingStatusPill.tsx'
import { isReaderShortcutAllowed } from '../reader/readerShortcuts.ts'
import type { Epub } from '../reader/epub.ts'
import { TextView, type TextStart } from '../reader/TextView.tsx'
import { useSession } from '../reader/useSession.ts'
import { placeToReturnTo, type Place, type ViewSwitch } from '../reader/viewSwitch.ts'
import { LIBRARY_PATH, navigate, summaryPath } from '../router.ts'
import { useDropGuard } from '../useDropGuard.ts'
import type { Box, Intervention, InterventionKind, Paragraph, PdfLocation, ReadingPosition, StudyDoc, Zoom } from '../types.ts'

/**
 * How long deliberate navigation waits for the paragraph change it causes. A jump that lands on the paragraph
 * already being read causes none, and the student's next real scroll mustn't count as a jump instead.
 */
const JUMP_REPORT_WAIT_MS = 1000
const BACK_STACK_MAX = 50 // places kept for Back

// pageNumber is the page the page box showed there, which can differ from the page the place starts on.
interface BackPlace {
  place: Place
  pageNumber: number | null
}

interface ReaderScreenProps {
  docId: string
  initialParagraphId: string | null
}

type Load =
  | { status: 'loading' }
  | { status: 'notFound' }
  | { status: 'unreachable' }
  | { status: 'cantShow'; name: string }
  | { status: 'ready'; opened: OpenedDoc }

interface OpenedDoc {
  doc: StudyDoc
  position: ReadingPosition | null // where the student stopped last time
  epub?: Epub
  pdfDocument: PDFDocumentProxy | null
  outline: OutlineItem[] | null // the PDF's own; null when it has none
}

export function ReaderScreen({ docId, initialParagraphId }: ReaderScreenProps) {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0) // "Try again" loads the doc again
  const dropMessage = useDropGuard()

  useEffect(() => {
    let ignore = false // StrictMode runs effects twice in development
    let task: PDFDocumentLoadingTask | null = null

    /** Null when the reader closed while it was loading. */
    async function open(): Promise<Load | null> {
      let found: [{ doc: StudyDoc; position: ReadingPosition | null }, Uint8Array]
      try {
        found = await Promise.all([getDoc(docId), getDocFile(docId)])
      } catch (error) {
        // After a 401, App shows the sign-in screen instead, so the answer here is never seen.
        return error instanceof ApiError && error.status === 404 ? { status: 'notFound' } : { status: 'unreachable' }
      }
      const [{ doc, position }, data] = found
      try {
        if (doc.format === 'epub') {
          const { parseBook } = await import('../reader/epub.ts')
          if (ignore) return null
          const epub = parseBook(data, doc.name)
          return {status:'ready', opened:{ doc, position, epub, pdfDocument:null, outline:null }}
        }
        const pdfjs = await loadPdfjs()
        if (ignore) return null
        task = pdfjs.getDocument({ data, ...PDFJS_DOCUMENT_OPTIONS })
        const pdfDocument = await task.promise
        const outline: OutlineItem[] | null = await pdfDocument.getOutline().catch(() => null)
        return { status: 'ready', opened: { doc, position, pdfDocument, outline } }
      } catch (error) {
        if (ignore) return null
        console.error(error)
        return { status: 'cantShow', name: doc.name }
      }
    }

    void open().then((result) => {
      if (result && !ignore) setLoad(result)
    })
    return () => {
      ignore = true
      void task?.destroy() // also destroys the document and ends its worker
    }
  }, [docId, attempt])

  function tryAgain() {
    setLoad({ status: 'loading' })
    setAttempt((count) => count + 1)
  }

  if (load.status === 'ready') {
    const { name } = load.opened.doc
    return (
      <>
        <Reader
          opened={load.opened}
          initialParagraphId={initialParagraphId}
          onCantShow={() => setLoad({ status: 'cantShow', name })}
          dropMessage={dropMessage}
        />
      </>
    )
  }
  return (
    <>
      <LoadMessage load={load} onTryAgain={tryAgain} />
      <DropGuardMessage message={dropMessage} />
    </>
  )
}

function DropGuardMessage({ message }: { message: string }) {
  return message ? <p className="drop-guard-message" role="status" aria-live="polite">{message}</p> : null
}

/** Shown in the reader's place while the doc loads, or when it can't be shown. */
function LoadMessage({ load, onTryAgain }: { load: Exclude<Load, { status: 'ready' }>; onTryAgain: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  let title = 'PagePal'
  if (load.status === 'unreachable') title = "PagePal isn't responding"
  if (load.status === 'cantShow') title = `${load.name} – PagePal`

  useEffect(() => {
    document.title = title
    headingRef.current?.focus()
  }, [load.status, title])

  if (load.status === 'loading') {
    return (
      <main className="loading-screen">
        <p className="loading-status" role="status">Opening your document…</p>
      </main>
    )
  }

  const backToLibrary = (primary: boolean) => (
    <button type="button" className={primary ? 'primary' : undefined} onClick={() => navigate(LIBRARY_PATH)}>
      Back to library
    </button>
  )
  return (
    <main className="message-screen reader-message">
      {load.status === 'notFound' && (
        <>
          <h1 ref={headingRef} tabIndex={-1}>
            This document isn't in your library any more.
          </h1>
          <div className="actions">{backToLibrary(true)}</div>
        </>
      )}
      {load.status === 'unreachable' && (
        <>
          <h1 ref={headingRef} tabIndex={-1}>
            PagePal isn't responding
          </h1>
          <p>{UNREACHABLE_MESSAGE}</p>
          <div className="actions">
            <button type="button" className="primary" onClick={onTryAgain}>
              Try again
            </button>
            {backToLibrary(false)}
          </div>
        </>
      )}
      {load.status === 'cantShow' && (
        <>
          <h1 ref={headingRef} tabIndex={-1}>
            {load.name}
          </h1>
          <p>PagePal couldn't show this document. The file may be damaged.</p>
          <div className="actions">{backToLibrary(true)}</div>
        </>
      )}
    </main>
  )
}

interface ReaderProps {
  opened: OpenedDoc
  initialParagraphId: string | null
  onCantShow: () => void
  dropMessage: string
}

/** The title, the page area and the control bar, with the buddy and Messages on the right. */
function Reader({ opened, initialParagraphId, onCantShow, dropMessage }: ReaderProps) {
  const { doc, position, pdfDocument, outline, epub } = opened
  const initialParagraph =
    initialParagraphId === null
      ? null
      : doc.sections.flatMap((section) => section.paragraphs).find((paragraph) => paragraph.id === initialParagraphId) ??
        null
  const initialTextParagraphId =
    initialParagraph?.id ?? (position?.view === 'text' ? position.paragraphId : null)
  const initialZoom: Zoom = position?.view === 'text' ? position.zoom : position?.location.zoom ?? 'page-width'
  const hasText = doc.sections.some((section) => section.paragraphs.length > 0)
  const [view, setView] = useState<'pdf' | 'text'>(epub || (position?.view === 'text' && hasText) ? 'text' : 'pdf')
  const [pdfStart, setPdfStart] = useState(
    !epub && initialParagraph !== null
      ? locationOfBox(initialParagraph.boxes[0], initialZoom)
      : position?.view === 'pdf'
        ? position.location
        : null,
  )
  const [textStart, setTextStart] = useState<TextStart | null>(
    initialTextParagraphId === null ? null : { paragraphId: initialTextParagraphId },
  )
  const [controls, setControls] = useState<PdfControls | null>(null) // null until the pages show
  const [pageNumber, setPageNumber] = useState(pdfStart?.pageNumber ?? 1)
  const [zoom, setZoom] = useState<ZoomState | null>(null)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [findResult, setFindResult] = useState<FindResult | null>(null)
  const [activeTextParagraphId, setActiveTextParagraphId] = useState<string | null>(initialTextParagraphId)
  const [textPage, setTextPage] = useState<number | null>(
    initialParagraph?.page ?? (position?.view === 'text' ? position.page ?? null : null),
  )
  const [marks, setMarks] = useState(doc.marks ?? [])
  const [chosen, setChosen] = useState<string | null>(null)
  const [match, setMatch] = useState<string | null>(null)
  const [backStack, setBackStack] = useState<BackPlace[]>([]) // where each jump in this view started, latest last
  const [saveFailing, setSaveFailing] = useState(false)
  const [startFailing, setStartFailing] = useState(false)
  const [summaryFailing, setSummaryFailing] = useState(false)
  const [focusBuddyHidden, setFocusBuddyHidden] = useState(true)
  const [normalBuddyHidden, setNormalBuddyHidden] = useState(() => window.matchMedia('(max-width: 1000px)').matches)
  const [cameraDialogStep, setCameraDialogStep] = useState<CameraDialogStep | null>(null)
  const [cameraDialogFromStart, setCameraDialogFromStart] = useState(false)
  const [cameraDialogCalibrate, setCameraDialogCalibrate] = useState(false)
  const openedFromCheck = useRef(false)
  const cameraDialogFromPill = useRef(false)
  // The offer said Yes to, until the next or Close
  const [accepted, setAccepted] = useState<Intervention | null>(null)
  const [answer, setAnswer] = useState<BuddyAnswer | null>(null) // the buddy's answer to `accepted`
  const answerRequest = useRef<AbortController | null>(null) // the Groq call in flight, if any
  const [notNow, setNotNow] = useState<InterventionKind | null>(null) // until the next offer or a change of session
  const [chat, setChat] = useState<ChatTurn | null>(null) // the chat question and its answer, until Clear or the next
  const [chatPrefill, setChatPrefill] = useState<ChatPrefill | null>(null)
  const chatPrefillNonce = useRef(0)
  const chatRequest = useRef<AbortController | null>(null) // the chat call in flight, if any
  const lastChat = useRef<ChatAsk | null>(null) // for Try again: the same question about the same text
  const sessionNow = useSession()
  const readerGone = useRef(new AbortController()) // aborted when the reader closes
  const lastLocation = useRef(pdfStart) // the PDF view's latest place, carried into Text view
  const lastParagraphId = useRef(initialTextParagraphId) // Text view's latest paragraph, carried into the PDF view
  // Feeds the session's rereading and end-of-section rules. undefined until the view showing now first reports.
  const reportedParagraphId = useRef<string | null | undefined>(undefined)
  const nextChangeIsJump = useRef(true) // opening the PDF lands somewhere, as a jump does
  const jumpExpiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The PDF view's zoom. Text view keeps it, and saves it with its own place, for when the pages show again.
  const pdfZoom = useRef<Zoom>(initialZoom)
  const lastSwitch = useRef<ViewSwitch | null>(null)
  const findOpener = useRef<Element | null>(null) // had focus when the search bar opened
  const findPlaceSaved = useRef(false) // since the search bar opened, for Back
  const focusOnOpen = useRef(true) // until the view the reader opened with first shows
  const pagesRef = useRef<HTMLDivElement>(null)
  const textViewRef = useRef<HTMLDivElement>(null)
  const sessionButtonRef = useRef<HTMLButtonElement>(null)
  const undoButtonRef = useRef<HTMLButtonElement>(null)
  const cameraToggleRef = useRef<HTMLButtonElement>(null)
  const studyingPillRef = useRef<HTMLButtonElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const outlineButtonRef = useRef<HTMLButtonElement>(null)
  const searchButtonRef = useRef<HTMLButtonElement>(null)
  const focusMode = useFocusMode()
  const buddyCollapsed = focusMode ? focusBuddyHidden : normalBuddyHidden
  const setBuddyCollapsed = focusMode ? setFocusBuddyHidden : setNormalBuddyHidden

  useLayoutEffect(() => () => resetFocusMode(), [])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1000px)')
    const onChange = (event: MediaQueryListEvent) => setNormalBuddyHidden(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    document.title = `${doc.name} – PagePal`
  }, [doc.name])

  // The pages take focus when the reader opens, so the keyboard scrolls them straight away. The PDF view's
  // pages stay hidden, and can't take focus, until their place is restored.
  useEffect(() => {
    if (!focusOnOpen.current || (view === 'pdf' && !controls)) return
    focusOnOpen.current = false
    // Not if the student has already put focus somewhere, such as the control bar while the pages loaded.
    if (document.activeElement !== null && document.activeElement !== document.body) return
    const pages = view === 'pdf' ? pagesRef.current : textViewRef.current
    pages?.focus({ preventScroll: true })
  }, [view, controls])

  // Where the view showing now has its paragraphs on screen, for the camera's gaze. The reader only answers
  // "which paragraph is at this point"; it never sees where the student looks. Rects are cached and refreshed
  // on scroll/resize/zoom (or every 500 ms for lazy pdf.js page mounts) to avoid per-frame DOM layout queries.
  useEffect(() => {
    const container = view === 'text' ? textViewRef.current : pagesRef.current
    if (!container || (view === 'pdf' && !controls) || outlineOpen) {
      session.setParagraphLocator(null)
      publishGazeDiag({ layout: null })
      return
    }
    const LAYOUT_CACHE_MAX_AGE_MS = 500
    let cached: ViewportLayout | null = null
    let cachedAt = 0
    let dirty = true
    const invalidate = () => {
      dirty = true
    }
    const getLayout = (): ViewportLayout | null => {
      const now = performance.now()
      if (dirty || !cached || now - cachedAt >= LAYOUT_CACHE_MAX_AGE_MS) {
        cached =
          view === 'text'
            ? textViewportLayout(container)
            : controls
              ? pdfViewportLayout(container, controls, doc.sections)
              : null
        cachedAt = now
        dirty = false
      }
      return cached
    }
    container.addEventListener('scroll', invalidate, { passive: true })
    window.addEventListener('resize', invalidate, { passive: true })
    session.setParagraphLocator((x, y) => {
      const layout = getLayout()
      publishGazeDiag({ layout })
      return layout ? locateParagraphInLayout({ x, y }, layout) : null
    })
    return () => {
      container.removeEventListener('scroll', invalidate)
      window.removeEventListener('resize', invalidate)
      session.setParagraphLocator(null)
      publishGazeDiag({ layout: null })
    }
  }, [view, controls, doc.sections, zoom, outlineOpen, findOpen])

  // Leaving the reader, closing the tab or switching away from it sends the place straight away.
  useEffect(() => {
    const saveNow = () => void savePositionNow()
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') saveNow()
    }
    window.addEventListener('pagehide', saveNow)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pagehide', saveNow)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      saveNow()
    }
  }, [])

  // Opening a document is reading activity too: update its saved position timestamp even before the student moves.
  useEffect(() => {
    if (initialParagraph !== null) {
      if (view === 'pdf') {
        savePlace({
          view: 'pdf',
          location: pdfStart ?? locationOfBox(initialParagraph.boxes[0], initialZoom),
        })
      } else {
        savePlace({
          view: 'text',
          paragraphId: initialParagraph.id,
          zoom: initialZoom,
          page: initialParagraph.page,
        })
      }
    } else if (position !== null) {
      savePlace(position)
    } else if (view === 'pdf') {
      savePlace({ view: 'pdf', location: pdfStart ?? { pageNumber: 1, left: 0, top: 0, zoom: 'page-width' } })
    } else {
      const first = doc.sections.find((section) => section.paragraphs.length > 0)?.paragraphs[0]
      if (first) savePlace({ view: 'text', paragraphId: first.id, zoom: pdfZoom.current, page: first.page })
    }
    // The mount-time place is intentional; later saves come from movement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // An open session comes back paused. Leaving the reader pauses this PDF's session.
  useEffect(() => {
    const gone = new AbortController()
    readerGone.current = gone
    // If the server can't be asked, Start session still works: it ends whatever session is open there.
    session.loadOpenSession().catch(() => {})
    return () => {
      gone.abort()
      clearTimeout(jumpExpiry.current)
      const { status, docId } = session.getSnapshot()
      if (status === 'running' && docId === doc.id) session.pause()
      session.readerClosed()
    }
  }, [doc.id])

  // A new offer takes the place of the last one's placeholder, or of "not now".
  useEffect(() => {
    let lastStatus = session.getSnapshot().status
    return session.subscribe(() => {
      const { offer, status } = session.getSnapshot()
      if (offer) {
        closeAccepted()
        setNotNow(null)
      }
      if (status !== lastStatus) {
        lastStatus = status
        setNotNow(null)
      }
    })
  }, [])

  const onWindowKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || cameraDialogStep !== null) return // modal: its Escape closes it, and nothing else
    const ctrlOrCmd = (event.ctrlKey || event.metaKey) && !event.altKey
    const key = event.key.toLowerCase()
    // ReadingTools handles search in Text view.
    if (view === 'text' && ((ctrlOrCmd && (key === 'f' || key === 'g')) || event.key === 'F3')) {
      session.browserFindKeyPressed()
      return
    }
    if (ctrlOrCmd && key === 'f') {
      // A PDF without readable text has nothing to search.
      if (view !== 'pdf' || !controls || !hasText) return
      event.preventDefault()
      if (!findOpen) openFind()
      else {
        findInputRef.current?.focus()
        findInputRef.current?.select()
      }
    } else if (event.key === 'Escape') {
      if (outlineOpen) closeOutline()
      else if (findOpen) closeFind()
    }
  })

  useEffect(() => {
    window.addEventListener('keydown', onWindowKeyDown)
    return () => window.removeEventListener('keydown', onWindowKeyDown)
  }, [])

  function savePlace(place: ReadingPosition) {
    savePositionSoon(
      doc.id,
      place,
      () => setSaveFailing(true),
      () => setSaveFailing(false),
    )
  }

  function onLocationChange(location: PdfLocation) {
    lastLocation.current = location
    pdfZoom.current = location.zoom
    noteLanding({ view: 'pdf', location })
    savePlace({ view: 'pdf', location })
    reportParagraph(paragraphAtLocation(doc.sections, location)?.id ?? null)
  }

  function onParagraphChange(paragraphId: string) {
    lastParagraphId.current = paragraphId
    setActiveTextParagraphId(paragraphId)
    setChosen(null)
    noteLanding({ view: 'text', paragraphId })
    const page = findParagraph(paragraphId)?.page
    setTextPage(page ?? null)
    savePlace(page === undefined
      ? { view: 'text', paragraphId, zoom: pdfZoom.current }
      : { view: 'text', paragraphId, zoom: pdfZoom.current, page })
    reportParagraph(paragraphId)
  }

  /** Tells the session about the paragraph on the reading line: the first one a view reports, then each change. */
  function reportParagraph(paragraphId: string | null) {
    if (paragraphId === reportedParagraphId.current) return
    reportedParagraphId.current = paragraphId
    const jump = nextChangeIsJump.current
    nextChangeIsJump.current = false
    clearTimeout(jumpExpiry.current)
    session.paragraphChanged(paragraphId, jump)
  }

  /**
   * Deliberate navigation (outline, search, links, the page box, zoom, the view switch and the buddy's own
   * jumps) marks the paragraph change it causes as a jump, which never counts as rereading. Previous and Next
   * page are ordinary reading. A view that has just opened keeps the mark until it first reports, however long
   * its pages take.
   */
  function markJump({ untilReport = false } = {}) {
    nextChangeIsJump.current = true
    clearTimeout(jumpExpiry.current)
    if (untilReport) return
    jumpExpiry.current = setTimeout(() => {
      nextChangeIsJump.current = false
    }, JUMP_REPORT_WAIT_MS)
  }

  /**
   * The PDF view is about to move on purpose. Links, outline items and search matches move it only once pdf.js
   * has found where to, so Back starts here.
   */
  function onPdfJump(kind: JumpKind) {
    if (kind === 'link' || kind === 'outline') saveBackPlace()
    if (kind === 'match' && !findPlaceSaved.current) {
      findPlaceSaved.current = true
      saveBackPlace()
    }
    markJump()
  }

  /** Before a deliberate jump in the view showing now, so Back can return here. */
  function saveBackPlace() {
    const here = currentPlace()
    if (!here) return
    const backPlace = { place: here, pageNumber: here.view === 'pdf' ? pageNumber : null }
    setBackStack((stack) => [...stack, backPlace].slice(-BACK_STACK_MAX))
  }

  /** Back to where the last jump started. That is a jump too, but not one Back returns from. */
  function goBack() {
    const place = backStack.at(-1)?.place
    if (!place) return
    setBackStack(backStack.slice(0, -1))
    if (place.view === 'text') {
      markJump()
      setTextStart({ paragraphId: place.paragraphId })
    } else {
      controls?.goToLocation(place.location) // marks its own jump
    }
  }

  function goToPage(pageNumber: number) {
    if (!controls) return
    saveBackPlace()
    controls.goToPage(pageNumber)
  }

  /** The first place a view reports after a switch is where the switch landed. */
  function noteLanding(place: Place) {
    if (lastSwitch.current?.landed === null) lastSwitch.current.landed = place
  }

  /**
   * The other view opens at the paragraph the student was reading, or exactly where they came from if they
   * haven't moved since the last switch. Focus stays on the button pressed. `textParagraphId` opens Text view
   * at that paragraph instead.
   */
  function toggleView(textParagraphId: string | null = null) {
    if (epub) return
    setControls(null)
    setOutlineOpen(false)
    setFindOpen(false)
    setFindResult(null)
    setBackStack([])
    focusOnOpen.current = false
    reportedParagraphId.current = undefined
    markJump({ untilReport: true })
    const here = currentPlace()
    const back = here && placeToReturnTo(lastSwitch.current, here)
    lastSwitch.current = here && { from: here, landed: null }
    if (view === 'pdf') {
      const paragraph = lastLocation.current && paragraphAtLocation(doc.sections, lastLocation.current)
      const start = textParagraphId ?? (back?.view === 'text' ? back.paragraphId : (paragraph?.id ?? null))
      setTextStart(start === null ? null : { paragraphId: start })
      setView('text')
      return
    }

    const paragraph = lastParagraphId.current === null ? null : findParagraph(lastParagraphId.current)
    let location = paragraph ? locationOfBox(paragraph.boxes[0], pdfZoom.current) : null
    if (back?.view === 'pdf') location = back.location
    lastLocation.current = location
    setPdfStart(location)
    setPageNumber(location?.pageNumber ?? 1)
    setView('pdf')
  }

  function toggleFocusMode() {
    markJump()
    if (!focusMode) setFocusBuddyHidden(true)
    setFocusMode(!focusMode)
  }

  function onPageAreaKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const target = event.nativeEvent.target
    const allowed = isReaderShortcutAllowed({
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      repeat: event.repeat,
      target: target instanceof HTMLElement ? target : null,
    })
    if (!allowed) return
    const key = event.key.toLowerCase()
    if (key === 't' && hasText && !epub) {
      event.preventDefault()
      toggleView()
    } else if (key === 'f') {
      event.preventDefault()
      toggleFocusMode()
    } else if (view === 'pdf' && controls && (event.key === '[' || event.key === ']')) {
      event.preventDefault()
      controls.turnPage(pageNumber + (event.key === '[' ? -1 : 1))
    } else if (view === 'pdf' && event.key === '/' && controls && hasText) {
      event.preventDefault()
      openFind()
    }
  }

  function findParagraph(paragraphId: string): Paragraph | null {
    for (const section of doc.sections) {
      const paragraph = section.paragraphs.find((candidate) => candidate.id === paragraphId)
      if (paragraph) return paragraph
    }
    return null
  }

  /** Brings a paragraph to the top of the view showing now. */
  function goToParagraph(paragraphId: string) {
    const paragraph = findParagraph(paragraphId)
    if (!paragraph || (view === 'pdf' && !controls)) return
    saveBackPlace()
    if (view === 'text') {
      markJump()
      setTextStart({ paragraphId })
      return
    }
    controls?.goToLocation(locationOfBox(paragraph.boxes[0], pdfZoom.current)) // marks its own jump
  }

  /** First time asks whether to use the camera; when chosen 'on', opens the camera check alongside starting. */
  function pressStart() {
    openedFromCheck.current = false
    setCameraDialogCalibrate(false)
    setCameraDialogFromStart(true)
    if (sessionNow.cameraChoice === 'notAsked') {
      setCameraDialogStep('ask')
      return
    }
    if (sessionNow.cameraChoice === 'on') {
      setCameraDialogStep('check')
      void startSession().then((started) => {
        if (!started) setCameraDialogStep(null)
      })
      return
    }
    void startSession()
  }

  function changeCameraOn(on: boolean, fromPill = false) {
    openedFromCheck.current = fromPill && on && sessionStatus === 'running'
    cameraDialogFromPill.current = openedFromCheck.current
    setCameraDialogCalibrate(false)
    setCameraDialogFromStart(false)
    session.setCameraOn(on)
    if (on && sessionStatus === 'running') setCameraDialogStep('check')
  }

  function openCameraCheck(fromPill = false, calibrate = false) {
    openedFromCheck.current = true
    cameraDialogFromPill.current = fromPill
    setCameraDialogCalibrate(calibrate)
    setCameraDialogFromStart(false)
    session.checkingCamera()
    setCameraDialogStep('check')
  }

  function skipCameraThisSession() {
    const moveFocusToToggle = openedFromCheck.current
    const returnTarget = cameraDialogFromPill.current ? studyingPillRef.current : cameraToggleRef.current
    openedFromCheck.current = false
    flushSync(() => session.skipCamera())
    if (moveFocusToToggle) returnTarget?.focus()
  }

  /** False if the session didn't start. */
  async function startSession(): Promise<boolean> {
    setStartFailing(false)
    closeAccepted()
    setNotNow(null)
    try {
      await session.start(doc, readerGone.current.signal)
      return true
    } catch (error) {
      // After a 401, App shows the sign-in screen instead.
      if (!(error instanceof ApiError && error.status === 401)) setStartFailing(true)
      return false
    }
  }

  function chooseCamera(useCamera: boolean): Promise<boolean> {
    session.setCameraOn(useCamera)
    return startSession()
  }

  /** The Undo button goes away, so focus moves to Pause or Resume. */
  function undoEnd() {
    flushSync(() => session.undoEnd(doc))
    sessionButtonRef.current?.focus()
  }

  /**
   * A recap goes back to where the student was and an explanation opens Text view at the paragraph, while the
   * buddy writes its answer into the card. A quiz stays put.
   */
  function acceptOffer({ intervention }: session.SessionOffer) {
    session.answer(intervention.id, 'accepted')
    setAccepted(intervention)
    setNotNow(null)
    writeAnswer(intervention)
    const { kind, paragraphIds } = intervention
    if (kind === 'recap') {
      goToParagraph(paragraphIds[paragraphIds.length - 1])
    } else if (kind === 'explain') {
      if (view === 'pdf') toggleView(paragraphIds[0])
      else goToParagraph(paragraphIds[0])
    }
  }

  /**
   * Asks Groq for the answer. Started from Yes or Try again, never from an effect, so text goes to Groq only
   * when the student asked for it (and React's development double-run can't send it twice).
   */
  function writeAnswer({ kind, paragraphIds }: Intervention) {
    answerRequest.current?.abort()
    const request = new AbortController()
    answerRequest.current = request
    const signal = AbortSignal.any([request.signal, readerGone.current.signal])
    setAnswer({ status: 'writing' })
    const ask = { docId: doc.id, paragraphIds }
    const write: Promise<BuddyAnswer> =
      kind === 'quiz'
        ? getQuiz(ask, signal).then((questions) => ({ status: 'quiz', questions }))
        : (kind === 'recap' ? getRecap(ask, signal) : getExplanation(ask, signal)).then((text) => ({ status: 'done', text }))
    write.then(
      (written) => {
        if (!signal.aborted) setAnswer(written)
      },
      (error: unknown) => {
        // After a 401, App shows the sign-in screen instead.
        if (!signal.aborted) setAnswer({ status: 'failed', trouble: buddyTrouble(error, kind) })
      },
    )
  }

  /** Stops any answer still being written: its card is gone. */
  function closeAccepted() {
    answerRequest.current?.abort()
    answerRequest.current = null
    setAccepted(null)
    setAnswer(null)
  }

  /**
   * A chat question is about the pages with text on screen, worked out when Ask is pressed, so they never change
   * under an answer. Only the time is logged.
   */
  function askChat(question: string) {
    const onScreenIds = onScreenParagraphIds()
    const pages = chatPages(doc.sections, onScreenIds, reportedParagraphId.current ?? null, view === 'pdf' ? pageNumber : null)
    const ask = { question, pages, paragraphIds: chatParagraphIds(doc.sections, pages, onScreenIds) }
    lastChat.current = ask
    if (ask.paragraphIds.length > 0) session.chatAsked()
    writeChat(ask)
  }

  /** Asks Groq, from Ask or Try again only, like writeAnswer(). A new question stops the one before. */
  function writeChat({ question, pages, paragraphIds }: ChatAsk) {
    chatRequest.current?.abort()
    chatRequest.current = null
    if (paragraphIds.length === 0) {
      setChat({ question, pages, answer: { status: 'failed', trouble: chatNoText(pages) } })
      return
    }
    const request = new AbortController()
    chatRequest.current = request
    const signal = AbortSignal.any([request.signal, readerGone.current.signal])
    setChat({ question, pages, answer: { status: 'writing' } })
    askAboutText({ docId: doc.id, paragraphIds }, question, signal).then(
      (text) => {
        if (!signal.aborted) setChat({ question, pages, answer: { status: 'done', text } })
      },
      (error: unknown) => {
        // After a 401, App shows the sign-in screen instead.
        if (!signal.aborted) setChat({ question, pages, answer: { status: 'failed', trouble: buddyTrouble(error, 'chat') } })
      },
    )
  }

  /** The paragraphs showing in the view now, from the same layout the camera's gaze uses; empty before it shows. */
  function onScreenParagraphIds(): string[] {
    const layout =
      view === 'text'
        ? textViewRef.current && textViewportLayout(textViewRef.current)
        : pagesRef.current && controls && pdfViewportLayout(pagesRef.current, controls, doc.sections)
    return layout ? layout.paragraphs.map((paragraph) => paragraph.id) : []
  }

  /**
   * Makes the end final (as leaving the PDF would) and waits for the log to reach the server, then opens the
   * summary of this PDF's newest session: the one just ended.
   */
  async function seeSummary() {
    setSummaryFailing(false)
    await session.end()
    try {
      const [newest] = await listStudySessions(doc.id)
      if (newest) navigate(summaryPath(newest.id))
    } catch {
      setSummaryFailing(true) // after a 401, App shows the sign-in screen instead
    }
  }

  function clearChat() {
    chatRequest.current?.abort()
    chatRequest.current = null
    lastChat.current = null
    setChat(null)
  }

  function prefillChat(question: string) {
    chatPrefillNonce.current += 1
    setChatPrefill({ text: question, nonce: chatPrefillNonce.current })
  }

  function currentPlace(): Place | null {
    if (view === 'pdf') return lastLocation.current && { view: 'pdf', location: lastLocation.current }
    return lastParagraphId.current === null ? null : { view: 'text', paragraphId: lastParagraphId.current }
  }

  function openFind() {
    findOpener.current = document.activeElement
    findPlaceSaved.current = false
    setFindResult(null)
    setFindOpen(true)
  }

  function closeFind() {
    controls?.closeFind()
    setFindOpen(false)
    setFindResult(null)
    // Focus would go with the bar, so it goes back to where it was when the bar opened.
    if (document.activeElement?.closest('.find-bar')) {
      const opener = findOpener.current
      if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) opener.focus()
      else searchButtonRef.current?.focus()
    }
  }

  function closeOutline() {
    setOutlineOpen(false)
    if (document.activeElement?.closest('.outline-panel')) outlineButtonRef.current?.focus()
  }

  function chooseDestination(dest: string | unknown[]) {
    controls?.goToDestination(dest)
    setOutlineOpen(false)
    pagesRef.current?.focus({ preventScroll: true })
  }

  function chooseHeading(titleBox: Box) {
    if (controls) saveBackPlace()
    controls?.goToLocation(locationOfBox(titleBox, lastLocation.current?.zoom ?? 'page-width'))
    setOutlineOpen(false)
    pagesRef.current?.focus({ preventScroll: true })
  }

  // A session open on another PDF shows here as none: Start session ends it and starts one on this PDF.
  const sessionStatus = sessionNow.docId === doc.id ? sessionNow.status : 'none'
  const offer = sessionNow.docId === doc.id ? sessionNow.offer : null
  const canUndoEnd = sessionNow.docId === doc.id && sessionNow.canUndoEnd
  const otherPausedMinutes =
    sessionNow.docId !== doc.id && sessionNow.status === 'paused' ? sessionNow.activeMinutes : null
  const progress = computeReadingProgress(view === 'pdf' ? pageNumber : textPage, doc.pageCount)

  return (
    <div className={buddyCollapsed ? 'reader-layout buddy-collapsed' : 'reader-layout'}>
      <main className="reader-main">
        <div className="reader-title-row">
          <h1 className="reader-title" title={doc.name}>
            {doc.name}
          </h1>
          <StudyingStatusPill
            hasText={hasText}
            status={sessionStatus}
            activeMinutes={sessionNow.activeMinutes}
            camera={sessionNow.camera}
            choice={sessionNow.cameraChoice}
            cameraSkipped={sessionNow.docId === doc.id && sessionNow.cameraSkipped}
            faceMissing={sessionNow.docId === doc.id && sessionNow.faceMissing}
            gaze={sessionNow.gaze}
            triggerRef={studyingPillRef}
            onCheckCamera={() => openCameraCheck(true)}
            onCalibrate={() => openCameraCheck(true, true)}
            onCameraOn={(on) => changeCameraOn(on, true)}
          />
          {sessionStatus === 'running' && sessionNow.camera === 'on' && (
            <HandControls
              viewport={view === 'pdf' ? pagesRef : textViewRef}
              actions={{
                selected: view === 'text' ? chosen : null,
                offer: !buddyCollapsed ? offer?.intervention : undefined,
                layout: () => {
                  if (view === 'text' && textViewRef.current) return textViewportLayout(textViewRef.current).paragraphs
                  if (pagesRef.current && controls) return pdfViewportLayout(pagesRef.current,controls,doc.sections).paragraphs
                  return []
                },
                text: id => findParagraph(id)?.text,
                explain: id => {
                  if (session.getSnapshot().offer) return
                  const request: Intervention = {
                    id: crypto.randomUUID(), at: Date.now(), kind: 'explain', paragraphIds: [id],
                    whyNow: { detected: 'You chose a paragraph', threshold: 'Confirmed by you', action: 'Explain this paragraph' },
                  }
                  setBuddyCollapsed(false)
                  setAccepted(request)
                  setNotNow(null)
                  writeAnswer(request)
                },
                save: async id => {
                  const old = marks.find(item=>item.paragraphId===id)
                  if (old?.bookmark) return
                  const mark = { paragraphId:id, highlight:false, note:'', ...old, bookmark:true }
                  await saveMark(doc.id,mark)
                  setMarks(prev=>[mark,...prev.filter(item=>item.paragraphId!==id)])
                },
                respond: yes => {
                  if (!offer || session.getSnapshot().offer?.intervention.id !== offer.intervention.id) return
                  if (yes) acceptOffer(offer)
                  else {
                    session.answer(offer.intervention.id,'notNow')
                    setNotNow(offer.intervention.kind)
                  }
                },
                zoom: view==='pdf' && controls ? direction=>direction>0 ? controls.zoomIn() : controls.zoomOut() : undefined,
              }}
              blocked={cameraDialogStep !== null || outlineOpen || findOpen || (view === 'pdf' && !controls)}
              turn={view === 'pdf' ? direction => {
                const next = pageNumber + direction
                if (next < 1 || next > doc.pageCount) return 0
                const pages = pagesRef.current
                const page = pages?.querySelector('.page[data-page-number="' + next + '"]')
                if (pages && page) return page.getBoundingClientRect().top - pages.getBoundingClientRect().top
                controls?.turnPage(next)
                return 0
              } : undefined}
            />
          )}
          <button
            type="button"
            className="focus-mode-toggle with-icon"
            aria-pressed={focusMode}
            aria-label={focusMode ? 'Exit focus' : 'Focus'}
            aria-keyshortcuts="F"
            title={focusMode ? 'Exit focus (F)' : 'Focus (F)'}
            onClick={toggleFocusMode}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5" />
            </svg>
            <span>{focusMode ? 'Exit focus' : 'Focus'}</span>
          </button>
          <SessionControls
            status={sessionStatus}
            hasText={hasText}
            mainButtonRef={sessionButtonRef}
            undoButtonRef={undoButtonRef}
            onStart={pressStart}
            onPause={session.pause}
            onResume={() => session.resume(doc)}
            onEnd={session.endSoftly}
          />
        </div>
        <div
          className="reader-progress"
          role="progressbar"
          aria-label="Reading progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress === null ? 0 : Math.round(progress * 100)}
        >
          <span style={{ width: progress === null ? '0%' : `${progress * 100}%` }} />
        </div>
        <div className="page-area" onKeyDown={onPageAreaKeyDown}>
          {outlineOpen && controls && (
            <OutlinePanel
              outline={outline}
              sections={doc.sections}
              onChooseDestination={chooseDestination}
              onChooseHeading={chooseHeading}
              onClose={closeOutline}
            />
          )}
          {view === 'pdf' && pdfDocument ? (
            <PdfView
              pdfDocument={pdfDocument}
              start={pdfStart}
              label={`Pages of “${doc.name}”`}
              pagesRef={pagesRef}
              onReady={setControls}
              onFailure={onCantShow}
              onPageChange={setPageNumber}
              onZoomChange={setZoom}
              onLocationChange={onLocationChange}
              onFindResult={setFindResult}
              onJump={onPdfJump}
            />
          ) : (
            <TextView
              epub={epub}
              marks={marks}
              match={match}
              chosen={chosen}
              onChoose={(id) => { setChosen(id); setMatch(null) }}
              sections={doc.sections}
              start={textStart}
              label={`Text of “${doc.name}”`}
              viewRef={textViewRef}
              onParagraphChange={onParagraphChange}
              activeParagraphId={activeTextParagraphId}
              buddyCollapsed={buddyCollapsed}
              onAskSelection={prefillChat}
            />
          )}
        </div>
        {/* Below the pages, next to the Search button: opening it only shortens the page area from the bottom */}
        {findOpen && controls && (
          <FindBar result={findResult} inputRef={findInputRef} onFind={controls.find} onClose={closeFind} />
        )}
        <ControlBar
          epub={!!epub}
          tools={view==='text' && <ReadingTools doc={doc} current={activeTextParagraphId} selection={chosen}
            marks={marks} onMarks={setMarks} onMatch={setMatch}
            jump={id=>{setChosen(null);goToParagraph(id)}}
            follow={paragraphId=>{markJump();setTextStart({paragraphId})}} />}
          view={view}
          hasText={hasText}
          onToggleView={() => toggleView()}
          controls={controls}
          pageNumber={pageNumber}
          textPage={textPage}
          pageCount={doc.pageCount}
          onGoToPage={goToPage}
          backLabel={backLabel(backStack.at(-1))}
          onBack={goBack}
          zoom={zoom}
          outlineOpen={outlineOpen}
          onToggleOutline={() => (outlineOpen ? closeOutline() : setOutlineOpen(true))}
          findOpen={findOpen}
          onToggleFind={() => (findOpen ? closeFind() : openFind())}
          outlineButtonRef={outlineButtonRef}
          searchButtonRef={searchButtonRef}
        />
      </main>
      <BuddyPanel
        collapsed={buddyCollapsed}
        onToggleCollapsed={() => setBuddyCollapsed((collapsed) => !collapsed)}
        hasText={hasText}
        sections={doc.sections}
        status={sessionStatus}
        activeMinutes={sessionNow.activeMinutes}
        camera={sessionNow.camera}
        cameraChoice={sessionNow.cameraChoice}
        cameraSkipped={sessionNow.docId === doc.id && sessionNow.cameraSkipped}
        faceMissing={sessionNow.docId === doc.id && sessionNow.faceMissing}
        gaze={sessionNow.gaze}
        cameraToggleRef={cameraToggleRef}
        onCameraOn={changeCameraOn}
        onCheckCamera={openCameraCheck}
        otherPausedMinutes={otherPausedMinutes}
        endedAfterPauseLimit={sessionNow.endedAfterPauseLimit}
        offer={offer}
        canUndoEnd={canUndoEnd}
        accepted={sessionStatus === 'running' || sessionStatus === 'paused' ? accepted : null}
        answer={answer}
        onRetryAnswer={() => accepted && writeAnswer(accepted)}
        onQuizFinished={(correct, total) => accepted && session.quizAnswered(accepted.id, correct, total)}
        onReviewSection={() => {
          const paragraphId = accepted?.paragraphIds[0]
          if (paragraphId) goToParagraph(paragraphId)
        }}
        notNow={notNow}
        saveFailing={saveFailing}
        logFailing={sessionNow.logFailing}
        startFailing={startFailing}
        onYes={acceptOffer}
        onNotNow={({ intervention }) => {
          session.answer(intervention.id, 'notNow')
          setNotNow(intervention.kind)
        }}
        onCloseAccepted={closeAccepted}
        undoButtonRef={undoButtonRef}
        onUndoEnd={undoEnd}
        chat={chat}
        chatPrefill={chatPrefill}
        onAsk={askChat}
        onRetryChat={() => lastChat.current && writeChat(lastChat.current)}
        onClearChat={clearChat}
        onSeeSummary={() => void seeSummary()}
        summaryFailing={summaryFailing}
      />
      {cameraDialogStep !== null && (
        <CameraDialog
          initialStep={cameraDialogStep}
          fromStart={cameraDialogFromStart}
          initialCalibrate={cameraDialogCalibrate}
          dropMessage={dropMessage}
          camera={sessionNow.camera}
          gaze={sessionNow.gaze}
          onChoose={chooseCamera}
          onSkipSession={skipCameraThisSession}
          onCameraOff={() => session.setCameraOn(false)}
          onClose={() => {
            // Check camera goes once the camera is off, and the dialog would hand focus back to it.
            if (cameraDialogFromPill.current) studyingPillRef.current?.focus()
            else if (openedFromCheck.current && sessionNow.camera !== 'on') cameraToggleRef.current?.focus()
            openedFromCheck.current = false
            cameraDialogFromPill.current = false
            setCameraDialogCalibrate(false)
            setCameraDialogStep(null)
          }}
        />
      )}
      <DropGuardMessage message={cameraDialogStep === null ? dropMessage : ''} />
      {import.meta.env.DEV && <GazeDebugOverlay />}
    </div>
  )
}

function textViewportLayout(view: HTMLElement): ViewportLayout {
  const vr = view.getBoundingClientRect()
  const paragraphs: ParagraphRect[] = []
  let index = 0
  for (const el of view.querySelectorAll<HTMLElement>('[data-paragraph-id]')) {
    const id = el.dataset.paragraphId
    if (!id) continue
    const box = el.getBoundingClientRect()
    const currentIndex = index++
    if (box.bottom <= vr.top || box.top >= vr.bottom) continue
    paragraphs.push({ id, index: currentIndex, left: box.left, right: box.right, top: box.top, bottom: box.bottom })
  }
  return { viewport: { left: vr.left, right: vr.right, top: vr.top, bottom: vr.bottom }, paragraphs }
}

function pdfViewportLayout(
  container: HTMLElement,
  controls: PdfControls,
  sections: StudyDoc['sections'],
): ViewportLayout {
  const vr = container.getBoundingClientRect()
  const paragraphs: ParagraphRect[] = []
  let index = 0
  for (const section of sections) {
    for (const paragraph of section.paragraphs) {
      const currentIndex = index++
      for (const box of paragraph.boxes) {
        const rect = controls.boxToClientRect(box.page, box)
        if (!rect || rect.bottom <= vr.top || rect.top >= vr.bottom) continue
        paragraphs.push({
          id: paragraph.id,
          index: currentIndex,
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        })
      }
    }
  }
  return { viewport: { left: vr.left, right: vr.right, top: vr.top, bottom: vr.bottom }, paragraphs }
}

function backLabel(backPlace: BackPlace | undefined): string | null {
  if (!backPlace) return null
  return backPlace.pageNumber === null ? 'Back to your place' : `Back to page ${backPlace.pageNumber}`
}

/** What a chat question was asked about, kept for Try again. */
interface ChatAsk {
  question: string
  pages: number[]
  paragraphIds: string[]
}
