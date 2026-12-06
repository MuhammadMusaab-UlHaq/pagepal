import { ApiError } from '@google/genai'
import { describe, expect, it } from 'vitest'
import { DEFAULT_GEMINI_MODEL, failureOf, LlmError, llmFromEnv, noLlm } from './llm.ts'

describe('failureOf', () => {
  it('reports our own time limit as a timeout, whatever the error', () => {
    expect(failureOf(new Error('aborted'), true)).toBe('timeout')
    expect(failureOf(new ApiError({ message: 'slow', status: 429 }), true)).toBe('timeout')
  })

  it("reports Gemini's rate limit as busy", () => {
    expect(failureOf(new ApiError({ message: 'Resource exhausted', status: 429 }), false)).toBe('busy')
  })

  it('reports anything else as failed', () => {
    expect(failureOf(new ApiError({ message: 'Bad key', status: 400 }), false)).toBe('failed')
    expect(failureOf(new ApiError({ message: 'Down', status: 503 }), false)).toBe('failed')
    expect(failureOf(new TypeError('fetch failed'), false)).toBe('failed')
    expect(failureOf('not an error', false)).toBe('failed')
  })
})

describe('noLlm', () => {
  it('fails every call with off', async () => {
    await expect(noLlm.text({ system: '', prompt: '' })).rejects.toEqual(new LlmError('off'))
    await expect(noLlm.json({ system: '', prompt: '' }, {})).rejects.toMatchObject({ failure: 'off' })
  })
})

describe('llmFromEnv', () => {
  it('is off without a key, or with a blank one', () => {
    expect(llmFromEnv({})).toBeNull()
    expect(llmFromEnv({ GEMINI_API_KEY: '  ' })).toBeNull()
  })

  it('uses Gemini when a key is set', () => {
    expect(llmFromEnv({ GEMINI_API_KEY: 'test-key' })).not.toBeNull()
    expect(DEFAULT_GEMINI_MODEL).toMatch(/^gemini-/)
  })
})
