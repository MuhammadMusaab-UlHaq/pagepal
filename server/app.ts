// The PagePal server: accounts, the PDFs students add, where they stopped reading, study session logs, and the
// app itself.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import express from 'express'
import type { ErrorRequestHandler, Express, RequestHandler } from 'express'
import { authRouter } from './auth.ts'
import { buddyRouter } from './buddy.ts'
import { docsRouter, SMALL_JSON_LIMIT_BYTES } from './docs.ts'
import { noLlm } from './llm.ts'
import type { Llm } from './llm.ts'
import { sessionsRouter } from './sessions.ts'

const ALLOWED_HOSTNAMES = new Set(['localhost', '127.0.0.1'])
const PDFJS_DIR = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const PDFJS_FOLDERS = ['cmaps', 'standard_fonts', 'wasm', 'iccs']
const MEDIAPIPE_WASM_DIR = join(
  dirname(createRequire(import.meta.url).resolve('@mediapipe/tasks-vision')),
  'wasm',
)
const MEDIAPIPE_MODELS_DIR = join(import.meta.dirname, '..', 'vendor', 'mediapipe')
// Speech to text: the ONNX runtime Transformers.js runs Whisper on, and the model from npm run get-voice-model.
const ORT_DIR = dirname(createRequire(import.meta.url).resolve('onnxruntime-web'))
const ORT_FILES = new Set(['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'])
const WHISPER_MODELS_DIR = join(import.meta.dirname, '..', 'vendor', 'whisper')
const JSON_ONLY_METHODS = new Set(['POST', 'PUT', 'DELETE'])
const NOT_PAGES = ['/api/', '/pdfjs/', '/mediapipe/', '/whisper/']

/**
 * `frontend` serves the app's pages: Vite in development, the built files otherwise. `llm` writes the buddy's
 * answers; tests pass a stand-in, and without one the buddy is off.
 */
export function createApp(db: DatabaseSync, frontend?: RequestHandler, llm: Llm = noLlm): Express {
  const app = express()
  app.disable('x-powered-by')
  // Express would hash each response for an ETag, a PDF of up to 50 MB included, and API responses are no-store anyway.
  app.set('etag', false)

  // A web page can point its own domain at 127.0.0.1 (DNS rebinding); its requests still carry that domain.
  app.use((req, res, next) => {
    if (ALLOWED_HOSTNAMES.has(req.hostname)) next()
    else res.status(403).json({ error: 'wrongHost' })
  })

  // WebGazer, the camera's face tracker, shows an alert each time it starts on any http address but localhost.
  app.use((req, res, next) => {
    const page = !NOT_PAGES.some((prefix) => `${req.path}/`.startsWith(prefix))
    if (req.method === 'GET' && req.hostname === '127.0.0.1' && page) {
      res.redirect(`http://localhost:${req.socket.localPort}${req.originalUrl}`)
    } else {
      next()
    }
  })

  // pdf.js loads fonts, character maps and image decoders (needed for scans) on demand. Serving them
  // from here means no request leaves the laptop.
  for (const folder of PDFJS_FOLDERS) app.use(`/pdfjs/${folder}`, express.static(join(PDFJS_DIR, folder)))
  app.use('/pdfjs/images', express.static(join(PDFJS_DIR, 'web', 'images')))
  // Otherwise a missing file would get the app's page from the frontend, with a 200.
  app.use('/pdfjs', (_req, res) => {
    res.sendStatus(404)
  })
  // MediaPipe Face Landmarker loads its wasm runtime and model file from here, so no request leaves the laptop.
  app.use('/mediapipe/wasm', express.static(MEDIAPIPE_WASM_DIR))
  app.use('/mediapipe/models', express.static(MEDIAPIPE_MODELS_DIR))
  app.use('/mediapipe', (_req, res) => {
    res.sendStatus(404)
  })
  // Whisper's runtime and model, from here too: Transformers.js would otherwise fetch them from jsDelivr and
  // Hugging Face. Only the two runtime files it uses, not the rest of that folder. Audio never comes here.
  app.get('/whisper/ort/:file', (req, res, next) => {
    if (!ORT_FILES.has(req.params.file)) return next()
    res.sendFile(join(ORT_DIR, req.params.file))
  })
  app.use('/whisper/models', express.static(WHISPER_MODELS_DIR))
  app.use('/whisper', (_req, res) => {
    res.sendStatus(404)
  })

  app.use('/api', (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    // Another site's page can't send this content type without a CORS preflight, which this server never
    // allows, so this blocks forged requests. It reads the raw header: req.is() returns null when there is
    // no body, as in most DELETEs.
    if (JSON_ONLY_METHODS.has(req.method) && mediaType(req.headers['content-type']) !== 'application/json') {
      res.status(415).json({ error: 'jsonOnly' })
      return
    }
    next()
  })

  app.use('/api/docs', docsRouter(db))
  app.use('/api/sessions', sessionsRouter(db))
  app.use('/api/buddy', buddyRouter(db, llm))
  app.use('/api', express.json({ limit: SMALL_JSON_LIMIT_BYTES }), authRouter(db))
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'notFound' })
  })

  if (frontend) app.use(frontend)
  app.use(handleError)
  return app
}

function mediaType(contentType: string | undefined): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase()
}

const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error?.status === 413) {
    res.status(413).json({ error: 'tooLarge' })
    return
  }
  if (error?.status === 400) {
    res.status(400).json({ error: 'badRequest' })
    return
  }
  // body-parser's answer to a JSON body in a charset other than UTF-8.
  if (error?.status === 415) {
    res.status(415).json({ error: 'jsonOnly' })
    return
  }
  // Only the stack: body-parser errors carry the request body.
  console.error(error instanceof Error ? error.stack : error)
  res.status(500).json({ error: 'serverError' })
}
