import { describe, expect, it } from 'vitest'
import { ApiError, UNREACHABLE_MESSAGE } from '../api.ts'
import { buddyTrouble, chatAbout, chatNoText, optionLetter, quizFeedback, quizScoreText } from './offerText.ts'

describe('buddyTrouble', () => {
  it('says the buddy is off, with nothing to retry', () => {
    expect(buddyTrouble(new ApiError(503, 'buddyOff'), 'recap')).toEqual({
      text: "Your buddy can't write a recap on this laptop, because its answers are switched off. You can keep reading as usual.",
      canRetry: false,
    })
  })

  it('uses "an" where the answer needs it', () => {
    expect(buddyTrouble(new ApiError(503, 'buddyOff'), 'explain').text).toMatch(/^Your buddy can't write an explanation /)
    expect(buddyTrouble(new ApiError(503, 'buddyOff'), 'chat').text).toMatch(/^Your buddy can't write an answer /)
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

describe('chat words', () => {
  it('names the pages read', () => {
    expect(chatAbout([3])).toBe('About page 3')
    expect(chatAbout([3, 4])).toBe('About pages 3–4')
    expect(chatAbout([3, 4, 5])).toBe('About pages 3–5')
    expect(chatAbout([2, 5])).toBe('About pages 2 and 5')
    expect(chatAbout([1, 2, 5])).toBe('About pages 1, 2 and 5')
  })

  it('names the pages with no text, with nothing to retry', () => {
    expect(chatNoText([3])).toEqual({ text: "There's no text on page 3 for your buddy to read. Go to a page with text and ask again.", canRetry: false })
    expect(chatNoText([])).toMatchObject({ text: expect.stringMatching(/^There's no text where you are /) })
  })
})

describe('quiz words', () => {
  const question = { question: 'What do leaves use?', options: ['Sound', 'Light', 'Wind'], answer: 1 }

  it('names options A, B and C', () => {
    expect([0, 1, 2].map(optionLetter)).toEqual(['A', 'B', 'C'])
  })

  it('says right, or which option was right', () => {
    expect(quizFeedback(question, 1)).toBe('Right!')
    expect(quizFeedback(question, 2)).toBe('Not quite. The answer is B: Light')
  })

  it('gives the score kindly', () => {
    expect(quizScoreText(1, 1)).toBe('You got it right. Nice work!')
    expect(quizScoreText(2, 2)).toBe('You got both right. Nice work!')
    expect(quizScoreText(1, 2)).toBe('You got 1 of 2 right. Good effort!')
    expect(quizScoreText(0, 2)).toBe('You got 0 of 2 right. It might help to look over this section again.')
  })
})
