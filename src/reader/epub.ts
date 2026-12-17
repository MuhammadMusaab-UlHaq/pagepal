import { strFromU8, unzipSync } from 'fflate'
import { MAX_DOC_NAME_CHARS, MAX_PDF_BYTES } from '../limits.ts'
import type { NewDoc, Section } from '../types.ts'
import { PdfReadError } from '../pdf/readPdf.ts'

const MAX_EXPANDED_BYTES = 128 * 1024 * 1024
const MAX_ENTRIES = 12000
const MAX_TEXT_BYTES = 12 * 1024 * 1024
const imageType = /\.(png|jpe?g|gif|webp|avif)$/i

export interface BookBlock {
  images: { source: string; alt: string }[]
  runs: { text: string; bold: boolean; italic: boolean }[]
  kind: string
}

export function unpackBook(data: Uint8Array) {
  let size = 0
  let entries = 0
  const files = unzipSync(data, {
    filter(entry) {
      size += Math.max(entry.originalSize, entry.size)
      if (++entries > MAX_ENTRIES || size > MAX_EXPANDED_BYTES) throw new PdfReadError('tooLarge')
      return !/\.(woff2?|ttf|otf|mp[34]|aac)$/i.test(entry.name)
    },
  })
  if (!files.mimetype || strFromU8(files.mimetype).trim() !== 'application/epub+zip')
    throw new Error('Invalid EPUB')
  return files
}

// Resolve only paths inside the archive. Publisher links never become browser requests.
export function bookPath(base: string, href: string) {
  if (!href || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(href.trim())) return ''
  const url = new URL(href, new URL(base, 'https://book.invalid/'))
  return url.origin === 'https://book.invalid' ? decodeURIComponent(url.pathname.slice(1)) : ''
}

function imageBlob(path: string, bytes: Uint8Array) {
  const ext = path.split('.').pop()?.toLowerCase()
  return new Blob([new Uint8Array(bytes)], { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) })
}

export async function readEpub(file: File): Promise<Omit<NewDoc, 'pdf'>> {
  if (file.size > MAX_PDF_BYTES) throw new PdfReadError('tooLarge')
  const book = parseBook(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.epub$/i, ''))
  let thumbnail: string | null = null
  if (book.cover) {
    const cover = await createImageBitmap(book.cover, { resizeWidth: 360 }).catch(() => null)
    if (cover) {
      const canvas = document.createElement('canvas')
      canvas.width = cover.width
      canvas.height = Math.min(580, cover.height)
      canvas.getContext('2d')?.drawImage(cover, 0, 0)
      thumbnail = canvas.toDataURL('image/jpeg', 0.85).split(',')[1] ?? null
      cover.close()
    }
  }
  return { format: 'epub', name: book.name, pageCount: book.blocks.size, sections: book.sections, thumbnail }
}

export function parseBook(data: Uint8Array, fallback: string) {
  const files = unpackBook(data)
  const parser = new DOMParser()
  let textBytes = 0
  function xml(path: string) {
    if (!files[path]) throw new Error('Missing book entry')
    textBytes += files[path].length
    if (textBytes > MAX_TEXT_BYTES) throw new PdfReadError('tooLarge')
    const source = strFromU8(files[path])
    if (/<!ENTITY/i.test(source)) throw new Error('Unsupported entity declaration')
    const doc = parser.parseFromString(source.replaceAll('&nbsp;', '&#160;'), 'application/xml')
    if (doc.querySelector('parsererror')) throw new Error('Malformed EPUB content')
    return doc
  }
  const packagePath = xml('META-INF/container.xml').querySelector('rootfile')?.getAttribute('full-path') ?? ''
  const pkg = xml(packagePath)
  const title = pkg.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim()
  const name = (title || fallback || 'Untitled').slice(0, MAX_DOC_NAME_CHARS)
  const items = new Map<string, string>()
  const coverId = pkg.querySelector('meta[name="cover"]')?.getAttribute('content')
  let coverPath = ''
  for (const item of pkg.querySelectorAll('manifest > item')) {
    const id = item.getAttribute('id') ?? ''
    const path = bookPath(packagePath, item.getAttribute('href') ?? '')
    items.set(id, path)
    if (id === coverId || item.getAttribute('properties')?.split(/\s+/).includes('cover-image'))
      coverPath = path
  }
  const sections: Section[] = []
  const blocks = new Map<string, BookBlock>()
  const images = new Map<string, Blob>()
  let pending: BookBlock['images'] = []
  // A chapter heading can occupy its own spine entry.
  let heading = ''
  for (const ref of pkg.querySelectorAll('spine > itemref')) {
    const path = items.get(ref.getAttribute('idref') ?? '')
    if (!path || ref.getAttribute('linear') === 'no') continue
    const body = xml(path).querySelector('body')
    if (!body) continue
    for (const el of body.querySelectorAll('script,style,iframe,object,nav,form,template,[hidden]'))
      el.remove()
    let section: Section | undefined
    let runs: BookBlock['runs'] = []
    function flush(kind: string) {
      const text = runs
        .map((run) => run.text)
        .join('')
        .trim()
      const content = runs
      runs = []
      if (!text) return
      if (/^h[1-6]$/.test(kind)) {
        heading = heading ? heading + ' · ' + text : text
        section = undefined
        return
      }
      if (!section) {
        section = {
          id: 's' + (sections.length + 1),
          title: heading || 'Chapter ' + (sections.length + 1),
          titleBox: null,
          paragraphs: [],
        }
        sections.push(section)
        heading = ''
      }
      // Paragraph ordinals provide stable progress when the user changes the font or wraps lines.
      const page = blocks.size + 1
      const id = 'p' + page
      section.paragraphs.push({ id, page, text, boxes: [] })
      blocks.set(id, { kind, runs: content, images: pending })
      pending = []
    }
    function walk(node: Element, bold = false, italic = false, depth = 0) {
      if (depth > 128) throw new Error('EPUB nesting limit')
      const tag = node.localName.toLowerCase()
      const block = /^(p|h[1-6]|li|blockquote|section|article|div|pre|tr|figcaption|body|figure)$/.test(tag)
      if (block) flush('p')
      if (tag === 'img' || tag === 'image') {
        const source = bookPath(
          path!,
          node.getAttribute('src') || node.getAttribute('href') || node.getAttribute('xlink:href') || '',
        )
        if (imageType.test(source) && files[source]) {
          if (!images.has(source)) images.set(source, imageBlob(source, files[source]))
          pending.push({ source, alt: node.getAttribute('alt') ?? '' })
        }
      }
      if (tag === 'br' || tag === 'td') runs.push({ text: tag === 'br' ? '\n' : ' ', bold, italic })
      for (const child of node.childNodes) {
        if (child instanceof Element)
          walk(
            child,
            bold || /^(b|strong)$/.test(child.localName),
            italic || /^(i|em)$/.test(child.localName),
            depth + 1,
          )
        else if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE)
          runs.push({ text: child.textContent?.replace(/\s+/g, ' ') ?? '', bold, italic })
      }
      if (block) flush(tag)
    }
    walk(body)
  }
  if (!blocks.size) throw new Error('No readable chapters')
  const cover =
    images.get(coverPath) ??
    (imageType.test(coverPath) && files[coverPath]
      ? imageBlob(coverPath, files[coverPath])
      : images.values().next().value)
  return { name, sections, blocks, images, cover, trailing: pending }
}

export type Epub = ReturnType<typeof parseBook>
