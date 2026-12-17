import { describe, expect, it } from 'vitest'
import { MAX_CHAT_QUESTION_CHARS } from '../limits.ts'
import { selectionQuestionPrefix } from './selectionQuestion.ts'

describe('selectionQuestionPrefix', () => {
  it('quotes a selected passage without sending it', () => {
    expect(selectionQuestionPrefix('  selected words  ')).toBe('About “selected words”: ')
  })

  it('keeps the complete prompt within the chat character limit', () => {
    const result = selectionQuestionPrefix('word '.repeat(MAX_CHAT_QUESTION_CHARS))
    expect(result.length).toBeLessThanOrEqual(MAX_CHAT_QUESTION_CHARS)
    expect(result.startsWith('About “')).toBe(true)
    expect(result.endsWith('”: ')).toBe(true)
  })
})
