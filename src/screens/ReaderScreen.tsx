import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ApiError, getDoc, getDocFile, UNREACHABLE_MESSAGE } from '../api.ts'
import { locationOfBox, paragraphAtLocation } from '../pdf/paragraphGeometry.ts'
import { loadPdfjs, PDFJS_DOCUMENT_OPTIONS } from '../pdf/pdfjs.ts'
import type { FindResult, PdfControls, ZoomState } from '../pdf/pdfViewer.ts'
import { BuddyPanel } from '../reader/BuddyPanel.tsx'
import { ControlBar } from '../reader/ControlBar.tsx'
import { FindBar } from '../reader/FindBar.tsx'
import { OutlinePanel, type OutlineItem } from '../reader/OutlinePanel.tsx'
import { PdfView } from '../reader/PdfView.tsx'
import { savePositionNow, savePositionSoon } from '../reader/positionSaver.ts'
import { TextView } from '../reader/TextView.tsx'
import { placeToReturnTo, type Place, type ViewSwitch } from '../reader/viewSwitch.ts'
import { LIBRARY_PATH, navigate } from '../router.ts'
import type { Box, PdfLocation, ReadingPosition, StudyDoc, Zoom } from '../types.ts'

interface ReaderScreenProps {
  docId: string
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
  pdfDocument: PDFDocumentProxy
  outline: OutlineItem[] | null // the PDF's own; null when it has none
}

export function ReaderScreen({ docId }: ReaderScreenProps) {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0) // "Try again" loads the doc again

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
    return <Reader opened={load.opened} onCantShow={() => setLoad({ status: 'cantShow', name })} />
  }
  return <LoadMessage load={load} onTryAgain={tryAgain} />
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
      <main className="message-screen reader-message">
        <p role="status">Opening your PDF…</p>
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
            This PDF isn't in your library any more.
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
          <p>PagePal couldn't show this PDF. The file may be damaged.</p>
          <div className="actions">{backToLibrary(true)}</div>
        </>
      )}
    </main>
  )
}

interface ReaderProps {
  opened: OpenedDoc
  onCantShow: () => void
}

