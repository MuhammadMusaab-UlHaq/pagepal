// Browser only: reads a PDF with pdf.js. Finds its text, for Text view and the buddy, and draws the top of
// its first page for the library.
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { MAX_DOC_NAME_CHARS, MAX_PDF_BYTES } from '../limits.ts'
import type { NewDoc } from '../types.ts'
import { buildSections, type HeadingHint, type PageText, type TextRun } from './buildSections.ts'
import { loadPdfjs, PDFJS_DOCUMENT_OPTIONS } from './pdfjs.ts'

const ROTATION_TOLERANCE_PT = 1e-3
const THUMBNAIL_WIDTH_PX = 600
// Pages up to A4's shape fit whole; a taller first page is cut at the bottom, which keeps the JPEG small.
const THUMBNAIL_MAX_HEIGHT_PX = 900
const THUMBNAIL_JPEG_QUALITY = 0.85

type PageRef = Parameters<PDFDocumentProxy['getPageIndex']>[0] // pdf.js's reference to a page in the file

interface OutlineNode {
  title: string
  dest: string | unknown[] | null
  items: OutlineNode[]
}

export type ReadFailure = 'notPdf' | 'tooLarge' | 'password' | 'unreadable'

export class PdfReadError extends Error {
  readonly reason: ReadFailure // a declared field: erasableSyntaxOnly forbids parameter properties
  constructor(reason: ReadFailure) {
    super(reason)
    this.name = 'PdfReadError'
    this.reason = reason
  }
}

/** Everything the server needs except the file itself, which api.addDoc reads again. */
export async function readPdf(file: File): Promise<Omit<NewDoc, 'pdf'>> {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) throw new PdfReadError('notPdf')
  if (file.size > MAX_PDF_BYTES) throw new PdfReadError('tooLarge')
  const pdfjs = await loadPdfjs()
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...PDFJS_DOCUMENT_OPTIONS })
  const pages: PageText[] = []
  let headingHints: HeadingHint[] = []
  let thumbnail: string | null = null
  try {
    const pdf = await task.promise
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      if (n === 1) thumbnail = await renderThumbnail(page)
      const { items } = await page.getTextContent()
      const runs: TextRun[] = []
      for (const item of items) {
        if (!('str' in item)) continue // the item type also allows marked-content entries
        const t = item.transform // [a, b, c, d, x, y] in PDF points, y grows upwards
        // Rotated text (margin stamps, watermarks) would break line grouping.
        if (Math.abs(t[1]) > ROTATION_TOLERANCE_PT || Math.abs(t[2]) > ROTATION_TOLERANCE_PT) continue
        runs.push({ text: item.str, x: t[4], y: t[5], width: item.width, fontSize: item.height })
      }
      pages.push({ runs, bottom: page.view[1], top: page.view[3] })
    }
    headingHints = await readHeadingHints(pdf)
  } catch (error) {
    if (error instanceof pdfjs.PasswordException) throw new PdfReadError('password')
    console.warn(error)
    throw new PdfReadError('unreadable')
  } finally {
    await task.destroy() // also ends the worker
  }
  return {
    name: (file.name.replace(/\.pdf$/i, '') || 'Untitled PDF').slice(0, MAX_DOC_NAME_CHARS), // the server refuses longer names
    pageCount: pages.length,
    sections: buildSections(pages, headingHints),
    thumbnail,
  }
}

/** The outline's titles, nested ones included, each with the page it points to. Items that fail are left out. */
async function readHeadingHints(pdf: PDFDocumentProxy): Promise<HeadingHint[]> {
  const outline: OutlineNode[] = (await pdf.getOutline().catch(() => null)) ?? []
  const hints: HeadingHint[] = []
  const visit = async (items: OutlineNode[]) => {
    for (const item of items) {
      const page = await destinationPage(pdf, item.dest)
      if (page !== null) hints.push({ title: item.title, page })
      await visit(item.items)
    }
  }
  await visit(outline)
  return hints
}

/** The 1-based page a destination points to, or null (a web link, or a page the PDF doesn't have). */
async function destinationPage(pdf: PDFDocumentProxy, dest: OutlineNode['dest']): Promise<number | null> {
  try {
    const destArray = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
    const target: unknown = destArray?.[0] // the page: a reference to it, or its index
    const pageIndex = typeof target === 'object' && target !== null ? await pdf.getPageIndex(target as PageRef) : target
    return typeof pageIndex === 'number' && Number.isInteger(pageIndex) ? pageIndex + 1 : null
  } catch {
    return null
  }
}

/** A base64 JPEG without the data-URL prefix, or null if the page can't be drawn: the PDF is added without one. */
async function renderThumbnail(page: PDFPageProxy): Promise<string | null> {
  try {
    const viewport = page.getViewport({ scale: THUMBNAIL_WIDTH_PX / page.getViewport({ scale: 1 }).width })
    const canvas = document.createElement('canvas')
    canvas.width = THUMBNAIL_WIDTH_PX
    canvas.height = Math.min(Math.round(viewport.height), THUMBNAIL_MAX_HEIGHT_PX)
    await page.render({ canvas, viewport }).promise
    const dataUrl = canvas.toDataURL('image/jpeg', THUMBNAIL_JPEG_QUALITY)
    return dataUrl.slice(dataUrl.indexOf(',') + 1)
  } catch (error) {
    console.warn(error)
    return null
  }
}
