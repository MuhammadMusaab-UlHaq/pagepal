import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { RequestHandler } from 'express'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_PDF_BYTES } from '../src/limits.ts'
import type { DocSummary, NewDoc, Section } from '../src/types.ts'
import { createApp } from './app.ts'
import { openDatabase } from './db.ts'

const PDF_BYTES = Buffer.from('%PDF-1.4\n% Stands in for a real PDF.\n%%EOF\n')
const THUMBNAIL_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
const SECTIONS: Section[] = [
  {
    id: 's1',
    title: null,
    titleBox: null,
    paragraphs: [
      { id: 'p1', text: 'A short note.', page: 1, boxes: [{ page: 1, left: 72, bottom: 757.6, right: 150, top: 769.6 }] },
    ],
  },
  {
    id: 's2',
    title: 'Method',
    titleBox: { page: 1, left: 72, bottom: 726.4, right: 126, top: 744.4 },
    paragraphs: [
      {
        id: 'p2',
        text: 'We asked ten students to read a chapter, then answer ten questions.',
        page: 1,
        boxes: [
          { page: 1, left: 72, bottom: 81.6, right: 288, top: 109.6 },
          { page: 2, left: 72, bottom: 697.6, right: 230, top: 709.6 },
        ],
      },
      { id: 'p3', text: 'Each read for an hour.', page: 2, boxes: [{ page: 2, left: 72, bottom: 665.6, right: 204, top: 677.6 }] },
    ],
  },
]

// Stands in for Vite or the built app, which answer every other path with the app's page.
const APP_PAGE = '<!doctype html><title>PagePal</title>'

let server: http.Server
let baseUrl = ''
let db: ReturnType<typeof openDatabase>

beforeAll(async () => {
  const frontend: RequestHandler = (_req, res) => {
    res.type('html').send(APP_PAGE)
  }
  db = openDatabase(':memory:')
  server = http.createServer(createApp(db, frontend))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
})

/** Calls the API the way the PagePal client does: POST, PUT and DELETE always say they send JSON. */
function api(method: string, path: string, { body, cookie }: { body?: unknown; cookie?: string } = {}) {
  const headers: Record<string, string> = {}
  if (method !== 'GET') headers['Content-Type'] = 'application/json'
  if (cookie) headers.Cookie = cookie
  return fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

/** 'pagepal_session=…; Max-Age=…; Path=/; …' → 'pagepal_session=…', as a browser sends it back. */
function sessionCookie(response: Response): string {
  return response.headers.getSetCookie()[0].split(';')[0]
}

async function signUp(username: string): Promise<string> {
  const response = await api('POST', '/api/auth/sign-up', { body: { username, password: 'correct horse' } })
  expect(response.status).toBe(201)
  return sessionCookie(response)
}

function newDoc(changes: Partial<NewDoc> = {}): NewDoc {
  return {
    name: 'Reading study',
    pageCount: 2,
    sections: SECTIONS,
    pdf: PDF_BYTES.toString('base64'),
    thumbnail: THUMBNAIL_BYTES.toString('base64'),
    ...changes,
  }
}

async function addDoc(cookie: string, doc = newDoc()): Promise<DocSummary> {
  const response = await api('POST', '/api/docs', { cookie, body: doc })
  expect(response.status).toBe(201)
  return ((await response.json()) as { doc: DocSummary }).doc
}

/** A GET sent with its own Host header, which fetch can't set. */
function getWithHost(path: string, host: string) {
  return new Promise<{ status: number; location: string | undefined; body: string }>((resolve, reject) => {
    const request = http.get(`${baseUrl}${path}`, { headers: { Host: host } }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        body += chunk
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, body }))
    })
    request.on('error', reject)
  })
}

async function expectError(response: Response, status: number, error: string, label?: string) {
  expect(response.status, label).toBe(status)
  expect(await response.json(), label).toEqual({ error })
}

