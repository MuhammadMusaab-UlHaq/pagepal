// The buddy's answers: recaps, simpler explanations, quizzes and chat answers on the signed-in user's own paragraphs.
// The browser names paragraphs by ID and the server reads their text from the stored doc, so Groq only ever
// sees text from a PDF this user added. Nothing here stores or logs that text or Groq's answers.
import type { DatabaseSync } from 'node:sqlite'
import express from 'express'
import type { Response, Router } from 'express'
import { MAX_CHAT_QUESTION_CHARS, MAX_INTERVENTION_PARAGRAPHS } from '../src/limits.ts'
import type { Section } from '../src/types.ts'
import { currentUser, requireUser } from './auth.ts'
import { PARAGRAPH_ID_PATTERN, SMALL_JSON_LIMIT_BYTES, isRecord } from './docs.ts'
import { LlmError } from './llm.ts'
import type { Llm, LlmFailure } from './llm.ts'
import { chatPrompt, explainPrompt, quizPrompt, recapPrompt } from './prompts.ts'
import type { ReadingParagraph } from './prompts.ts'
import { QUIZ_SCHEMA, readQuiz } from './quiz.ts'

const MAX_DOC_ID_CHARS = 100

// 429 and 503 let the browser tell "try again in a moment" from "the buddy is switched off".
const FAILURE_STATUS: Record<LlmFailure, { status: number; error: string }> = {
  off: { status: 503, error: 'buddyOff' },
  busy: { status: 429, error: 'buddyBusy' },
  timeout: { status: 504, error: 'buddyTimeout' },
  failed: { status: 502, error: 'buddyFailed' },
}

interface Ask {
  docId: string
  paragraphIds: string[]
}

export function buddyRouter(db: DatabaseSync, llm: Llm): Router {
  const router = express.Router()
  router.use(requireUser(db))
  router.use(express.json({ limit: SMALL_JSON_LIMIT_BYTES }))

  // A recap covers the paragraphs read before a distraction; the context layer picks them.
  router.post('/recap', async (req, res) => {
    const reading = lookUp(res, readAsk(req.body, MAX_INTERVENTION_PARAGRAPHS))
    if (reading) await reply(res, async () => ({ text: await llm.text(recapPrompt(reading)) }))
  })

  // An explanation is always about the one paragraph the student keeps rereading.
  router.post('/explain', async (req, res) => {
    const reading = lookUp(res, readAsk(req.body, 1))
    if (reading) await reply(res, async () => ({ text: await llm.text(explainPrompt(reading)) }))
  })

  // A quiz checks the section just finished; the context layer passes its paragraphs.
  router.post('/quiz', async (req, res) => {
    const reading = lookUp(res, readAsk(req.body, MAX_INTERVENTION_PARAGRAPHS))
    if (reading) await reply(res, async () => ({ questions: readQuiz(await llm.json(quizPrompt(reading), QUIZ_SCHEMA)) }))
  })

  // Chat answers a question about what's on screen: the browser passes the current paragraph or page.
  // One question at a time, no history: each answer stands on the text alone.
  router.post('/chat', async (req, res) => {
    const question = readQuestion(req.body)
    const reading = lookUp(res, question === null ? null : readAsk(req.body, MAX_INTERVENTION_PARAGRAPHS))
    if (reading && question !== null) await reply(res, async () => ({ text: await llm.text(chatPrompt(reading, question)) }))
  })

  /** The asked-for paragraphs in reading order, or null once it has sent the error. */
  function lookUp(res: Response, ask: Ask | null): ReadingParagraph[] | null {
    if (!ask) {
      res.status(400).json({ error: 'invalidRequest' })
      return null
    }
    const row = db
      .prepare('SELECT sections FROM docs WHERE id = ? AND user_id = ?')
      .get(ask.docId, currentUser(res).id) as { sections: string } | undefined
    const reading = row ? pickParagraphs(JSON.parse(row.sections), ask.paragraphIds) : null
    if (!reading) {
      res.status(404).json({ error: 'notFound' })
      return null
    }
    return reading
  }

  return router
}

async function reply(res: Response, answer: () => Promise<object>): Promise<void> {
  try {
    res.json(await answer())
  } catch (error) {
    if (!(error instanceof LlmError)) throw error
    // The kind and Groq's status only, never the text, so a bad key or model name shows up here.
    if (error.failure === 'failed') console.error(error.message)
    const { status, error: code } = FAILURE_STATUS[error.failure]
    res.status(status).json({ error: code })
  }
}

/** The chat question, trimmed; null if it's missing, blank or too long. */
function readQuestion(body: unknown): string | null {
  const question = isRecord(body) ? body.question : undefined
  if (typeof question !== 'string') return null
  const trimmed = question.trim()
  return trimmed.length >= 1 && trimmed.length <= MAX_CHAT_QUESTION_CHARS ? trimmed : null
}

function readAsk(body: unknown, maxParagraphs: number): Ask | null {
  if (!isRecord(body)) return null
  const { docId, paragraphIds } = body
  if (typeof docId !== 'string' || docId.length < 1 || docId.length > MAX_DOC_ID_CHARS) return null
  if (!Array.isArray(paragraphIds) || paragraphIds.length < 1 || paragraphIds.length > maxParagraphs) return null
  if (!paragraphIds.every((id) => typeof id === 'string' && PARAGRAPH_ID_PATTERN.test(id))) return null
  return { docId, paragraphIds }
}

/** In reading order whatever order they were asked in; null if any ID isn't in the doc. */
export function pickParagraphs(sections: Section[], ids: string[]): ReadingParagraph[] | null {
  const wanted = new Set(ids)
  const reading: ReadingParagraph[] = []
  for (const section of sections) {
    for (const paragraph of section.paragraphs) {
      if (wanted.delete(paragraph.id)) reading.push({ sectionTitle: section.title, text: paragraph.text })
    }
  }
  return wanted.size === 0 ? reading : null
}
