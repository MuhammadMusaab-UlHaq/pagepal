import { useEffect, useState, type RefObject } from 'react'
import { CloseIcon, DownIcon, UpIcon } from '../components/icons.tsx'
import type { FindResult } from '../pdf/pdfViewer.ts'

interface FindBarProps {
  result: FindResult | null
  inputRef: RefObject<HTMLInputElement | null>
  onFind: (query: string, options: { again: boolean; previous: boolean }) => void
  onClose: () => void
}

/** Search in the PDF view, with every match highlighted on the pages. It starts empty each time it opens. */
export function FindBar({ result, inputRef, onFind, onClose }: FindBarProps) {
  const [query, setQuery] = useState('')

  useEffect(() => {
    inputRef.current?.focus()
  }, [inputRef])

  function status(): string {
    if (query === '' || result === null) return ''
    if (result.state === 'pending') return 'Searching…'
    if (result.state === 'notFound') return 'No matches'
    return result.total > 0 ? `${result.current} of ${result.total}` : ''
  }

  return (
    <div className="find-bar" role="search">
      <label htmlFor="find-input">Search</label>
      {/* type="text", not "search": Chrome clears a search field on Escape, and Escape closes this bar */}
      <input
        ref={inputRef}
        id="find-input"
        className="find-input"
        type="text"
        autoComplete="off"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          onFind(event.target.value, { again: false, previous: false })
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onFind(query, { again: true, previous: event.shiftKey })
        }}
      />
      <button
        type="button"
        className="icon-button"
        aria-label="Previous match"
        title="Previous match"
        onClick={() => onFind(query, { again: true, previous: true })}
      >
        <UpIcon />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label="Next match"
        title="Next match"
        onClick={() => onFind(query, { again: true, previous: false })}
      >
        <DownIcon />
      </button>
      <p className="find-status" role="status">
        {status()}
      </p>
      <button type="button" className="icon-button find-close" aria-label="Close search" title="Close search" onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  )
}
