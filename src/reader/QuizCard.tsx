import { BuddyReactions } from './buddy/reactions.ts'
import { useContext, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { QuizQuestion } from '../types.ts'
import { isReaderShortcutAllowed } from './readerShortcuts.ts'
import { matchQuizOption } from '../voice/voiceReplies.ts'
import { optionLetter, QUIZ_VOICE_PROMPT, quizFeedback, quizScoreText } from './offerText.ts'
import { ReadAloudButton } from './ReadAloudButton.tsx'
import { VoiceReply } from './VoiceReply.tsx'

interface QuizProps {
  questions: QuizQuestion[] // 1 or 2, checked by the server
  paragraphIds: string[]
  collapsed: boolean
  onReviewSection: () => void
  onFinished: (correct: number, total: number) => void // once, after the last answer
}

/**
 * The buddy's quiz, one question at a time. Picking an option (by button or by voice) says straight away whether it was right, and
 * which one was; then Next question, and after the last one the score.
 */
/** The question and its options as Read aloud says them: "… A: Sound. B: Light. C: Wind." */
function spokenQuestion(question: QuizQuestion): string {
  return [question.question, ...question.options.map((option, i) => `${optionLetter(i)}: ${option}.`)].join(' ')
}

export function QuizCard({ questions, paragraphIds, collapsed, onReviewSection, onFinished }: QuizProps) {
  const reactions = useContext(BuddyReactions)
  useEffect(() => () => reactions?.answer(null), [reactions])
  const [index, setIndex] = useState(0)
  const [picked, setPicked] = useState<number | null>(null) // for the question on screen
  const [correct, setCorrect] = useState(0)
  const [finished, setFinished] = useState(false)
  const nextRef = useRef<HTMLButtonElement>(null)
  const scoreRef = useRef<HTMLParagraphElement>(null)

  // The option buttons go away once one is picked, so focus moves to the button that goes on.
  useEffect(() => {
    if (picked !== null) nextRef.current?.focus()
  }, [picked])
  useEffect(() => {
    if (finished) scoreRef.current?.focus()
  }, [finished])

  if (finished) {
    return (
      <p ref={scoreRef} className="quiz-score" tabIndex={-1}>
        {quizScoreText(correct, questions.length)}
      </p>
    )
  }

  const question = questions[index]
  const last = index === questions.length - 1

  function pick(option: number) {
    reactions?.answer(option === question.answer)
    setPicked(option)
    if (option === question.answer) setCorrect((count) => count + 1)
  }

  function goOn() {
    reactions?.answer(null)
    if (last) {
      setFinished(true)
      onFinished(correct, questions.length)
    } else {
      setIndex(index + 1)
      setPicked(null)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (picked !== null) return
    const target = event.nativeEvent.target
    if (
      !isReaderShortcutAllowed({
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        repeat: event.repeat,
        target: target instanceof HTMLElement ? target : null,
      })
    ) {
      return
    }
    const option = ['a', 'b', 'c'].indexOf(event.key.toLowerCase())
    if (option < 0 || option >= question.options.length) return
    event.preventDefault()
    pick(option)
  }

  const questionId = `quiz-question-${index}`
  return (
    <div className="quiz" onKeyDown={onKeyDown}>
      <div className="quiz-progress">
        <span>Question {index + 1} of {questions.length}</span>
        <div className="quiz-progress-dots" aria-hidden="true">
          {questions.map((_, dotIndex) => (
            <span key={dotIndex} className={dotIndex === index ? 'quiz-progress-dot current' : 'quiz-progress-dot'} />
          ))}
        </div>
      </div>
      <p id={questionId} className="quiz-question">
        {question.question}
      </p>
      {picked === null ? (
        <>
          <div className="quiz-options" role="group" aria-labelledby={questionId}>
            {question.options.map((option, i) => (
              <button
                key={i}
                type="button"
                aria-keyshortcuts={optionLetter(i)}
                title={`${optionLetter(i)} key`}
                onClick={() => pick(i)}
              >
                <kbd className="quiz-key-hint">{optionLetter(i)}</kbd> {option}
              </button>
            ))}
          </div>
          <div className="offer-actions">
            <ReadAloudButton speechKey={`quiz-${index}`} text={spokenQuestion(question)} />
          </div>
          {/* key: each question starts with nothing heard */}
          <VoiceReply
            key={index}
            kind="quiz"
            prompt={QUIZ_VOICE_PROMPT}
            collapsed={collapsed}
            onHeard={(text) => {
              const option = matchQuizOption(text, question.options)
              if (option !== null) pick(option)
              return option !== null
            }}
          />
        </>
      ) : (
        <>
          {/* Words, not only colour: which was right, and which was picked */}
          <ul className="quiz-results" aria-label="Options">
            {question.options.map((option, i) => (
              <li key={i} className={i === question.answer ? 'quiz-right' : i === picked ? 'quiz-wrong' : undefined}>
                <span className="quiz-letter">{optionLetter(i)}</span> {option}
                {i === question.answer && <span className="quiz-mark"> · right answer</span>}
                {i === picked && i !== question.answer && <span className="quiz-mark"> · your answer</span>}
              </li>
            ))}
          </ul>
          <p className="quiz-feedback" role="status">
            <span aria-hidden="true" className="quiz-feedback-icon">{picked === question.answer ? '✓' : '–'}</span>{' '}
            {quizFeedback(question, picked)}
          </p>
          <div className="offer-actions">
            {picked !== question.answer && paragraphIds.length > 0 && (
              <button type="button" onClick={onReviewSection}>
                Review this section
              </button>
            )}
            <button ref={nextRef} type="button" onClick={goOn}>
              {last ? 'See your score' : 'Next question'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
