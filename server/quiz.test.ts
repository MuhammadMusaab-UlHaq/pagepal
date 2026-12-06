import { describe, expect, it } from 'vitest'
import { QUIZ_SCHEMA, readQuiz } from './quiz.ts'

const GOOD = {
  question: 'What do leaves use to make sugar?',
  options: ['Light', 'Sound', 'Wind'],
  answer: 0,
}

// Always picks the first remaining position, so Fisher–Yates rotates the options in a known way.
const PICK_FIRST = () => 0

describe('readQuiz', () => {
  it('keeps a good question and tracks the right option through the shuffle', () => {
    const [question] = readQuiz({ questions: [GOOD] }, PICK_FIRST)
    expect(question.question).toBe(GOOD.question)
    expect([...question.options].sort()).toEqual([...GOOD.options].sort())
    expect(question.options[question.answer]).toBe('Light')
    expect(question.answer).not.toBe(0) // moved away from first place
  })

  it('keeps the right option right whatever the shuffle does', () => {
    for (let run = 0; run < 50; run++) {
      const [question] = readQuiz({ questions: [{ ...GOOD, answer: 2 }] })
      expect(question.options[question.answer]).toBe('Wind')
    }
  })

  it('trims text and keeps at most 2 questions', () => {
    const padded = { question: '  Why?  ', options: [' A ', 'B', 'C '], answer: 1 }
    const questions = readQuiz({ questions: [padded, GOOD, GOOD] }, PICK_FIRST)
    expect(questions).toHaveLength(2)
    expect(questions[0].question).toBe('Why?')
    expect(questions[0].options[questions[0].answer]).toBe('B')
    expect(questions[0].options).not.toContain(' A ')
  })

  it('fails on anything the student could not answer', () => {
    const bad: [string, unknown][] = [
      ['nothing', null],
      ['no questions field', {}],
      ['no questions', { questions: [] }],
      ['questions not a list', { questions: GOOD }],
      ['blank question', { questions: [{ ...GOOD, question: '  ' }] }],
      ['2 options', { questions: [{ ...GOOD, options: ['Light', 'Sound'] }] }],
      ['4 options', { questions: [{ ...GOOD, options: ['Light', 'Sound', 'Wind', 'Rain'] }] }],
      ['blank option', { questions: [{ ...GOOD, options: ['Light', '', 'Wind'] }] }],
      ['same option twice', { questions: [{ ...GOOD, options: ['Light', 'light ', 'Wind'] }] }],
      ['answer out of range', { questions: [{ ...GOOD, answer: 3 }] }],
      ['answer negative', { questions: [{ ...GOOD, answer: -1 }] }],
      ['answer not a whole number', { questions: [{ ...GOOD, answer: 0.5 }] }],
      ['answer as text', { questions: [{ ...GOOD, answer: '0' }] }],
      ['question too long', { questions: [{ ...GOOD, question: 'x'.repeat(301) }] }],
      ['one good, one bad', { questions: [GOOD, { ...GOOD, options: [] }] }],
    ]
    for (const [label, value] of bad) {
      expect(() => readQuiz(value), label).toThrow(expect.objectContaining({ failure: 'failed' }))
    }
  })
})

describe('QUIZ_SCHEMA', () => {
  // Groq's strict mode refuses a schema with optional fields or room for extra ones.
  it('meets the rules of strict mode', () => {
    const item = QUIZ_SCHEMA.properties.questions.items
    for (const object of [QUIZ_SCHEMA, item]) {
      expect(object.additionalProperties).toBe(false)
      expect([...object.required].sort()).toEqual(Object.keys(object.properties).sort())
    }
  })
})
