import { useEffect, useRef, useState } from 'react'
import type { QuizQuestion } from '../types.ts'
import { optionLetter, quizFeedback, quizScoreText } from './offerText.ts'

interface QuizProps {
  questions: QuizQuestion[] // 1 or 2, checked by the server
  onFinished: (correct: number, total: number) => void // once, after the last answer
}

/**
 * The buddy's quiz, one question at a time. Picking an option says straight away whether it was right, and
 * which one was; then Next question, and after the last one the score.
 */
export function QuizCard({ questions, onFinished }: QuizProps) {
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
    setPicked(option)
    if (option === question.answer) setCorrect((count) => count + 1)
  }

  function goOn() {
    if (last) {
      setFinished(true)
      onFinished(correct, questions.length)
    } else {
      setIndex(index + 1)
      setPicked(null)
    }
  }

  const questionId = `quiz-question-${index}`
  return (
    <div className="quiz">
      {questions.length > 1 && (
        <p className="quiz-progress">
          Question {index + 1} of {questions.length}
        </p>
      )}
      <p id={questionId} className="quiz-question">
        {question.question}
      </p>
      {picked === null ? (
        <div className="quiz-options" role="group" aria-labelledby={questionId}>
          {question.options.map((option, i) => (
            <button key={i} type="button" onClick={() => pick(i)}>
              <span className="quiz-letter">{optionLetter(i)}</span> {option}
            </button>
          ))}
        </div>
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
            {quizFeedback(question, picked)}
          </p>
          <div className="offer-actions">
            <button ref={nextRef} type="button" onClick={goOn}>
              {last ? 'See your score' : 'Next question'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
