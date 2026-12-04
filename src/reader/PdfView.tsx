import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffectEvent, useLayoutEffect, type RefObject } from 'react'
import {
  showPdf,
  type FindResult,
  type JumpKind,
  type PdfControls,
  type PdfEvents,
  type ZoomState,
} from '../pdf/pdfViewer.ts'
import type { PdfLocation } from '../types.ts'

interface PdfViewProps {
  pdfDocument: PDFDocumentProxy
  start: PdfLocation | null // null opens at the top of page 1, fit to the width
  label: string
  pagesRef: RefObject<HTMLDivElement | null>
  onReady: (controls: PdfControls) => void
  onFailure: () => void
  onPageChange: (pageNumber: number) => void
  onZoomChange: (zoom: ZoomState) => void
  onLocationChange: (location: PdfLocation) => void
  onFindResult: (result: FindResult) => void
  onJump: (kind: JumpKind) => void
}

/** The PDF's real pages. pdf.js fills the div, so React renders nothing into it. */
export function PdfView({ pdfDocument, start, label, pagesRef, ...handlers }: PdfViewProps) {
  const ready = useEffectEvent(handlers.onReady)
  const fail = useEffectEvent(handlers.onFailure)
  const pageChanged = useEffectEvent(handlers.onPageChange)
  const zoomChanged = useEffectEvent(handlers.onZoomChange)
  const locationChanged = useEffectEvent(handlers.onLocationChange)
  const findResultCame = useEffectEvent(handlers.onFindResult)
  const jumped = useEffectEvent(handlers.onJump)

  // A layout effect, so the viewer lets go of the document before ReaderScreen's effect destroys it: when the
  // reader closes, React runs every layout effect's cleanup before any other effect's.
  useLayoutEffect(() => {
    const container = pagesRef.current
    if (!container) return
    const controller = new AbortController()
    const events: PdfEvents = {
      onPageChange: (pageNumber) => pageChanged(pageNumber),
      onZoomChange: (zoom) => zoomChanged(zoom),
      onLocationChange: (location) => locationChanged(location),
      onFindResult: (result) => findResultCame(result),
      onRenderError: () => fail(), // pdf.js has already logged it
      onJump: (kind) => jumped(kind),
    }
    showPdf(container, pdfDocument, start, events, controller.signal).then(
      (controls) => {
        if (!controller.signal.aborted) ready(controls)
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        console.error(error)
        fail()
      },
    )
    return () => controller.abort()
  }, [pdfDocument, start, pagesRef])

  return <div ref={pagesRef} className="pdf-pages" role="region" aria-label={label} tabIndex={0} />
}