// Each sign-up and sign-in runs scrypt, which is slow on purpose.
describe('accounts', { timeout: 30_000 }, () => {
  it('signs up with an HttpOnly, SameSite=Strict session cookie that /api/me accepts', async () => {
    const response = await api('POST', '/api/auth/sign-up', { body: { username: 'p07', password: 'correct horse' } })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ username: 'p07' })
    const [setCookie] = response.headers.getSetCookie()
    expect(setCookie).toMatch(/^pagepal_session=[\w-]{43};/)
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Strict')
    expect(setCookie).toContain('Path=/')
    expect(setCookie).toContain(`Max-Age=${30 * 24 * 60 * 60}`) // 30 days

    const me = await api('GET', '/api/me', { cookie: sessionCookie(response) })
    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({ username: 'p07' })
    await expectError(await api('GET', '/api/me'), 401, 'signedOut')
  })

  it('refuses a username that is taken in any case, and invalid input', async () => {
    await signUp('p08')
    await expectError(
      await api('POST', '/api/auth/sign-up', { body: { username: 'P08', password: 'another password' } }),
      409,
      'usernameTaken',
    )
    const invalid: [unknown, string][] = [
      [{ username: 'a', password: 'correct horse' }, 'invalidUsername'],
      [{ username: 'has space', password: 'correct horse' }, 'invalidUsername'],
      [{ password: 'correct horse' }, 'invalidUsername'],
      [{ username: 'p09', password: 'short' }, 'invalidPassword'],
      [{ username: 'p09', password: 12345678 }, 'invalidPassword'],
    ]
    for (const [body, error] of invalid) {
      await expectError(await api('POST', '/api/auth/sign-up', { body }), 400, error, JSON.stringify(body))
    }
  })

  it('signs in, refuses a wrong password and an unknown user alike, and signs out', async () => {
    await signUp('p10')
    const signIn = await api('POST', '/api/auth/sign-in', { body: { username: 'P10', password: 'correct horse' } })
    expect(signIn.status).toBe(200)
    expect(await signIn.json()).toEqual({ username: 'p10' })
    const cookie = sessionCookie(signIn)
    expect((await api('GET', '/api/me', { cookie })).status).toBe(200)

    const wrongPassword = { username: 'p10', password: 'wrong horse' }
    await expectError(await api('POST', '/api/auth/sign-in', { body: wrongPassword }), 401, 'wrongCredentials')
    const unknownUser = { username: 'nobody', password: 'correct horse' }
    await expectError(await api('POST', '/api/auth/sign-in', { body: unknownUser }), 401, 'wrongCredentials')
    await expectError(await api('POST', '/api/auth/sign-in', { body: { username: 'p10' } }), 400, 'badRequest')

    const signOut = await api('POST', '/api/auth/sign-out', { cookie })
    expect(signOut.status).toBe(204)
    expect(signOut.headers.getSetCookie()[0]).toMatch(/^pagepal_session=;/)
    await expectError(await api('GET', '/api/me', { cookie }), 401, 'signedOut')
  })
})

