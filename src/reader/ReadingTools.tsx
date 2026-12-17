import { useEffect, useMemo, useRef, useState } from 'react'
import { saveMark } from '../api.ts'
import type { ReadingMark, StudyDoc } from '../types.ts'
import { speak, stopSpeaking, useSpeech } from '../voice/speech.ts'

interface Props {
  doc: StudyDoc
  current: string | null
  selection: string | null
  marks: ReadingMark[]
  onMarks: (marks: ReadingMark[]) => void
  jump: (id: string) => void
  follow: (id: string) => void
  onMatch: (id: string | null) => void
}

type Panel = 'Contents' | 'Search' | 'Notebook'
const narration = 'reader-narration'

export function ReadingTools({ doc, current, selection, marks, onMarks, jump, follow, onMatch }: Props) {
  const paragraphs = useMemo(() => doc.sections.flatMap((section) => section.paragraphs), [doc.sections])
  const [active, setActive] = useState<Panel | null>(null)
  const [open, setOpen] = useState(false)
  const panel = open ? active : null
  function setPanel(next: Panel | null) {
    // Keep the last panel populated while its exit transition runs.
    if (next) setActive(next)
    setOpen(next !== null)
  }
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState('')
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const region = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const speech = useSpeech()
  const playing = speech.speakingKey === narration
  const here = selection ?? current ?? paragraphs[0]?.id
  const selected = paragraphs.find((p) => p.id === editing)
  const mark = marks.find((item) => item.paragraphId === editing) ?? {
    paragraphId: editing,
    bookmark: false,
    highlight: false,
    note: '',
  }
  const needle = query.trim().toLowerCase()
  const matches = useMemo(
    () => (needle ? paragraphs.filter((p) => p.text.toLowerCase().includes(needle)) : []),
    [paragraphs, needle],
  )
  const [limit, setLimit] = useState(40)

  useEffect(() => () => stopSpeaking(narration), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        trigger.current = region.current?.querySelector('button[data-panel="Search"]') ?? null
        setPanel('Search')
        region.current?.querySelector('input')?.select()
      } else if (panel && e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setPanel(null)
        trigger.current?.focus()
      }
    }
    const outside = (e: MouseEvent) => {
      if (e.target instanceof Node && !region.current?.contains(e.target)) setPanel(null)
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', outside)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', outside)
    }
  }, [panel])

  useEffect(() => {
    if (!panel) return
    const body = region.current?.querySelector<HTMLElement>('.reading-panel')
    if (body) {
      body.scrollTop = 0
      const first = body.querySelector<HTMLElement>('input,textarea') ?? body
      first.focus()
    }
  }, [panel])

  function edit(id: string) {
    setEditing(id)
    setDraft(marks.find((item) => item.paragraphId === id)?.note ?? '')
    setMessage('')
  }

  async function store(next: ReadingMark) {
    if (saving) return
    setSaving(true)
    try {
      await saveMark(doc.id, next)
      const rest = marks.filter((item) => item.paragraphId !== next.paragraphId)
      onMarks(next.bookmark || next.highlight || next.note ? [next, ...rest] : rest)
      setMessage('Saved')
    } catch {
      setMessage('Could not save. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  function go(id: string) {
    onMatch(panel === 'Search' ? id : null)
    jump(id)
    setPanel(null)
    trigger.current?.focus()
  }

  function play(index: number) {
    const p = paragraphs[index]
    if (!p) return
    follow(p.id)
    speak(narration, p.text, () => play(index + 1))
  }

  return (
    <div className="reading-tools" ref={region}>
      {(['Contents', 'Search', 'Notebook'] as const).map((name) => (
        <button
          key={name}
          data-panel={name}
          aria-expanded={panel === name}
          onClick={(event) => {
            trigger.current = event.currentTarget
            if (name === 'Notebook' && panel !== name && editing !== here && draft === mark.note) edit(here)
            setPanel(panel === name ? null : name)
          }}
        >
          {name}
        </button>
      ))}
      <button
        aria-pressed={playing}
        onClick={() => {
          if (playing) stopSpeaking(narration)
          else if (speech.canSpeak)
            play(
              Math.max(
                0,
                paragraphs.findIndex((p) => p.id === here),
              ),
            )
          else {
            setPanel(null)
            setMessage('Install a local English voice to read aloud.')
          }
        }}
      >
        {playing ? 'Stop' : 'Listen'}
      </button>
      {!panel && !speech.canSpeak && message.startsWith('Install') && <span role="status">{message}</span>}
      <div
        className="reading-panel"
        role="dialog"
        aria-label={panel ?? undefined}
        tabIndex={-1}
        hidden={!panel}
        inert={!panel}
      >
        <header>
          <strong>{active}</strong>
          <button
            onClick={() => {
              setPanel(null)
              trigger.current?.focus()
            }}
          >
            Close
          </button>
        </header>
        {active === 'Contents' &&
          doc.sections.map(
            (section, i) =>
              section.paragraphs.length > 0 && (
                <button key={section.id} className="passage" onClick={() => go(section.paragraphs[0].id)}>
                  {section.title || 'Section ' + (i + 1)}
                </button>
              ),
          )}
        {active === 'Search' && (
          <>
            <input
              type="search"
              aria-label="Search this book"
              value={query}
              placeholder="Search this book"
              onChange={(event) => {
                setQuery(event.target.value)
                setLimit(40)
                onMatch(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && matches[0]) go(matches[0].id)
              }}
            />
            <p role="status">
              {needle && (matches.length ? matches.length + ' matching paragraphs' : 'No matches')}
            </p>
            {matches.slice(0, limit).map((p) => {
              const at = p.text.toLowerCase().indexOf(needle)
              return (
                <button key={p.id} className="passage" onClick={() => go(p.id)}>
                  {at > 45 && '…'}
                  {p.text.slice(Math.max(0, at - 45), at)}
                  <mark>{p.text.slice(at, at + needle.length)}</mark>
                  {p.text.slice(at + needle.length, at + needle.length + 80)}
                </button>
              )
            })}
            {matches.length > limit && <button onClick={() => setLimit(limit + 40)}>More matches</button>}
          </>
        )}
        {active === 'Notebook' && (
          <>
            <p>Click a paragraph to choose it before opening your notebook.</p>
            {editing !== here && <button onClick={() => edit(here)}>Use current paragraph</button>}
            <blockquote>{selected?.text.slice(0, 160)}</blockquote>
            <button
              disabled={saving}
              aria-pressed={mark.bookmark}
              onClick={() => void store({ ...mark, bookmark: !mark.bookmark })}
            >
              {mark.bookmark ? 'Bookmarked' : 'Bookmark'}
            </button>
            <button
              disabled={saving}
              aria-pressed={mark.highlight}
              onClick={() => void store({ ...mark, highlight: !mark.highlight })}
            >
              {mark.highlight ? 'Highlighted' : 'Highlight'}
            </button>
            <textarea
              aria-label="Paragraph note"
              placeholder="Write a note…"
              rows={3}
              maxLength={2000}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value)
                setMessage('')
              }}
            />
            <button
              className="primary"
              disabled={saving || draft === mark.note}
              onClick={() => void store({ ...mark, note: draft })}
            >
              {mark.note && !draft ? 'Remove note' : 'Save note'}
            </button>
            <span role="status">{message}</span>
            <h3>Saved passages</h3>
            {!marks.length && <p>No saved passages yet.</p>}
            {marks.map((item) => (
              <div className="saved-passage" key={item.paragraphId}>
                <button className="passage" onClick={() => go(item.paragraphId)}>
                  <strong>
                    {[item.bookmark && 'Bookmark', item.highlight && 'Highlight', item.note && 'Note']
                      .filter(Boolean)
                      .join(' · ')}
                  </strong>
                  {item.note || paragraphs.find((p) => p.id === item.paragraphId)?.text.slice(0, 110)}
                </button>
                <button
                  onClick={() => {
                    edit(item.paragraphId)
                    region.current?.querySelector('textarea')?.focus()
                  }}
                >
                  Edit
                </button>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
