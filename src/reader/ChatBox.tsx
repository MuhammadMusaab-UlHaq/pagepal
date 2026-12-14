import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { MAX_CHAT_QUESTION_CHARS } from '../limits.ts'
import { useVoiceInput } from '../voice/useVoiceInput.ts'
import {
  CHAT_HINT,
  CHAT_SPEAK_HINT,
  chatAbout,
  VOICE_HEARD,
  voiceStatusText,
  voiceTroubleText,
  writingText,
  type BuddyAnswer,
} from './offerText.ts'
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

/**
 * Below Messages: a question about what's on screen, and the buddy's answer. Nothing is sent until Ask. Folded
 * away until opened, so Messages keeps the room for the buddy's offers and answers; folding keeps what's typed
 * and the last answer, and stops listening.
 */
export function ChatBox({ turn, onAsk, onRetry, onClear }: ChatBoxProps) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [heard, setHeard] = useState(false) // the box holds what Speak heard, not yet asked
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // What was heard goes into the box, never straight to Groq: the student checks it and presses Ask, so a
  // mishearing costs nothing.
  const voice = useVoiceInput((text) => {
    setDraft((before) => (before.trim() ? `${before.trimEnd()} ${text}` : text).slice(0, MAX_CHAT_QUESTION_CHARS))
    setHeard(true)
    inputRef.current?.focus()
  })

  function ask(event?: FormEvent) {
    event?.preventDefault()
    const question = draft.trim()
    if (!question) {
      inputRef.current?.focus()
      return
    }
    voice.cancel()
    onAsk(question)
    setDraft('')
    setHeard(false)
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

  function toggle() {
    if (open) {
      voice.cancel()
      setOpen(false)
      return
    }
    // Shown first, then focused: a hidden field can't take focus.
    flushSync(() => setOpen(true))
    inputRef.current?.focus()
  }

  const answer = turn?.answer
  return (
    <section className={open ? 'chat open' : 'chat'} aria-labelledby="chat-heading">
      <h2 id="chat-heading">
        <button type="button" className="chat-toggle quiet" aria-expanded={open} aria-controls="chat-body" onClick={toggle}>
          Ask your buddy
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        </button>
      </h2>
      {/* hidden, not removed: what's typed, the answer and its request all stay while folded */}
      <div id="chat-body" hidden={!open}>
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
            onChange={(event) => {
              setDraft(event.target.value)
              setHeard(false)
            }}
            onKeyDown={onKeyDown}
          />
          <p id="chat-hint" className="field-hint">
            {voice.available ? `${CHAT_HINT} ${CHAT_SPEAK_HINT}` : CHAT_HINT}
          </p>
          <div className="offer-actions">
            <button type="submit">Ask</button>
            {voice.available && voice.status === 'idle' && (
              <button type="button" onClick={voice.start}>
                Speak
              </button>
            )}
            {voice.status === 'listening' && (
              <button type="button" onClick={voice.stop}>
                Done speaking
              </button>
            )}
          </div>
          <div role="status" className="voice-status">
            {voice.status !== 'idle' && <p className="buddy-writing">{voiceStatusText(voice.status)}</p>}
            {voice.status === 'idle' && voice.trouble && <p className="notice">{voiceTroubleText(voice.trouble)}</p>}
            {voice.status === 'idle' && !voice.trouble && heard && <p>{VOICE_HEARD}</p>}
          </div>
        </form>
      </div>
    </section>
  )
}
