import { describe, expect, it } from 'vitest'
import { matchOfferReply, matchQuizOption } from './voiceReplies.ts'

describe('matchOfferReply', () => {
  it('hears yes, however Whisper writes it', () => {
    for (const heard of ['Yes.', ' Yeah!', 'Okay.', 'Yes, please.', 'Sure, go ahead.']) {
      expect(matchOfferReply(heard), heard).toBe('yes')
    }
  })

  it('hears not now', () => {
    for (const heard of ['Not now.', 'No.', 'No thanks.', 'Later.', 'Not right now.']) {
      expect(matchOfferReply(heard), heard).toBe('notNow')
    }
  })

  it("doesn't guess when it's neither or both", () => {
    for (const heard of ['', 'What was that?', 'Thank you.', 'No, yes.', 'Okay, not now.']) {
      expect(matchOfferReply(heard), heard).toBeNull()
    }
  })
})

describe('matchQuizOption', () => {
  const options = ['Sound', 'Light', 'Wind']

  it('hears a letter, as Whisper writes it', () => {
    expect(matchQuizOption('A.', options)).toBe(0)
    expect(matchQuizOption(' Bee.', options)).toBe(1)
    expect(matchQuizOption('See.', options)).toBe(2)
    expect(matchQuizOption('Option B.', options)).toBe(1)
    expect(matchQuizOption("I think it's C.", options)).toBe(2)
  })

  it('hears a place in the list', () => {
    expect(matchQuizOption('The second one.', options)).toBe(1)
    expect(matchQuizOption('Third.', options)).toBe(2)
  })

  it("hears the option's own words, and not the article a as the letter", () => {
    expect(matchQuizOption('Light.', options)).toBe(1)
    expect(matchQuizOption("It's a light.", options)).toBe(1)
    expect(matchQuizOption('B, light.', options)).toBe(1)
  })

  it('matches longer options by most of their words', () => {
    const long = ['Leaves take in sunlight', 'Roots soak up water', 'Stems carry sugar']
    expect(matchQuizOption('Roots soak water', long)).toBe(1)
  })

  it("doesn't guess when nothing fits or two options do", () => {
    expect(matchQuizOption('I am not sure.', options)).toBeNull()
    expect(matchQuizOption('B or C.', options)).toBeNull()
    expect(matchQuizOption('A, wind.', options)).toBeNull() // letter and words disagree
    expect(matchQuizOption('D.', options)).toBeNull()
  })
})
