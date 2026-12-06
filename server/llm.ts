// Gemini called from this server so the API key never reaches the browser
// only the para text a route passes in goes to Google. no logs prompts or answers.
import { ApiError, GoogleGenAI } from '@google/genai'

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'
// long enough for a quiz on a slow connection short enough that a card offered now still makes sense.
export const BUDDY_TIMEOUT_MS = 20_000
const RATE_LIMITED_STATUS = 429

// what went wrong no key set, rate-limited, too slow, or anything else.
export type LlmFailure = 'off' | 'busy' | 'timeout' | 'failed'

export class LlmError extends Error {
  readonly failure: LlmFailure
  constructor(failure: LlmFailure) {
    super(`Buddy answer failed: ${failure}`)
    this.failure = failure
  }
}

export interface LlmRequest {
  system: string // the rules
  prompt: string // the paragraphs and the task
}

export interface Llm {
  /** Plain text. Throws LlmError. */
  text(request: LlmRequest): Promise<string>
  /** Parsed JSON shaped by `schema` (JSON Schema). The caller still checks it. Throws LlmError. */
  json(request: LlmRequest, schema: object): Promise<unknown>
}

// Used when there's no API key every call fails with off and the reader works as before
export const noLlm: Llm = {
  text: () => Promise.reject(new LlmError('off')),
  json: () => Promise.reject(new LlmError('off')),
}

export function geminiLlm(apiKey: string, model: string): Llm {
  const ai = new GoogleGenAI({ apiKey })

  async function generate(request: LlmRequest, schema?: object): Promise<string> {
    const signal = AbortSignal.timeout(BUDDY_TIMEOUT_MS)
    let text: string | undefined
    try {
      const response = await ai.models.generateContent({
        model,
        contents: request.prompt,
        config: {
          systemInstruction: request.system,
          abortSignal: signal,
          ...(schema && { responseMimeType: 'application/json', responseJsonSchema: schema }),
        },
      })
      text = response.text
    } catch (error) {
      throw new LlmError(failureOf(error, signal.aborted))
    }
    if (!text?.trim()) throw new LlmError('failed')
    return text.trim()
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

// Sorts an error from the Gemini SDK. `timedOut`: our own time limit cancelled the call.
export function failureOf(error: unknown, timedOut: boolean): LlmFailure {
  if (timedOut) return 'timeout'
  if (error instanceof ApiError && error.status === RATE_LIMITED_STATUS) return 'busy'
  return 'failed'
}

// Gemini when GEMINI_API_KEY is set otherwise the buddy is off
export function llmFromEnv(env: NodeJS.ProcessEnv): Llm | null {
  const apiKey = env.GEMINI_API_KEY?.trim()
  if (!apiKey) return null
  return geminiLlm(apiKey, env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL)
}
