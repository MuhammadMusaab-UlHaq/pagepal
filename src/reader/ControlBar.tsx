import { useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import {
  BackIcon,
  FitWidthIcon,
  NextIcon,
  PreviousIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from '../components/icons.tsx'
import { ZOOM_MAX, ZOOM_MIN } from '../limits.ts'
import type { PdfControls, ZoomState } from '../pdf/pdfViewer.ts'
import { OffButton } from './OffButton.tsx'
import { ReaderPrefsPopover } from './ReaderPrefsPopover.tsx'

interface ControlBarProps {
  tools: React.ReactNode
  epub: boolean
  view: 'pdf' | 'text'
  hasText: boolean
  onToggleView: () => void
  controls: PdfControls | null // null until the pages show
  pageNumber: number
  textPage: number | null
  pageCount: number
  onGoToPage: (pageNumber: number) => void // from the page box
  backLabel: string | null // what Back says, such as "Back to page 3"; null with nothing to go back to
  onBack: () => void
  zoom: ZoomState | null
  outlineOpen: boolean
  onToggleOutline: () => void
  findOpen: boolean
  onToggleFind: () => void
  outlineButtonRef: RefObject<HTMLButtonElement | null>
  searchButtonRef: RefObject<HTMLButtonElement | null>
}

/**
 * The bar under the pages. Buttons that can't be used right now are aria-disabled rather than disabled, so
 * keyboard focus stays on them, and clicks on them are ignored.
 */
export function ControlBar({
  tools,
  epub,
  view,
  hasText,
  onToggleView,
  controls,
  pageNumber,
  textPage,
  pageCount,
  onGoToPage,
  backLabel,
  onBack,
  zoom,
  outlineOpen,
  onToggleOutline,
  findOpen,
  onToggleFind,
  outlineButtonRef,
  searchButtonRef,
}: ControlBarProps) {
  const [pageDraft, setPageDraft] = useState<string | null>(null) // what's typed in the page box, until it's used
  const [pageCountNotice, setPageCountNotice] = useState('') // read out after a page number the PDF doesn't have
  const backButtonRef = useRef<HTMLButtonElement>(null)
  const readerPrefsButtonRef = useRef<HTMLButtonElement>(null)
  const [readerPrefsOpen, setReaderPrefsOpen] = useState(false)

  const atFirstPage = !controls || pageNumber <= 1
  const atLastPage = !controls || pageNumber >= pageCount
  const atZoomMin = !controls || !zoom || zoom.scale <= ZOOM_MIN
  const atZoomMax = !controls || !zoom || zoom.scale >= ZOOM_MAX

  /** A whole number from 1 to pageCount goes to that page; anything else puts the current number back. */
  function goToTypedPage() {
    if (pageDraft === null) return
    const typed = pageDraft.trim()
    const page = Number(typed)
    if (/^\d+$/.test(typed) && page >= 1 && page <= pageCount) onGoToPage(page)
    else if (typed !== '') setPageCountNotice(`This PDF has ${pageCount} page${pageCount === 1 ? '' : 's'}.`)
    setPageDraft(null)
  }

  function back() {
    // With nothing left to go back to, the button is swapped for one that says so, which keeps the focus.
    const hadFocus = document.activeElement === backButtonRef.current
    flushSync(onBack)
    if (hadFocus) backButtonRef.current?.focus()
  }

  function onPageKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      const input = event.currentTarget
      // flushSync shows the page number first; changing the box's value afterwards would drop the selection.
      flushSync(goToTypedPage)
      input.select() // ready for the next number
    } else if (event.key === 'Escape' && pageDraft !== null) {
      event.stopPropagation() // this Escape only undoes the typing; the outline or search stays open
      setPageDraft(null)
    }
  }

  return (
    <div className="control-bar" role="group" aria-label="Reading controls" data-view={view}>
      <div className="control-group view-controls">
        {!epub && <div className="view-switch" role="group" aria-label="View">
          <button
            type="button"
            aria-pressed={view === 'pdf'}
            aria-keyshortcuts={hasText ? 'T' : undefined}
            title={hasText ? 'PDF view (T)' : 'PDF view'}
            onClick={() => view === 'text' && onToggleView()}
          >
            PDF
          </button>
          {hasText ? (
            <button
              type="button"
              aria-pressed={view === 'text'}
              aria-keyshortcuts="T"
              title="Text view (T)"
              onClick={() => view === 'pdf' && onToggleView()}
            >
              Text
            </button>
          ) : (
            <OffButton
              tipId="text-view-off"
              reason="Text view is off: PagePal found no readable text in this PDF."
              pressed={false}
            >
              Text
            </OffButton>
          )}
        </div>}
        <div className="reader-prefs-slot">
          <button
            ref={readerPrefsButtonRef}
            type="button"
            aria-label="Reading preferences"
            aria-expanded={readerPrefsOpen}
            aria-hidden={view === 'pdf' ? 'true' : undefined}
            tabIndex={view === 'pdf' ? -1 : 0}
            onClick={() => setReaderPrefsOpen((open) => !open)}
          >
            Aa
          </button>
          <ReaderPrefsPopover
            open={view === 'text' && readerPrefsOpen}
            onClose={() => setReaderPrefsOpen(false)}
            triggerRef={readerPrefsButtonRef}
          />
        </div>
      </div>
      {tools}
      <div className="control-group navigate-controls" role="group" aria-label="Navigate">
        <button
          ref={outlineButtonRef}
          type="button"
          className="pdf-only"
          aria-expanded={outlineOpen}
          aria-disabled={!controls || undefined}
          onClick={() => controls && onToggleOutline()}
        >
          Outline
        </button>
        {hasText ? (
          <button
            ref={searchButtonRef}
            type="button"
            className="pdf-only"
            aria-expanded={findOpen}
            aria-disabled={!controls || undefined}
            aria-keyshortcuts="Control+F /"
            title="Search (Ctrl+F or /)"
            onClick={() => controls && onToggleFind()}
          >
            Search
          </button>
        ) : (
          <OffButton tipId="search-off" reason="Search is off: PagePal found no readable text in this PDF.">
            Search
          </OffButton>
        )}
        {/* Not PDF-only: Back works in both views */}
        {backLabel ? (
          <button
            ref={backButtonRef}
            type="button"
            className="with-icon"
            aria-label={backLabel}
            title={backLabel}
            onClick={back}
          >
            <BackIcon />
            Back
          </button>
        ) : (
          <OffButton
            tipId="back-off"
            reason="Nothing to go back to. The outline, search, page box and links save your place here."
            className="with-icon"
            buttonRef={backButtonRef}
          >
            <BackIcon />
            Back
          </OffButton>
        )}
      </div>

      {view === 'text' && textPage !== null && (
        <span className="text-position">{epub ? `${Math.round(100*textPage/pageCount)}% read` : `Page ${textPage} of ${pageCount}`}</span>
      )}
      <div className="control-group page-zoom-controls pdf-only" role="group" aria-label="Page & Zoom">
        <button
          type="button"
          className="icon-button"
          aria-label="Previous page"
          title="Previous page ([)"
          aria-keyshortcuts="["
          aria-disabled={atFirstPage || undefined}
          onClick={() => !atFirstPage && controls?.turnPage(pageNumber - 1)}
        >
          <PreviousIcon />
        </button>
        <label htmlFor="page-number" className="visually-hidden">
          Page
        </label>
        <input
          id="page-number"
          className="page-input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-describedby="page-count"
          value={pageDraft ?? String(pageNumber)}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setPageDraft(event.target.value)
            setPageCountNotice('') // so the same notice is read out again next time
          }}
          onKeyDown={onPageKeyDown}
          onBlur={goToTypedPage}
        />
        <span id="page-count">of {pageCount}</span>
        <button
          type="button"
          className="icon-button"
          aria-label="Next page"
          title="Next page (])"
          aria-keyshortcuts="]"
          aria-disabled={atLastPage || undefined}
          onClick={() => !atLastPage && controls?.turnPage(pageNumber + 1)}
        >
          <NextIcon />
        </button>
      {/* Heard, not seen, so the bar never changes size */}
      <span className="visually-hidden" role="status">
        {pageCountNotice}
      </span>

        <button
          type="button"
          className="icon-button"
          aria-label="Zoom out"
          title="Zoom out"
          aria-disabled={atZoomMin || undefined}
          onClick={() => !atZoomMin && controls?.zoomOut()}
        >
          <ZoomOutIcon />
        </button>
        <span className="zoom-level">{zoom && `${Math.round(zoom.scale * 100)}%`}</span>
        <button
          type="button"
          className="icon-button"
          aria-label="Zoom in"
          title="Zoom in"
          aria-disabled={atZoomMax || undefined}
          onClick={() => !atZoomMax && controls?.zoomIn()}
        >
          <ZoomInIcon />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Fit width"
          title="Fit width"
          aria-disabled={!controls || undefined}
          onClick={() => controls?.fitWidth()}
        >
          <FitWidthIcon />
        </button>
      </div>

    </div>
  )
}
