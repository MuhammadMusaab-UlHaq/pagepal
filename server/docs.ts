// The signed-in user's PDFs, the text found in them, and where they stopped reading.
// Every query checks user_id too: another user's doc is "not found", never "forbidden".
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import express from 'express'
import type { Response, Router } from 'express'
import { MAX_DOC_NAME_CHARS, MAX_PDF_BYTES, ZOOM_MAX, ZOOM_MIN } from '../src/limits.ts'
import type { Box, DocSummary, Paragraph, ReadingPosition, Section, StudyDoc, Zoom } from '../src/types.ts'
import { currentUser, requireUser } from './auth.ts'

export const SMALL_JSON_LIMIT_BYTES = 16 * 1024
// base64 makes the PDF a third larger; the extra 16 MiB is room for the text, boxes and thumbnail.
const UPLOAD_LIMIT_BYTES = Math.ceil((MAX_PDF_BYTES * 4) / 3) + 16 * 1024 * 1024
const MAX_THUMBNAIL_BYTES = 1024 * 1024
const PDF_HEADER = Buffer.from('%PDF-')
// Some PDFs have a few bytes before the header. pdf.js, like other readers, looks for it this far in.
const PDF_HEADER_SEARCH_BYTES = 1024
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff])
export const PARAGRAPH_ID_PATTERN = /^p\d{1,7}$/

interface DocRow {
  format: 'epub' | 'pdf'
  id: string
  name: string
  added_at: number
  page_count: number
  section_count: number
  paragraph_count: number
  has_thumbnail: number
  saved_at: number | null
  position: string | null
}

interface DocWithPositionRow {
  format: 'epub' | 'pdf'
  id: string
  name: string
  added_at: number
  page_count: number
  sections: string        // JSON: Section[]
  position: string | null // JSON: ReadingPosition
}

interface Upload {
  format: 'epub' | 'pdf'
  name: string
  pageCount: number
  sections: Section[]
  pdf: Buffer
  thumbnail: Buffer | null
}

