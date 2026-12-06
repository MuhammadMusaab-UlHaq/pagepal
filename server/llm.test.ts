import { describe, expect, it } from 'vitest'
import { DEFAULT_GROQ_MODEL, failureOf, GROQ_CHAT_URL, groqLlm, LlmError, llmFromEnv, noLlm } from './llm.ts'

const REQUEST = { system: 'Stick to the text.', prompt: 'Recap this.' }

/** A stand-in for fetch that records the call and answers with `status` and `body`. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }) as typeof fetch
  return { calls, fetchFn }
}

function chatAnswer(content: unknown) {
  return { choices: [{ message: { role: 'assistant', content } }] }
}

describe('failureOf', () => {
  it('reports our own time limit as a timeout, whatever the status', () => {
    expect(failureOf(null, true)).toBe('timeout')
    expect(failureOf(429, true)).toBe('timeout')
  })

  it("reports Groq's rate limit as busy", () => {
    expect(failureOf(429, false)).toBe('busy')
  })

  it('reports anything else as failed', () => {
    for (const status of [400, 401, 404, 413, 500, 503, null]) expect(failureOf(status, false)).toBe('failed')
  })
})

describe('groqLlm', () => {
  it('sends the rules and the prompt with the key, and returns the trimmed answer', async () => {
    const { calls, fetchFn } = fakeFetch(200, chatAnswer('  You read about leaves.  '))
    expect(await groqLlm('test-key', 'some-model', fetchFn).text(REQUEST)).toBe('You read about leaves.')

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(GROQ_CHAT_URL)
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer test-key' })
    const sent = JSON.parse(calls[0].init.body as string)
    expect(sent).toMatchObject({
      model: 'some-model',
      messages: [
        { role: 'system', content: REQUEST.system },
        { role: 'user', content: REQUEST.prompt },
      ],
      temperature: 0.3,
      include_reasoning: false,
    })
    expect(sent.response_format).toBeUndefined()
  })

  it('asks for strict JSON-schema output and parses it', async () => {
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }
    const { calls, fetchFn } = fakeFetch(200, chatAnswer('{"ok":true}'))
    expect(await groqLlm('k', 'm', fetchFn).json(REQUEST, schema)).toEqual({ ok: true })
    expect(JSON.parse(calls[0].init.body as string).response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'answer', strict: true, schema },
    })
  })

  it("passes on Groq's status when it refuses", async () => {
    await expect(groqLlm('bad', 'm', fakeFetch(401, { error: { message: 'Invalid API Key' } }).fetchFn).text(REQUEST))
      .rejects.toMatchObject({ failure: 'failed', status: 401 })
    await expect(groqLlm('k', 'm', fakeFetch(429, { error: {} }).fetchFn).text(REQUEST))
      .rejects.toMatchObject({ failure: 'busy', status: 429 })
    await expect(groqLlm('k', 'm', fakeFetch(502, '<html>Bad gateway</html>').fetchFn).text(REQUEST))
      .rejects.toMatchObject({ failure: 'failed', status: 502 })
  })

  it('fails on a blank, missing or unparsable answer', async () => {
    for (const body of [chatAnswer('   '), chatAnswer(null), { choices: [] }, 'not json']) {
      await expect(groqLlm('k', 'm', fakeFetch(200, body).fetchFn).text(REQUEST)).rejects.toMatchObject({ failure: 'failed' })
    }
    await expect(groqLlm('k', 'm', fakeFetch(200, chatAnswer('not json')).fetchFn).json(REQUEST, {}))
      .rejects.toMatchObject({ failure: 'failed' })
  })

  it('fails without a status when Groq never answers', async () => {
    const offline = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch
    await expect(groqLlm('k', 'm', offline).text(REQUEST)).rejects.toMatchObject({ failure: 'failed', status: null })
  })
})

describe('noLlm', () => {
  it('fails every call with off', async () => {
    await expect(noLlm.text(REQUEST)).rejects.toEqual(new LlmError('off'))
    await expect(noLlm.json(REQUEST, {})).rejects.toMatchObject({ failure: 'off' })
  })
})

describe('llmFromEnv', () => {
  it('is off without a key, or with a blank one', () => {
    expect(llmFromEnv({})).toBeNull()
    expect(llmFromEnv({ GROQ_API_KEY: '  ' })).toBeNull()
  })

  it('uses Groq when a key is set', () => {
    expect(llmFromEnv({ GROQ_API_KEY: 'test-key' })).not.toBeNull()
    expect(DEFAULT_GROQ_MODEL).toBe('openai/gpt-oss-20b')
  })
})
