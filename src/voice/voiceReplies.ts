// Short spoken replies, from what Whisper wrote down: "yes" / "not now" to an offer, and A, B or C in a quiz.
// Pure, so it can be tested without a microphone. When a reply is unclear, or says two things, the answer is
// null and the student is asked again: a wrong guess would act on something they never chose.

export type OfferReply = 'yes' | 'notNow'

const NOT_NOW = /\b(not now|not right now|not yet|no|nope|nah|later|skip|no thanks|no thank you|dismiss|close)\b/
const YES = /\b(yes|yeah|yep|yup|sure|ok|okay|please|go ahead|do it|sounds good|alright|all right)\b/

/** "Yes" or "Not now"; null when it's neither, or both ("no, yes"). */
export function matchOfferReply(heard: string): OfferReply | null {
  const text = normalize(heard)
  const no = NOT_NOW.test(text)
  const yes = YES.test(text)
  if (no === yes) return null
  return yes ? 'yes' : 'notNow'
}

// How Whisper tends to write a letter said on its own.
const LETTER_WORDS: Record<string, number> = {
  a: 0, ay: 0, eh: 0,
  b: 1, be: 1, bee: 1,
  c: 2, see: 2, sea: 2, cee: 2, si: 2,
}
const ORDINAL_WORDS: Record<string, number> = {
  first: 0, one: 0, '1': 0,
  second: 1, two: 1, '2': 1,
  third: 2, three: 2, '3': 2,
}
// Words that say nothing about which option: they never count toward matching an option's own words.
const FILLER = new Set(['the', 'a', 'an', 'is', 'it', 'its', 'answer', 'option', 'letter', 'i', 'think', 'of', 'to', 'and', 'or', 'in', 'on'])

/**
 * The index of the option the student said: by letter ("B", "option b", "bee"), by place ("the second one"), or
 * by its own words ("light"). Null when nothing fits, or when two different options do.
 */
export function matchQuizOption(heard: string, options: readonly string[]): number | null {
  const words = normalize(heard).split(' ').filter(Boolean)
  // "the second one": that "one" is not the number.
  const hasPlace = words.some((word) => word === 'first' || word === 'second' || word === 'third')
  const said = new Set<number>()
  for (const word of words) {
    // "a" is far more often the article than the letter, except when said on its own.
    if (word === 'a' && words.length > 2) continue
    if (word === 'one' && hasPlace) continue
    const index = LETTER_WORDS[word] ?? ORDINAL_WORDS[word]
    if (index !== undefined && index < options.length) said.add(index)
  }
  const byWords = optionByWords(words, options)
  if (byWords !== null) said.add(byWords)
  return said.size === 1 ? [...said][0] : null
}

/** The one option whose own words were mostly said; null when none or several were. */
function optionByWords(words: string[], options: readonly string[]): number | null {
  const heard = new Set(words.filter((word) => !FILLER.has(word)))
  if (heard.size === 0) return null
  const matches: number[] = []
  options.forEach((option, index) => {
    const own = normalize(option).split(' ').filter((word) => word && !FILLER.has(word))
    if (own.length === 0) return
    const found = own.filter((word) => heard.has(word)).length
    if (found / own.length >= 0.6) matches.push(index)
  })
  return matches.length === 1 ? matches[0] : null
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}