describe('docs', { timeout: 30_000 }, () => {
  it('reports reading progress and Option A text-page fallbacks', async () => {
    const cookie = await signUp('progress1')
    const doc = await addDoc(cookie)

    let list = (await (await api('GET', '/api/docs', { cookie })).json()) as { docs: DocSummary[] }
    expect(list.docs[0]).toMatchObject({ lastReadAt: null, currentPage: null })

    const savedBefore = Date.now()
    expect((await api('PUT', `/api/docs/${doc.id}/position`, {
      cookie,
      body: { view: 'pdf', location: { pageNumber: 2, left: 0, top: 792, zoom: 'page-width' } },
    })).status).toBe(204)
    list = (await (await api('GET', '/api/docs', { cookie })).json()) as { docs: DocSummary[] }
    expect(list.docs[0].lastReadAt).toEqual(expect.any(Number))
    expect(list.docs[0].lastReadAt).toBeGreaterThanOrEqual(savedBefore)
    expect(list.docs[0].currentPage).toBe(2)

    await expectError(await api('PUT', `/api/docs/${doc.id}/position`, {
      cookie,
      body: { view: 'text', paragraphId: 'p3', zoom: 1, page: 0 },
    }), 400, 'invalidPosition')
    await expectError(await api('PUT', `/api/docs/${doc.id}/position`, {
      cookie,
      body: { view: 'text', paragraphId: 'p3', zoom: 1, page: 1.5 },
    }), 400, 'invalidPosition')

    expect((await api('PUT', `/api/docs/${doc.id}/position`, {
      cookie,
      body: { view: 'text', paragraphId: 'p3', zoom: 1 },
    })).status).toBe(204)
    list = (await (await api('GET', '/api/docs', { cookie })).json()) as { docs: DocSummary[] }
    expect(list.docs[0].currentPage).toBeNull()

    db.prepare('DELETE FROM positions WHERE doc_id = ?').run(doc.id)
    db.prepare('INSERT INTO positions (doc_id, position, saved_at) VALUES (?, ?, ?)').run(doc.id, '{bad-json', Date.now())
    list = (await (await api('GET', '/api/docs', { cookie })).json()) as { docs: DocSummary[] }
    expect(list.docs[0].currentPage).toBeNull()
  })

  it('adds, lists, opens, remembers the place in, and removes a doc', async () => {
    const cookie = await signUp('reader1')
    const added = await addDoc(cookie)
    expect(added).toEqual({
      id: expect.any(String),
      name: 'Reading study',
      addedAt: expect.any(Number),
      pageCount: 2,
      sectionCount: 2,
      paragraphCount: 3,
      hasThumbnail: true,
      lastReadAt: null,
      currentPage: null,
    })
    const second = await addDoc(cookie, newDoc({ name: 'Second', thumbnail: null }))
    expect(second.hasThumbnail).toBe(false)
    expect(await (await api('GET', '/api/docs', { cookie })).json()).toEqual({ docs: [second, added] })

    const opened = await api('GET', `/api/docs/${added.id}`, { cookie })
    expect(await opened.json()).toEqual({
      doc: { id: added.id, name: 'Reading study', addedAt: added.addedAt, pageCount: 2, sections: SECTIONS },
      position: null,
    })

    const file = await api('GET', `/api/docs/${added.id}/file`, { cookie })
    expect(file.headers.get('content-type')).toBe('application/pdf')
    expect(file.headers.get('etag')).toBeNull()
    expect(Buffer.from(await file.arrayBuffer())).toEqual(PDF_BYTES)
    const thumbnail = await api('GET', `/api/docs/${added.id}/thumbnail`, { cookie })
    expect(thumbnail.headers.get('content-type')).toBe('image/jpeg')
    expect(Buffer.from(await thumbnail.arrayBuffer())).toEqual(THUMBNAIL_BYTES)
    await expectError(await api('GET', `/api/docs/${second.id}/thumbnail`, { cookie }), 404, 'notFound')

    for (const position of [
      { view: 'pdf', location: { pageNumber: 2, left: 0, top: 792, zoom: 'page-width' } },
      { view: 'text', paragraphId: 'p3', zoom: 1.5 },
    ]) {
      expect((await api('PUT', `/api/docs/${added.id}/position`, { cookie, body: position })).status).toBe(204)
      const reopened = (await (await api('GET', `/api/docs/${added.id}`, { cookie })).json()) as { position: unknown }
      expect(reopened.position).toEqual(position)
    }

    expect((await api('DELETE', `/api/docs/${added.id}`, { cookie })).status).toBe(204)
    await expectError(await api('GET', `/api/docs/${added.id}`, { cookie }), 404, 'notFound')
    await expectError(await api('GET', `/api/docs/${added.id}/file`, { cookie }), 404, 'notFound')
    await expectError(await api('DELETE', `/api/docs/${added.id}`, { cookie }), 404, 'notFound')
    expect(await (await api('GET', '/api/docs', { cookie })).json()).toEqual({ docs: [second] })
  })

  it("keeps each user's docs to themselves", async () => {
    const owner = await signUp('owner1')
    const doc = await addDoc(owner)
    const other = await signUp('other1')
    expect(await (await api('GET', '/api/docs', { cookie: other })).json()).toEqual({ docs: [] })

    const attempts: [string, string, unknown?][] = [
      ['GET', `/api/docs/${doc.id}`],
      ['GET', `/api/docs/${doc.id}/file`],
      ['GET', `/api/docs/${doc.id}/thumbnail`],
      ['PUT', `/api/docs/${doc.id}/position`, { view: 'text', paragraphId: 'p1', zoom: 'page-width' }],
      ['DELETE', `/api/docs/${doc.id}`],
    ]
    for (const [method, path, body] of attempts) {
      await expectError(await api(method, path, { cookie: other, body }), 404, 'notFound', `${method} ${path}`)
    }

    const opened = await api('GET', `/api/docs/${doc.id}`, { cookie: owner })
    expect(opened.status).toBe(200)
    expect(((await opened.json()) as { position: unknown }).position).toBeNull()
  })

  it('refuses a doc that is not a PDF or whose text is malformed', async () => {
    const cookie = await signUp('reader2')
    const [note, method] = SECTIONS
    const invalid: [string, unknown][] = [
      ['not a PDF', newDoc({ pdf: Buffer.from('<html>').toString('base64') })],
      ['PDF header past the first 1 KiB', newDoc({ pdf: Buffer.concat([Buffer.alloc(1024, ' '), PDF_BYTES]).toString('base64') })],
      ['thumbnail not a JPEG', newDoc({ thumbnail: Buffer.from('GIF89a').toString('base64') })],
      ['thumbnail over 1 MiB', newDoc({ thumbnail: Buffer.concat([THUMBNAIL_BYTES, Buffer.alloc(1024 * 1024)]).toString('base64') })],
      ['empty name', newDoc({ name: '' })],
      ['no pages', newDoc({ pageCount: 0 })],
      ['sections not a list', { ...newDoc(), sections: 'none' }],
      ['box past the last page', newDoc({ pageCount: 1, sections: [note, method] })],
      ['paragraph without boxes', newDoc({ sections: [{ ...note, paragraphs: [{ ...note.paragraphs[0], boxes: [] }] }] })],
      ['title box without sides', { ...newDoc(), sections: [{ ...method, titleBox: { page: 1 } }] }],
      ['no body', undefined],
    ]
    for (const [label, body] of invalid) {
      await expectError(await api('POST', '/api/docs', { cookie, body }), 400, 'invalidDoc', label)
    }
    expect(await (await api('GET', '/api/docs', { cookie })).json()).toEqual({ docs: [] })
  })

  it('refuses a PDF over 50 MB with a 413, though the request fits the body limit', async () => {
    const cookie = await signUp('reader5')
    const pdf = Buffer.concat([PDF_BYTES, Buffer.alloc(MAX_PDF_BYTES + 1 - PDF_BYTES.length)])
    await expectError(await api('POST', '/api/docs', { cookie, body: newDoc({ pdf: pdf.toString('base64') }) }), 413, 'tooLarge')
  })

  it('accepts a PDF with a few bytes before its header, as PDF readers do', async () => {
    const cookie = await signUp('reader4')
    const pdf = Buffer.concat([Buffer.from('junk\r\n'), PDF_BYTES])
    const { id } = await addDoc(cookie, newDoc({ pdf: pdf.toString('base64') }))
    const file = await api('GET', `/api/docs/${id}/file`, { cookie })
    expect(Buffer.from(await file.arrayBuffer())).toEqual(pdf)
  })

  it('refuses an invalid reading position, and a position body over 16 KB', async () => {
    const cookie = await signUp('reader3')
    const { id } = await addDoc(cookie)
    const location = { pageNumber: 1, left: 0, top: 792, zoom: 1 }
    const invalid: unknown[] = [
      { view: 'pdf', location: { ...location, pageNumber: 0 } },
      { view: 'pdf', location: { ...location, pageNumber: 3 } },
      { view: 'pdf', location: { ...location, pageNumber: 1.5 } },
      { view: 'pdf', location: { ...location, left: '0' } },
      { view: 'pdf', location: { ...location, top: null } },
      { view: 'pdf', location: { ...location, zoom: 0.25 } },
      { view: 'pdf', location: { ...location, zoom: 'fit' } },
      { view: 'pdf' },
      { view: 'text', paragraphId: 's1', zoom: 1 },
      { view: 'text', paragraphId: 'p12345678', zoom: 1 },
      { view: 'text', paragraphId: 'p1', zoom: 5 },
      { view: 'text', paragraphId: 'p1' },
      { view: 'text', paragraphId: 'p1', zoom: 1, page: 3 },
      { view: 'text', paragraphId: 'p1', zoom: 1, page: 1.5 },
      { view: 'scroll', paragraphId: 'p1', zoom: 1 },
    ]
    for (const body of invalid) {
      await expectError(await api('PUT', `/api/docs/${id}/position`, { cookie, body }), 400, 'invalidPosition', JSON.stringify(body))
    }

    const padded = { view: 'text', paragraphId: 'p1', padding: 'x'.repeat(20_000) }
    await expectError(await api('PUT', `/api/docs/${id}/position`, { cookie, body: padded }), 413, 'tooLarge')
    const malformed = await fetch(`${baseUrl}/api/docs/${id}/position`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: '{"view": "text", ',
    })
    await expectError(malformed, 400, 'badRequest')
  })
})

