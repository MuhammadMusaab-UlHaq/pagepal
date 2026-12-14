import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { MAX_CHAT_QUESTION_CHARS } from '../limits.ts'
import { CHAT_HINT, chatAbout, writingText, type BuddyAnswer } from './offerText.ts'
import { ReadAloudButton } from './ReadAloudButton.tsx'

/** The one question asked, and the buddy's answer to it. One at a time: a new question replaces it. */
export interface ChatTurn {
  question: string
  pages: number[] // the pages the buddy read, in order; empty when there were none
  answer: Exclude<BuddyAnswer, { status: 'quiz' }>
}

interface ChatBoxProps {
  turn: ChatTurn | null
  onAsk: (question: string) => void
  onRetry: () => void
  onClear: () => void
}

/** Below Messages: a question about what's on screen, and the buddy's answer. Nothing is sent until Ask. */
export function ChatBox({ turn, onAsk, onRetry, onClear }: ChatBoxProps) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)

  function ask(event?: FormEvent) {
    event?.preventDefault()
    const question = draft.trim()
    if (!question) {
      inputRef.current?.focus()
      return
    }
    onAsk(question)
    setDraft('')
  }

  // Enter asks, as in most chat boxes; Shift+Enter is a new line. Not while an IME is still composing a word.
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      ask()
    }
  }

  function clear() {
    onClear()
    inputRef.current?.focus()
  }

  const answer = turn?.answer
  return (
    <section className="chat" aria-labelledby="chat-heading">
      <h2 id="chat-heading">Ask your buddy</h2>
      {turn && (
        <div className="chat-turn">
          <p className="chat-label">You asked</p>
          <p className="chat-question">{turn.question}</p>
          {turn.pages.length > 0 && <p className="chat-label">{chatAbout(turn.pages)}</p>}
        </div>
      )}
      {/* Always there, so a screen reader has seen it empty and reads the answer out when it arrives */}
      <div aria-live="polite" aria-busy={answer?.status === 'writing'}>
        {answer?.status === 'writing' && <p className="buddy-writing">{writingText('chat')}</p>}
        {answer?.status === 'done' && <p className="buddy-answer chat-answer">{answer.text}</p>}
        {answer?.status === 'failed' && <p className="notice">{answer.trouble.text}</p>}
      </div>
      {turn && (
        <div className="offer-actions">
          {answer?.status === 'done' && <ReadAloudButton speechKey="chat" text={answer.text} />}
          {answer?.status === 'failed' && answer.trouble.canRetry && (
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          )}
          <button type="button" onClick={clear}>
            Clear
          </button>
        </div>
      )}
      <form className="chat-form" onSubmit={ask}>
        <label htmlFor="chat-input">Your question</label>
        <textarea
          ref={inputRef}
          id="chat-input"
          rows={2}
          maxLength={MAX_CHAT_QUESTION_CHARS}
          value={draft}
          aria-describedby="chat-hint"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <p id="chat-hint" className="field-hint">
          {CHAT_HINT}
        </p>
        <button type="submit">Ask</button>
      </form>
    </section>
  )
}