export function docsRouter(db: DatabaseSync): Router {
  const router = express.Router()
  router.use(requireUser(db))

  router.post('/', express.json({ limit: UPLOAD_LIMIT_BYTES }), (req, res) => {
    const upload = readUpload(req.body)
    if (upload === 'tooLarge') {
      res.status(413).json({ error: 'tooLarge' })
      return
    }
    if (!upload) {
      res.status(400).json({ error: 'invalidDoc' })
      return
    }
    const summary = toSummary({
      format: upload.format,
      id: randomUUID(),
      name: upload.name,
      added_at: Date.now(),
      page_count: upload.pageCount,
      section_count: upload.sections.length,
      paragraph_count: upload.sections.reduce((count, section) => count + section.paragraphs.length, 0),
      has_thumbnail: upload.thumbnail !== null ? 1 : 0,
      saved_at: null,
      position: null,
    })
    db.prepare(
      `INSERT INTO docs (id, user_id, name, added_at, page_count, section_count, paragraph_count, sections, thumbnail, pdf, format)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      summary.id,
      currentUser(res).id,
      summary.name,
      summary.addedAt,
      summary.pageCount,
      summary.sectionCount,
      summary.paragraphCount,
      JSON.stringify(upload.sections),
      upload.thumbnail,
      upload.pdf,
      upload.format,
    )
    res.status(201).json({ doc: summary })
  })

  router.use(express.json({ limit: SMALL_JSON_LIMIT_BYTES }))

  router.get('/', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT docs.id, docs.format, docs.name, docs.added_at, docs.page_count, docs.section_count, docs.paragraph_count,
                docs.thumbnail IS NOT NULL AS has_thumbnail, positions.saved_at, positions.position
         FROM docs LEFT JOIN positions ON positions.doc_id = docs.id
         WHERE docs.user_id = ?
         ORDER BY docs.added_at DESC, docs.rowid DESC`,
      )
      .all(currentUser(res).id) as unknown as DocRow[]
    res.json({ docs: rows.map(toSummary) })
  })

  router.get('/:id', (req, res) => {
    const row = db
      .prepare(
        `SELECT docs.id, docs.format, docs.name, docs.added_at, docs.page_count, docs.sections, positions.position
         FROM docs LEFT JOIN positions ON positions.doc_id = docs.id
         WHERE docs.id = ? AND docs.user_id = ?`,
      )
      .get(req.params.id, currentUser(res).id) as DocWithPositionRow | undefined
    if (!row) return notFound(res)
    const doc: StudyDoc = {
      ...(row.format === 'epub' && { format: row.format }),
      id: row.id,
      name: row.name,
      addedAt: row.added_at,
      pageCount: row.page_count,
      sections: JSON.parse(row.sections),
    }
    const marks = db.prepare('SELECT mark FROM reading_marks WHERE doc_id = ?').all(row.id)
    if (marks.length) doc.marks = marks.map(({mark}) => JSON.parse(String(mark)))
    let position: ReadingPosition | null = null
    if (row.position !== null) {
      try {
        position = JSON.parse(row.position) as ReadingPosition
      } catch {
        position = null
      }
    }
    if (row.position !== null) {
      db.prepare('UPDATE positions SET saved_at = ? WHERE doc_id = ?').run(Date.now(), req.params.id)
    }
    res.json({ doc, position })
  })

  router.get('/:id/file', (req, res) => {
    const row = db
      .prepare('SELECT pdf, format FROM docs WHERE id = ? AND user_id = ?')
      .get(req.params.id, currentUser(res).id) as { pdf: Uint8Array; format: string } | undefined
    if (!row) return notFound(res)
    res.type(row.format === 'epub' ? 'application/epub+zip' : 'application/pdf').send(toBuffer(row.pdf))
  })

  router.get('/:id/thumbnail', (req, res) => {
    const row = db
      .prepare('SELECT thumbnail FROM docs WHERE id = ? AND user_id = ?')
      .get(req.params.id, currentUser(res).id) as { thumbnail: Uint8Array | null } | undefined
    if (!row?.thumbnail) return notFound(res)
    res.type('image/jpeg').send(toBuffer(row.thumbnail))
  })

  router.put('/:id/marks', (req, res) => {
    const { paragraphId, bookmark, highlight, note } = req.body ?? {}
    if (typeof paragraphId !== 'string' || !PARAGRAPH_ID_PATTERN.test(paragraphId) ||
        typeof bookmark !== 'boolean' || typeof highlight !== 'boolean' ||
        typeof note !== 'string' || note.length > 2000) {
      res.status(400).json({ error: 'invalidMark' })
      return
    }
    const doc = db.prepare('SELECT id FROM docs WHERE id = ? AND user_id = ?').get(req.params.id, currentUser(res).id)
    if (!doc) return notFound(res)
    if (!bookmark && !highlight && !note) {
      db.prepare('DELETE FROM reading_marks WHERE doc_id = ? AND paragraph_id = ?').run(req.params.id, paragraphId)
    } else {
      db.prepare('INSERT OR REPLACE INTO reading_marks (doc_id, paragraph_id, mark) VALUES (?, ?, ?)')
        .run(req.params.id, paragraphId, JSON.stringify({paragraphId, bookmark, highlight, note}))
    }
    res.sendStatus(204)
  })

  router.put('/:id/position', (req, res) => {
    const row = db
      .prepare('SELECT page_count FROM docs WHERE id = ? AND user_id = ?')
      .get(req.params.id, currentUser(res).id) as { page_count: number } | undefined
    if (!row) return notFound(res)
    if (!isReadingPosition(req.body, row.page_count)) {
      res.status(400).json({ error: 'invalidPosition' })
      return
    }
    db.prepare(
      `INSERT INTO positions (doc_id, position, saved_at) VALUES (?, ?, ?)
       ON CONFLICT (doc_id) DO UPDATE SET position = excluded.position, saved_at = excluded.saved_at`,
    ).run(req.params.id, JSON.stringify(req.body), Date.now())
    res.status(204).end()
  })

  router.delete('/:id', (req, res) => {
    const result = db.prepare('DELETE FROM docs WHERE id = ? AND user_id = ?').run(req.params.id, currentUser(res).id)
    if (result.changes === 0) return notFound(res)
    res.status(204).end()
  })

  return router
}

function notFound(res: Response): void {
  res.status(404).json({ error: 'notFound' })
}

