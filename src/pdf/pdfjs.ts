// pdf.js setup, shared by adding PDFs and reading them. Its fonts, character maps, colour profiles, image
// decoders and viewer images come from the PagePal server, so every request stays on this laptop.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

type Pdfjs = typeof import('pdfjs-dist')

// pdf.js adds file names to the end of these, so the trailing slashes are required.
export const PDFJS_DOCUMENT_OPTIONS = {
  cMapUrl: '/pdfjs/cmaps/',
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  iccUrl: '/pdfjs/iccs/',
}
export const PDFJS_IMAGES_URL = '/pdfjs/images/'

let loading: Promise<Pdfjs> | null = null

/** pdf.js is its own chunk, loaded the first time a PDF is added or opened. */
export function loadPdfjs(): Promise<Pdfjs> {
  loading ??= import('pdfjs-dist').then(
    (pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
      return pdfjs
    },
    (error: unknown) => {
      loading = null // so the next try loads it again
      throw error
    },
  )
  return loading
}
