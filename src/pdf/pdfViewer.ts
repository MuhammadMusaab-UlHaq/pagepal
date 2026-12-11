// The PDF's real pages, shown with pdf.js's own viewer: sharp pages, selectable text, working links, search
// highlights and zoom. All the pdf.js viewer wiring lives here; the reader sees only PdfControls and PdfEvents.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { ZOOM_MAX, ZOOM_MIN } from '../limits.ts'
import type { PdfLocation, Zoom } from '../types.ts'
import { loadPdfjs, PDFJS_IMAGES_URL } from './pdfjs.ts'

/** Zoom in multiplies the zoom by this, and Zoom out divides by it. */
export const ZOOM_STEP = 1.25

const FIT_WIDTH = 'page-width'

type PageRef = Parameters<PDFDocumentProxy['getPageIndex']>[0] // pdf.js's reference to a page in the file

export interface ZoomState {
  scale: number // 1 = 100%
}

/** What moved the view on purpose: a link on the pages, an outline item, search going to a match, or anything else. */
export type JumpKind = 'link' | 'outline' | 'match' | 'other'

export interface FindResult {
  state: 'pending' | 'found' | 'notFound'
  current: number // 1-based; 0 while no match is selected
  total: number
}

export interface PdfEvents {
  onPageChange: (pageNumber: number) => void
  onZoomChange: (zoom: ZoomState) => void
  onLocationChange: (location: PdfLocation) => void
  onFindResult: (result: FindResult) => void
  onRenderError: (error: unknown) => void
  /**
   * Sent just before the view moves on purpose: to a page, a place, an outline item or link, a search match,
   * or by zooming or a new width. Not for Previous and Next page, which are ordinary reading.
   */
  onJump: (kind: JumpKind) => void
}

export interface PdfControls {
  goToPage: (pageNumber: number) => void
  /** Previous or Next page: like goToPage, but ordinary reading rather than a jump. */
  turnPage: (pageNumber: number) => void
  /** Scrolls to `location` at the current zoom; `location.zoom` is ignored. */
  goToLocation: (location: PdfLocation) => void
  /** A destination from the PDF's own outline. */
  goToDestination: (dest: string | unknown[]) => void
  zoomIn: () => void
  zoomOut: () => void
  fitWidth: () => void
  /** `again` moves to the next match, or the previous one, of the same query; otherwise the search starts over. */
  find: (query: string, options: { again: boolean; previous: boolean }) => void
  /** Clears the search highlights. */
  closeFind: () => void
  /** The page point under a point in the window (client pixels); null if no page shows there. */
  pdfPointAt: (clientX: number, clientY: number) => PdfPoint | null
  /** Maps a PDF-point box on `pageNumber` to client pixels if that page is currently rendered; null otherwise. */
  boxToClientRect: (
    pageNumber: number,
    box: { left: number; bottom: number; right: number; top: number },
  ) => { left: number; right: number; top: number; bottom: number } | null
}

/** A point on a page, in PDF points (origin at the bottom-left), and how many CSS pixels one point takes now. */
export interface PdfPoint {
  page: number
  x: number
  y: number
  pxPerPt: number
}

/** The parts of a pdf.js page view used here; the viewer's types leave it as any. */
interface PageView {
  div: HTMLDivElement
  viewport: {
    scale: number
    convertToPdfPoint: (x: number, y: number) => number[]
    convertToViewportPoint: (x: number, y: number) => number[]
  }
}

interface MatchesCount {
  current: number
  total: number
}

/**
 * Shows `pdfDocument` in `container`, an empty div that must be absolutely positioned. Resolves with the
 * controls once the pages show at `start`, or at the top of page 1 fit to the width when `start` is null.
 * Events are sent from then on, except render errors, which are sent only until then: after that, a page that
 * can't be drawn is logged and the others still show. Aborting `signal` takes the viewer down again; before
 * the pages show, it also rejects with the signal's reason.
 */