/** The title, the page area and the control bar, with the buddy and Messages on the right. */
function Reader({ opened, onCantShow }: ReaderProps) {
  const { doc, position, pdfDocument, outline } = opened
  const hasText = doc.sections.some((section) => section.paragraphs.length > 0)
  const [view, setView] = useState<'pdf' | 'text'>(position?.view === 'text' && hasText ? 'text' : 'pdf')
  const [pdfStart, setPdfStart] = useState(position?.view === 'pdf' ? position.location : null)
  const [textStart, setTextStart] = useState(position?.view === 'text' ? position.paragraphId : null)
  const [controls, setControls] = useState<PdfControls | null>(null) // null until the pages show
  const [pageNumber, setPageNumber] = useState(pdfStart?.pageNumber ?? 1)
  const [zoom, setZoom] = useState<ZoomState | null>(null)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [findResult, setFindResult] = useState<FindResult | null>(null)
  const [saveFailing, setSaveFailing] = useState(false)
  const lastLocation = useRef(pdfStart) // the PDF view's latest place, carried into Text view
  const lastParagraphId = useRef(textStart) // Text view's latest paragraph, carried into the PDF view
  // The PDF view's zoom. Text view keeps it, and saves it with its own place, for when the pages show again.
  const pdfZoom = useRef<Zoom>(position?.view === 'text' ? position.zoom : (pdfStart?.zoom ?? 'page-width'))
  const lastSwitch = useRef<ViewSwitch | null>(null)
  const findOpener = useRef<Element | null>(null) // had focus when the search bar opened
  const headingRef = useRef<HTMLHeadingElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const outlineButtonRef = useRef<HTMLButtonElement>(null)
  const searchButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    document.title = `${doc.name} – PagePal`
    headingRef.current?.focus()
  }, [doc.name])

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

  const onWindowKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
      // Text view has all the text on the page, so Chrome's own search is left to work there. A PDF without
      // readable text has nothing to search.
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
  }

  function onParagraphChange(paragraphId: string) {
    lastParagraphId.current = paragraphId
    noteLanding({ view: 'text', paragraphId })
    savePlace({ view: 'text', paragraphId, zoom: pdfZoom.current })
  }

  /** The first place a view reports after a switch is where the switch landed. */
  function noteLanding(place: Place) {
    if (lastSwitch.current?.landed === null) lastSwitch.current.landed = place
  }

  /**
   * The other view opens at the paragraph the student was reading, or exactly where they came from if they
   * haven't moved since the last switch. Focus stays on the button pressed.
   */
  function toggleView() {
    setControls(null)
    setOutlineOpen(false)
    setFindOpen(false)
    setFindResult(null)
    const here = currentPlace()
    const back = here && placeToReturnTo(lastSwitch.current, here)
    lastSwitch.current = here && { from: here, landed: null }
    if (view === 'pdf') {
      const paragraph = lastLocation.current && paragraphAtLocation(doc.sections, lastLocation.current)
      setTextStart(back?.view === 'text' ? back.paragraphId : (paragraph?.id ?? null))
      setView('text')
      return
    }
    const paragraph = doc.sections
      .flatMap((section) => section.paragraphs)
      .find((candidate) => candidate.id === lastParagraphId.current)
    let location = paragraph ? locationOfBox(paragraph.boxes[0], pdfZoom.current) : null
    if (back?.view === 'pdf') location = back.location
    lastLocation.current = location
    setPdfStart(location)
    setPageNumber(location?.pageNumber ?? 1)
    setView('pdf')
  }

  function currentPlace(): Place | null {
    if (view === 'pdf') return lastLocation.current && { view: 'pdf', location: lastLocation.current }
    return lastParagraphId.current === null ? null : { view: 'text', paragraphId: lastParagraphId.current }
  }

  function openFind() {
    findOpener.current = document.activeElement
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
    controls?.goToLocation(locationOfBox(titleBox, lastLocation.current?.zoom ?? 'page-width'))
    setOutlineOpen(false)
    pagesRef.current?.focus({ preventScroll: true })
  }

  return (
    <div className="reader-layout">
      <main className="reader-main">
        <h1 ref={headingRef} className="reader-title" tabIndex={-1} title={doc.name}>
          {doc.name}
        </h1>
        <div className="page-area">
          {outlineOpen && controls && (
            <OutlinePanel
              outline={outline}
              sections={doc.sections}
              onChooseDestination={chooseDestination}
              onChooseHeading={chooseHeading}
              onClose={closeOutline}
            />
          )}
          {view === 'pdf' ? (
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
            />
          ) : (
            <TextView
              sections={doc.sections}
              startParagraphId={textStart}
              label={`Text of “${doc.name}”`}
              onParagraphChange={onParagraphChange}
            />
          )}
        </div>
        {/* Below the pages, next to the Search button: opening it only shortens the page area from the bottom */}
        {findOpen && controls && (
          <FindBar result={findResult} inputRef={findInputRef} onFind={controls.find} onClose={closeFind} />
        )}
        <ControlBar
          view={view}
          hasText={hasText}
          onToggleView={toggleView}
          controls={controls}
          pageNumber={pageNumber}
          pageCount={pdfDocument.numPages}
          zoom={zoom}
          outlineOpen={outlineOpen}
          onToggleOutline={() => (outlineOpen ? closeOutline() : setOutlineOpen(true))}
          findOpen={findOpen}
          onToggleFind={() => (findOpen ? closeFind() : openFind())}
          outlineButtonRef={outlineButtonRef}
          searchButtonRef={searchButtonRef}
        />
      </main>
      <BuddyPanel hasText={hasText} saveFailing={saveFailing} />
    </div>
  )
}
