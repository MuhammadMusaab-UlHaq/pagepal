// Starts PagePal on this laptop: `node server/main.ts` serves the built app from dist/, and with --dev
// it serves the source through Vite instead, with hot reload.
import { existsSync, mkdirSync } from 'node:fs'
import http from 'node:http'
import { isAbsolute, join, relative } from 'node:path'
import express from 'express'
import type { RequestHandler } from 'express'
import { createApp } from './app.ts'
import { openDatabase } from './db.ts'
import { llmFromEnv } from './llm.ts'

const PORT = 5173
const HOST = '127.0.0.1' // loopback only: nothing else on the network can reach the server
const PROJECT_DIR = join(import.meta.dirname, '..')
const DATA_DIR = join(PROJECT_DIR, 'data')
const DIST_DIR = join(PROJECT_DIR, 'dist')
const INDEX_FILE = join(DIST_DIR, 'index.html')
const ENV_FILE = join(PROJECT_DIR, '.env') // the Groq API key

// Settings already in the environment win over .env.
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE)
const llm = llmFromEnv(process.env)

const dev = process.argv.includes('--dev')
if (!dev && !existsSync(INDEX_FILE)) {
  console.error('Run npm run build first.')
  process.exit(1)
}

mkdirSync(DATA_DIR, { recursive: true })
const db = openDatabase(join(DATA_DIR, 'pagepal.db'))
const httpServer = http.createServer()

let frontend: RequestHandler
if (dev) {
  const { createServer, normalizePath } = await import('vite')
  // Vite matches deny globs against absolute paths, ignoring case, so '**/data/**' would also catch a parent folder named Data.
  const dataDenyGlob = `${normalizePath(DATA_DIR).replace(/[\\*?[\]{}()!+@|"]/g, '\\$&')}/**`
  const vite = await createServer({
    root: PROJECT_DIR,
    server: {
      middlewareMode: true,
      // Vite's hot-reload websocket shares our server and port, instead of opening a second port.
      ws: { server: httpServer },
      // By default Vite sends CORS headers to pages on any other localhost port, and it serves any project file,
      // so such a page could read the whole database.
      cors: false,
      // This list replaces Vite's default, so it starts with a copy of that default (from Vite 8.4).
      fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', dataDenyGlob] },
      // The database changes on every save; there's nothing in data/ for Vite to reload.
      watch: { ignored: [isInDataDir] },
    },
    appType: 'spa',
  })
  frontend = vite.middlewares
} else {
  const built = express.Router()
  built.use(express.static(DIST_DIR))
  built.get('/{*splat}', (_req, res) => res.sendFile(INDEX_FILE))
  frontend = built
}
httpServer.on('request', createApp(db, frontend, llm ?? undefined))

httpServer.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EADDRINUSE') throw error
  console.error(`Port ${PORT} is busy. Close the other app using it, then try again.`)
  process.exit(1)
})
httpServer.listen(PORT, HOST, () => {
  console.log(`PagePal is running at http://localhost:${PORT}`)
  if (!llm) console.log('Buddy answers are off: add GROQ_API_KEY to .env (see .env.example).')
})

function isInDataDir(file: string): boolean {
  const fromDataDir = relative(DATA_DIR, file)
  return !fromDataDir.startsWith('..') && !isAbsolute(fromDataDir)
}