export async function showPdf(
  container: HTMLDivElement,
  pdfDocument: PDFDocumentProxy,
  start: PdfLocation | null,
  events: PdfEvents,
  signal: AbortSignal,
): Promise<PdfControls> {
  await loadPdfjs() // the viewer module reads pdf.js from globalThis, which this sets
  signal.throwIfAborted()
  const { EventBus, FindState, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } = await import(
    'pdfjs-dist/web/pdf_viewer.mjs'
  )
  signal.throwIfAborted()
  await import('pdfjs-dist/web/pdf_viewer.css')
  signal.throwIfAborted()

  const viewerDiv = document.createElement('div')
  viewerDiv.className = 'pdfViewer'
  container.append(viewerDiv)
  // Hidden until the place is restored, so the pages don't show at the top first and then jump.
  if (start) container.style.visibility = 'hidden'

  const eventBus = new EventBus()
  const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK })
  const findController = new PDFFindController({ linkService, eventBus })
  // abortSignal works but is missing from pdf.js's types, which an object literal here would be checked against.
  const options = {
    container,
    eventBus,
    linkService,
    findController,
    imageResourcesPath: PDFJS_IMAGES_URL,
    abortSignal: signal,
  }
  const viewer = new PDFViewer(options)
  linkService.setViewer(viewer)

  let ready = false // the pages show at their start place

  // pdf.js's own resize observer doesn't fit the pages to a new width or draw pages that newly come into view.
  let width = container.offsetWidth
  const resizeObserver = new ResizeObserver(() => {
    if (ready && container.offsetWidth !== width) events.onJump('other')
    if (container.offsetWidth !== width && viewer.currentScaleValue === FIT_WIDTH) viewer.currentScaleValue = FIT_WIDTH
    width = container.offsetWidth
    viewer.update()
  })
  resizeObserver.observe(container)

  signal.addEventListener(
    'abort',
    () => {
      resizeObserver.disconnect()
      viewer.setDocument(null)
      linkService.setDocument(null)
      viewerDiv.remove()
      container.style.visibility = ''
    },
    { once: true },
  )

  // pdf.js's own goToDestination leaves a listener behind that moves focus into the target page the next time
  // its text is drawn, for example after a zoom long after the jump. This one jumps without it, for outline
  // items and for links on the pages, and leaves focus on the pages.
  async function goToDestination(dest: string | unknown[], kind: JumpKind): Promise<void> {
    try {
      const destArray = typeof dest === 'string' ? await pdfDocument.getDestination(dest) : dest
      const target: unknown = destArray?.[0] // the page: a reference to it, or its index
      const pageIndex =
        typeof target === 'object' && target !== null ? await pdfDocument.getPageIndex(target as PageRef) : target
      if (!destArray || typeof pageIndex !== 'number' || signal.aborted) return
      events.onJump(kind)
      // ignoreDestinationZoom keeps the student's zoom when a link or outline item carries its own.
      viewer.scrollPageIntoView({ pageNumber: pageIndex + 1, destArray, ignoreDestinationZoom: true })
      container.focus({ preventScroll: true })
    } catch (error) {
      if (!signal.aborted) console.error(error) // a reference to a page the PDF doesn't have
    }
  }
  linkService.goToDestination = (dest) => goToDestination(dest, 'link')

  const currentZoom = (): Zoom => (viewer.currentScaleValue === FIT_WIDTH ? FIT_WIDTH : viewer.currentScale)
  const zoomState = (): ZoomState => ({ scale: viewer.currentScale })

  eventBus.on(
    'pagesinit',
    () => {
      viewer.currentScaleValue = String(start?.zoom ?? FIT_WIDTH)
    },
    { signal },
  )
  eventBus.on(
    'pagechanging',
    ({ pageNumber }: { pageNumber: number }) => {
      if (ready) events.onPageChange(pageNumber)
    },
    { signal },
  )
  eventBus.on(
    'scalechanging',
    () => {
      if (ready) events.onZoomChange(zoomState())
    },
    { signal },
  )
  eventBus.on(
    'updateviewarea',
    ({ location }: { location: { pageNumber: number; left: number; top: number } }) => {
      if (!ready) return
      const { pageNumber, left, top } = location
      events.onLocationChange({ pageNumber, left: Math.round(left), top: Math.round(top), zoom: currentZoom() })
    },
    { signal },
  )
  eventBus.on(
    'pagerendered',
    ({ pageNumber, error }: { pageNumber: number; error: unknown }) => {
      if (!error) return
      if (ready) console.error(`Page ${pageNumber} couldn't be drawn:`, error)
      else events.onRenderError(error)
    },
    { signal },
  )
  // pdf.js makes each page's text a Tab stop, so Tab would walk through every page before the controls.
  // Focusing it from code still works.
  eventBus.on(
    'textlayerrendered',
    ({ source }: { source: { textLayer: { div: HTMLDivElement } | null } }) => {
      if (source.textLayer) source.textLayer.div.tabIndex = -1
    },
    { signal },
  )

  let findState: FindResult['state'] = 'found'
  let searching = false // pdf.js also sends FOUND after the search bar closes, which goes nowhere
  eventBus.on(
    'updatefindcontrolstate',
    ({ state, matchesCount }: { state: number; matchesCount: MatchesCount }) => {
      if (state === FindState.PENDING) findState = 'pending'
      else if (state === FindState.NOT_FOUND) findState = 'notFound'
      else {
        findState = 'found' // FOUND, or WRAPPED round the end of the PDF
        if (searching) events.onJump('match') // pdf.js goes to the match's page straight after this
      }
      events.onFindResult({ state: findState, ...matchesCount })
    },
    { signal },
  )
  eventBus.on(
    'updatefindmatchescount',
    ({ matchesCount }: { matchesCount: MatchesCount }) => events.onFindResult({ state: findState, ...matchesCount }),
    { signal },
  )

  // Resolves once every page's size is known, so a place on any page can be restored.
  const pagesLoaded = new Promise<void>((resolve, reject) => {
    eventBus.on('pagesloaded', () => resolve(), { signal, once: true })
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  // pdf.js scrolls a match into place once its page's text is drawn, which can be a while after it went to the page.
  const scrollMatchIntoView = findController.scrollMatchIntoView.bind(findController)
  findController.scrollMatchIntoView = (match) => {
    events.onJump('match')
    scrollMatchIntoView(match)
  }

  viewer.setDocument(pdfDocument)
  linkService.setDocument(pdfDocument, null)
  // When pdf.js can't set up the pages it logs why and never sends pagesloaded; this promise fails instead.
  const pagesSetUp: Promise<unknown> = viewer.pagesPromise
  await Promise.all([pagesLoaded, pagesSetUp])

  if (start) {
    viewer.scrollPageIntoView({
      pageNumber: start.pageNumber,
      destArray: [null, { name: 'XYZ' }, start.left, start.top, null], // a null zoom keeps the current one
      allowNegativeOffset: true, // the place can be in the gap above a page
    })
    container.style.visibility = ''
  }
  ready = true
  events.onPageChange(viewer.currentPageNumber)
  events.onZoomChange(zoomState())
  viewer.update() // sends the place

  function zoomTo(scale: number) {
    const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale))
    if (clamped === viewer.currentScale) return
    events.onJump('other')
    viewer.currentScale = clamped
  }

  return {
    goToPage: (pageNumber) => {
      events.onJump('other')
      viewer.currentPageNumber = pageNumber
    },
    turnPage: (pageNumber) => {
      viewer.currentPageNumber = pageNumber
    },
    goToLocation: ({ pageNumber, left, top }) => {
      events.onJump('other')
      viewer.scrollPageIntoView({
        pageNumber,
        destArray: [null, { name: 'XYZ' }, left, top, null],
        allowNegativeOffset: true,
      })
    },
    goToDestination: (dest) => void goToDestination(dest, 'outline'),
    zoomIn: () => zoomTo(viewer.currentScale * ZOOM_STEP),
    zoomOut: () => zoomTo(viewer.currentScale / ZOOM_STEP),
    fitWidth: () => {
      if (viewer.currentScaleValue === FIT_WIDTH) return
      events.onJump('other')
      viewer.currentScaleValue = FIT_WIDTH
    },
    find: (query, { again, previous }) => {
      searching = true
      eventBus.dispatch('find', {
        source: null,
        type: again ? 'again' : '', // '' starts a new search, after a short pause for more typing
        query,
        caseSensitive: false,
        entireWord: false,
        highlightAll: true,
        findPrevious: previous,
        matchDiacritics: false,
      })
    },
    closeFind: () => {
      searching = false
      eventBus.dispatch('findbarclose', { source: null })
    },
    pdfPointAt: (clientX, clientY) => {
      // Hit testing leaves out what's scrolled out of the page area or covered by something else.
      const hit = document.elementFromPoint(clientX, clientY)
      const pageDiv = hit instanceof Element && container.contains(hit) ? hit.closest('.page') : null
      const page = Number(pageDiv?.getAttribute('data-page-number'))
      const pageView: PageView | undefined = page > 0 ? viewer.getPageView(page - 1) : undefined
      if (!pageView) return null
      const rect = pageView.div.getBoundingClientRect()
      // pdf.js draws the page inside the div's border.
      const [x, y] = pageView.viewport.convertToPdfPoint(
        clientX - rect.left - pageView.div.clientLeft,
        clientY - rect.top - pageView.div.clientTop,
      )
      return { page, x, y, pxPerPt: pageView.viewport.scale }
    },
    boxToClientRect: (pageNumber, box) => {
      const pageView: PageView | undefined = pageNumber > 0 ? viewer.getPageView(pageNumber - 1) : undefined
      if (!pageView || !pageView.div.isConnected) return null
      const rect = pageView.div.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return null
      const [x1, y1] = pageView.viewport.convertToViewportPoint(box.left, box.top)
      const [x2, y2] = pageView.viewport.convertToViewportPoint(box.right, box.bottom)
      const ox = rect.left + pageView.div.clientLeft
      const oy = rect.top + pageView.div.clientTop
      return {
        left: ox + Math.min(x1, x2),
        right: ox + Math.max(x1, x2),
        top: oy + Math.min(y1, y2),
        bottom: oy + Math.max(y1, y2),
      }
    },
  }
}
