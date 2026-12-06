// The quiz's shape: what Groq is asked to return, and the check its answer must pass before the browser sees it.
// Groq's strict JSON-schema mode guarantees the field names and types, but not the counts, so those are checked here.
import { LlmError } from './llm.ts'

export const MAX_QUIZ_QUESTIONS = 2
export const QUIZ_OPTION_COUNT = 3
const MAX_QUIZ_TEXT_CHARS = 300 // a question or an option; anything longer isn't a short quiz

/** One multiple-choice question. `answer` is the index of the right option. */
export interface QuizQuestion {
  question: string
  options: string[]
  answer: number
}

// Strict mode: every property required and no extras. Groq's docs don't promise minItems/maxItems,
// so the counts are left to readQuiz.
export const QUIZ_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          answer: { type: 'integer' },
        },
        required: ['question', 'options', 'answer'],
        additionalProperties: false,
      },
    },
  },
  required: ['questions'],
  additionalProperties: false,
}

/**
 * The questions from Groq's answer, at most MAX_QUIZ_QUESTIONS, with the options shuffled: models tend to put the
 * right answer first. Throws LlmError('failed') if no question is usable.
 * `random` is for tests.
 */
export function readQuiz(value: unknown, random: () => number = Math.random): QuizQuestion[] {
  const questions = (value as { questions?: unknown } | null)?.questions
  if (!Array.isArray(questions) || questions.length < 1) throw new LlmError('failed')
  // Extra questions are dropped rather than failing the whole quiz; a bad one fails it, since the student
  // would see a broken question otherwise.
  return questions.slice(0, MAX_QUIZ_QUESTIONS).map((question) => {
    const checked = readQuestion(question)
    if (!checked) throw new LlmError('failed')
    return shuffled(checked, random)
  })
}

function readQuestion(value: unknown): QuizQuestion | null {
  if (typeof value !== 'object' || value === null) return null
  const { question, options, answer } = value as Record<string, unknown>
  if (!isQuizText(question)) return null
  if (!Array.isArray(options) || options.length !== QUIZ_OPTION_COUNT || !options.every(isQuizText)) return null
  const trimmed = options.map((option) => option.trim())
  // Two identical options would make the question unanswerable.
  if (new Set(trimmed.map((option) => option.toLowerCase())).size !== QUIZ_OPTION_COUNT) return null
  if (typeof answer !== 'number' || !Number.isInteger(answer) || answer < 0 || answer >= QUIZ_OPTION_COUNT) return null
  return { question: question.trim(), options: trimmed, answer }
}

function isQuizText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_QUIZ_TEXT_CHARS
}

// Fisher–Yates, keeping track of where the right option ends up.
function shuffled(question: QuizQuestion, random: () => number): QuizQuestion {
  const order = question.options.map((_, index) => index)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return {
    question: question.question,
    options: order.map((index) => question.options[index]),
    answer: order.indexOf(question.answer),
  }
}
