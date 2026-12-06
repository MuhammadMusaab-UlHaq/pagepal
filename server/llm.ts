// Groq called from this server so the API key never reaches the browser
// only the para text a route passes in goes to Groq. no logs prompts or answers.

export const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions'
// Groq's fastest production chat model, and one of the few with strict JSON-schema output (the quiz needs it).
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b'
// long enough for a quiz on a slow connection short enough that a card offered now still makes sense.
export const BUDDY_TIMEOUT_MS = 20_000
const RATE_LIMITED_STATUS = 429
const LLM_TEMPERATURE = 0.3

// what went wrong no key set, rate-limited, too slow, or anything else.
export type LlmFailure = 'off' | 'busy' | 'timeout' | 'failed'

export class LlmError extends Error {
  readonly failure: LlmFailure
  readonly status: number | null // Groq's HTTP status, if it answered: 401 bad key, 404 unknown model
  constructor(failure: LlmFailure, status: number | null = null) {
    super(`Buddy answer failed: ${failure}${status === null ? '' : ` (Groq status ${status})`}`)
    this.failure = failure
    this.status = status
  }
}

export interface LlmRequest {
  system: string // the rules
  prompt: string // the paragraphs and the task
}

export interface Llm {
  /** Plain text. Throws LlmError. */
  text(request: LlmRequest): Promise<string>
  /** Parsed JSON shaped by `schema` (JSON Schema, strict: every property required, no extras). The caller still checks it. Throws LlmError. */
  json(request: LlmRequest, schema: object): Promise<unknown>
}

// Used when there's no API key every call fails with off and the reader works as before
export const noLlm: Llm = {
  text: () => Promise.reject(new LlmError('off')),
  json: () => Promise.reject(new LlmError('off')),
}

/** `fetchFn` is for tests. */
export function groqLlm(apiKey: string, model: string, fetchFn: typeof fetch = fetch): Llm {
  async function generate(request: LlmRequest, schema?: object): Promise<string> {
    const signal = AbortSignal.timeout(BUDDY_TIMEOUT_MS)
    let response: Response
    let body: unknown
    try {
      response = await fetchFn(GROQ_CHAT_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          // Low, so it sticks to the text instead of getting creative (Groq's default is 1).
          temperature: LLM_TEMPERATURE,
          // gpt-oss always reasons first and can't be told not to; keep it short and out of the answer.
          reasoning_effort: 'low',
          include_reasoning: false,
          ...(schema && { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } }),
        }),
        signal,
      })
    } catch {
      throw new LlmError(failureOf(null, signal.aborted))
    }
    // The status alone: an error body could repeat what was sent.
    if (!response.ok) throw new LlmError(failureOf(response.status, false), response.status)
    try {
      body = await response.json()
    } catch {
      throw new LlmError(failureOf(null, signal.aborted))
    }
    const text = answerText(body)
    if (!text) throw new LlmError('failed')
    return text
  }

  return {
    text: (request) => generate(request),
    async json(request, schema) {
      const text = await generate(request, schema)
      try {
        return JSON.parse(text)
      } catch {
        throw new LlmError('failed')
      }
    },
  }
}

// Sorts a failed call. `status`: Groq's HTTP status, null if it never answered. `timedOut`: our own time limit cancelled the call.
export function failureOf(status: number | null, timedOut: boolean): LlmFailure {
  if (timedOut) return 'timeout'
  if (status === RATE_LIMITED_STATUS) return 'busy'
  return 'failed'
}

// choices[0].message.content, trimmed; null if it's missing or blank.
function answerText(body: unknown): string | null {
  const content = (body as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content
  return typeof content === 'string' && content.trim() ? content.trim() : null
}

// Groq when GROQ_API_KEY is set otherwise the buddy is off
export function llmFromEnv(env: NodeJS.ProcessEnv): Llm | null {
  const apiKey = env.GROQ_API_KEY?.trim()
  if (!apiKey) return null
  return groqLlm(apiKey, env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL)
}