function toSummary(row: DocRow): DocSummary {
  let currentPage: number | null = null
  if (row.position !== null) {
    try {
      const position = JSON.parse(row.position) as unknown
      if (isRecord(position)) {
        if (position.view === 'pdf' && isRecord(position.location) && isPageNumber(position.location.pageNumber, row.page_count)) {
          currentPage = position.location.pageNumber
        } else if (position.view === 'text' && position.page !== undefined) {
          if (isPageNumber(position.page, row.page_count)) currentPage = position.page
        }
      }
    } catch {
      currentPage = null
    }
  }
  return {
    id: row.id,
    name: row.name,
    addedAt: row.added_at,
    pageCount: row.page_count,
    ...(row.format === 'epub' && { format: row.format }),
    sectionCount: row.section_count,
    paragraphCount: row.paragraph_count,
    hasThumbnail: row.has_thumbnail === 1,
    lastReadAt: row.saved_at,
    currentPage,
  }
}

// node:sqlite returns BLOBs as plain Uint8Arrays, which res.send() would turn into JSON.
function toBuffer(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

/** A NewDoc with its files decoded, 'tooLarge' if its PDF is over the limit, or null if anything else is wrong. */
function readUpload(body: unknown): Upload | 'tooLarge' | null {
  if (!isRecord(body)) return null
  const { name, pageCount, sections, pdf, thumbnail } = body
  if (typeof name !== 'string' || name.length < 1 || name.length > MAX_DOC_NAME_CHARS) return null
  if (typeof pageCount !== 'number' || !Number.isInteger(pageCount) || pageCount < 1) return null
  const format = body.format === 'epub' ? 'epub' : 'pdf'
  if (!Array.isArray(sections) || !sections.every((section) => isSection(section, pageCount, format === 'epub'))) return null
  if (typeof pdf !== 'string' || (thumbnail !== null && typeof thumbnail !== 'string')) return null
  const pdfBytes = Buffer.from(pdf, 'base64')
  if (pdfBytes.length > MAX_PDF_BYTES) return 'tooLarge'
  if (format === 'epub') {
    if (!startsWith(pdfBytes, Buffer.from([80, 75, 3, 4])) || !pdfBytes.subarray(0, 1024).includes('application/epub+zip')) return null
    if (!sections.some(section => section.paragraphs.length)) return null
  } else if (!pdfBytes.subarray(0, PDF_HEADER_SEARCH_BYTES).includes(PDF_HEADER)) return null
  const thumbnailBytes = thumbnail === null ? null : Buffer.from(thumbnail, 'base64')
  if (thumbnailBytes && (thumbnailBytes.length > MAX_THUMBNAIL_BYTES || !startsWith(thumbnailBytes, JPEG_START))) {
    return null
  }
  return { format, name, pageCount, sections, pdf: pdfBytes, thumbnail: thumbnailBytes }
}

function isSection(value: unknown, pageCount: number, epub: boolean): value is Section {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    (value.title === null || typeof value.title === 'string') &&
    (value.titleBox === null || isBox(value.titleBox, pageCount)) &&
    Array.isArray(value.paragraphs) &&
    value.paragraphs.every((paragraph) => isParagraph(paragraph, pageCount, epub))
  )
}

function isParagraph(value: unknown, pageCount: number, epub: boolean): value is Paragraph {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.text === 'string' &&
    isPageNumber(value.page, pageCount) &&
    Array.isArray(value.boxes) &&
    (epub || value.boxes.length > 0) &&
    value.boxes.every((box) => isBox(box, pageCount))
  )
}

function isBox(value: unknown, pageCount: number): value is Box {
  return (
    isRecord(value) &&
    isPageNumber(value.page, pageCount) &&
    [value.left, value.bottom, value.right, value.top].every(Number.isFinite)
  )
}

function isReadingPosition(value: unknown, pageCount: number): value is ReadingPosition {
  if (!isRecord(value)) return false
  if (value.view === 'text') {
    return (
      typeof value.paragraphId === 'string' &&
      PARAGRAPH_ID_PATTERN.test(value.paragraphId) &&
      isZoom(value.zoom) &&
      (value.page === undefined || isPageNumber(value.page, pageCount))
    )
  }
  if (value.view !== 'pdf' || !isRecord(value.location)) return false
  const { pageNumber, left, top, zoom } = value.location
  return isPageNumber(pageNumber, pageCount) && Number.isFinite(left) && Number.isFinite(top) && isZoom(zoom)
}

function isZoom(value: unknown): value is Zoom {
  return value === 'page-width' || (typeof value === 'number' && value >= ZOOM_MIN && value <= ZOOM_MAX)
}

function isPageNumber(value: unknown, pageCount: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= pageCount
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function startsWith(bytes: Buffer, start: Buffer): boolean {
  return bytes.subarray(0, start.length).equals(start)
}