describe('requests the app would never make', () => {
  it('needs JSON for POST, PUT and DELETE, even without a body', async () => {
    // fetch sends a string body as text/plain.
    const textPost = await fetch(`${baseUrl}/api/auth/sign-in`, { method: 'POST', body: 'username=p07&password=x' })
    await expectError(textPost, 415, 'jsonOnly')
    await expectError(await fetch(`${baseUrl}/api/docs/some-id`, { method: 'DELETE' }), 415, 'jsonOnly')
  })

  it('refuses JSON in a charset other than UTF-8', async () => {
    const response = await fetch(`${baseUrl}/api/auth/sign-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=iso-8859-1' },
      body: '{}',
    })
    await expectError(response, 415, 'jsonOnly')
  })

  it('refuses a request addressed to another host name', async () => {
    const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const request = http.get(`${baseUrl}/api/me`, { headers: { Host: 'evil.example' } }, (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          body += chunk
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
      })
      request.on('error', reject)
    })
    expect(response).toEqual({ status: 403, body: JSON.stringify({ error: 'wrongHost' }) })
  })

  it('answers an unknown API path with JSON', async () => {
    const response = await fetch(`${baseUrl}/api/nope`)
    expect(response.headers.get('content-type')).toMatch(/^application\/json/)
    await expectError(response, 404, 'notFound')
  })

  it('serves the pdf.js fonts from this server', async () => {
    const response = await fetch(`${baseUrl}/pdfjs/standard_fonts/FoxitSerif.pfb`)
    expect(response.status).toBe(200)
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0)
  })

  it('answers a missing pdf.js file with a 404, where other paths get the app page', async () => {
    const port = new URL(baseUrl).port
    expect((await getWithHost('/read/some-id', `localhost:${port}`)).body).toBe(APP_PAGE)
    for (const path of ['/pdfjs/standard_fonts/Missing.pfb', '/pdfjs/missing.js']) {
      const response = await fetch(`${baseUrl}${path}`)
      expect(response.status, path).toBe(404)
      expect(await response.text(), path).not.toBe(APP_PAGE)
    }
  })

  it('serves local face and hand models and their runtimes, returning 404 for missing assets', async () => {
    for (const path of [
      '/mediapipe/wasm/vision_wasm_internal.wasm',
      '/mediapipe/wasm/vision_wasm_module_internal.js',
      '/mediapipe/wasm/vision_wasm_module_internal.wasm',
      '/mediapipe/models/face_landmarker.task',
      '/mediapipe/models/hand_landmarker.task',
    ]) {
      const response = await fetch(`${baseUrl}${path}`)
      expect(response.status, path).toBe(200)
      expect((await response.arrayBuffer()).byteLength, path).toBeGreaterThan(0)
    }
    for (const path of ['/mediapipe/wasm/missing.js', '/mediapipe/models/missing.task', '/mediapipe/missing.js']) {
      const missing = await fetch(`${baseUrl}${path}`)
      expect(missing.status, path).toBe(404)
      expect(await missing.text(), path).not.toBe(APP_PAGE)
    }
  })

  it("serves Whisper's runtime from this server, and nothing else from its folder", async () => {
    for (const path of ['/whisper/ort/ort-wasm-simd-threaded.asyncify.mjs', '/whisper/ort/ort-wasm-simd-threaded.asyncify.wasm']) {
      const response = await fetch(`${baseUrl}${path}`)
      expect(response.status, path).toBe(200)
      // The browser imports the .mjs as a module and compiles the .wasm while it streams: both need these types.
      expect(response.headers.get('content-type'), path).toMatch(path.endsWith('.mjs') ? /javascript/ : /^application\/wasm/)
      expect((await response.arrayBuffer()).byteLength, path).toBeGreaterThan(0)
    }
    for (const path of ['/whisper/ort/ort.node.min.js', '/whisper/ort/..%2Fpackage.json', '/whisper/models/missing/config.json', '/whisper/missing.js']) {
      const missing = await fetch(`${baseUrl}${path}`)
      expect(missing.status, path).toBe(404)
      expect(await missing.text(), path).not.toBe(APP_PAGE)
    }
  })

  it('sends a page asked for at 127.0.0.1 to the same place at localhost, where the camera works without an alert', async () => {
    const port = new URL(baseUrl).port
    const page = await fetch(`${baseUrl}/read/some-id?from=library`, { redirect: 'manual' })
    expect(page.status).toBe(302)
    expect(page.headers.get('location')).toBe(`http://localhost:${port}/read/some-id?from=library`)
    expect((await fetch(`${baseUrl}/api/nope`, { redirect: 'manual' })).status).toBe(404)
    expect((await fetch(`${baseUrl}/pdfjs/missing.js`, { redirect: 'manual' })).status).toBe(404)
    expect((await fetch(`${baseUrl}/mediapipe/missing.js`, { redirect: 'manual' })).status).toBe(404)
    expect(await getWithHost('/read/some-id', `localhost:${port}`)).toMatchObject({ status: 200, body: APP_PAGE })
    expect(await getWithHost('/read/some-id', 'evil.example')).toMatchObject({ status: 403, location: undefined })
  })
})

describe('Books and notebook', () => {
  it('keeps the EPUB file and its paragraph position separate from PDF rendering', async () => {
    const cookie = await signUp('epub_reader')
    const pdf = Buffer.from('PK\x03\x04mimetypeapplication/epub+zip').toString('base64')
    const sections = [{ ...SECTIONS[0], paragraphs: [{ ...SECTIONS[0].paragraphs[0], boxes: [] }] }]
    const book = await addDoc(cookie, newDoc({ format: 'epub', pdf, sections }))
    const path = '/api/docs/' + book.id
    const file = await api('GET', path + '/file', {cookie})
    expect(file.headers.get('content-type')).toContain('application/epub+zip')
    expect(Buffer.from(await file.arrayBuffer()).toString('base64')).toBe(pdf)
    const position = {view:'text', paragraphId:'p1', page:1, zoom:'page-width'}
    expect((await api('PUT',path+'/position',{cookie,body:position})).ok).toBe(true)
    expect(await (await api('GET',path,{cookie})).json()).toMatchObject({doc:{format:'epub'}, position})
    expect((await api('POST','/api/docs',{cookie,body:newDoc({format:'epub'})})).status).toBe(400)
  })

  it('keeps marks private, supports deletion and removes them with the book', async () => {
    const cookie = await signUp('note_owner')
    const other = await signUp('another_reader')
    const book = await addDoc(cookie)
    const path = '/api/docs/' + book.id
    const body = {paragraphId:'p1', note:'Private note', highlight:true, bookmark:true}
    const save = (mark: typeof body) => api('PUT',path+'/marks',{cookie,body:mark})
    expect((await save(body)).ok).toBe(true)
    expect((await api('GET',path,{cookie:other})).status).toBe(404)
    expect((await api('PUT',path+'/marks',{cookie:other,body})).status).toBe(404)
    expect((await save({...body,note:'a'.repeat(2001)})).status).toBe(400)
    expect(await (await api('GET',path,{cookie})).json()).toMatchObject({doc:{marks:[body]}})
    const lookup = () => db.prepare('SELECT mark FROM reading_marks WHERE doc_id = ?').get(book.id)
    await save({...body,highlight:false,bookmark:false,note:''})
    expect(lookup()).toBeUndefined()
    await save(body)
    await api('DELETE',path,{cookie})
    expect(lookup()).toBeUndefined()
  })
})
