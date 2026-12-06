import { describe, expect, it } from 'vitest'
import { ApiError, UNREACHABLE_MESSAGE } from '../api.ts'
import { buddyTrouble } from './offerText.ts'

describe('buddyTrouble', () => {
  it('says the buddy is off, with nothing to retry', () => {
    expect(buddyTrouble(new ApiError(503, 'buddyOff'), 'recap')).toEqual({
      text: "Your buddy can't write a recap on this laptop, because its answers are switched off. You can keep reading as usual.",
      canRetry: false,
    })
  })

  it('offers Try again for a busy, slow or failed buddy, naming what it was writing', () => {
    expect(buddyTrouble(new ApiError(429, 'buddyBusy'), 'quiz')).toMatchObject({ canRetry: true, text: expect.stringMatching(/in a minute/) })
    expect(buddyTrouble(new ApiError(504, 'buddyTimeout'), 'explain')).toEqual({ text: 'Your explanation took too long to write. Try again?', canRetry: true })
    expect(buddyTrouble(new ApiError(502, 'buddyFailed'), 'chat')).toEqual({ text: 'Something went wrong while writing your answer. Try again?', canRetry: true })
  })

  it('says when PagePal itself is not responding', () => {
    expect(buddyTrouble(new ApiError(0, 'unreachable'), 'recap')).toEqual({ text: UNREACHABLE_MESSAGE, canRetry: true })
  })

  it("doesn't offer a retry that can't work when the paragraphs are gone", () => {
    expect(buddyTrouble(new ApiError(404, 'notFound'), 'quiz').canRetry).toBe(false)
  })

  it('treats anything unexpected as a failure worth retrying', () => {
    expect(buddyTrouble(new TypeError('boom'), 'recap')).toEqual({ text: 'Something went wrong while writing your recap. Try again?', canRetry: true })
  })
})
