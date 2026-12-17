import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent } from 'react'
import { accountSignal, addDoc, ApiError, getMe, thumbnailUrl, listDocs, removeDoc, UNREACHABLE_MESSAGE } from '../api.ts'
import { MAX_PDF_MB } from '../limits.ts'
import { PagePalWelcome, ZoomInIcon } from '../components/icons.tsx'
import { computeReadingProgress, filterAndSortDocs, formatRelativeTime } from '../library/libraryHelpers.ts'
import { PdfReadError, readPdf, type ReadFailure } from '../pdf/readPdf.ts'
import { navigate, readerPath } from '../router.ts'
import { PastSessions } from '../summary/PastSessions.tsx'
import type { DocSummary, NewDoc } from '../types.ts'

type AddFailure = ReadFailure | 'unreachable' | 'notSaved'
const ADD_FAILURES: Record<AddFailure, string> = {
  notPdf: "choose a PDF or EPUB file.",
  tooLarge: `it's larger than ${MAX_PDF_MB} MB. Choose a smaller file.`,
  password: "it's password-protected. Save a copy without a password and add that.",
  unreadable: 'choose a readable PDF or DRM-free EPUB with text.',
  unreachable: UNREACHABLE_MESSAGE,
  notSaved: "PagePal couldn't save it on this laptop. Check there's free space, then try again.",
}

interface AddResult {
  status: string
  doc: DocSummary | null
}

interface LibraryScreenProps {
  username: string
}

export function LibraryScreen({ username }: LibraryScreenProps) {
  const [docs, setDocs] = useState<DocSummary[] | null>(null)
  const [loadFailure, setLoadFailure] = useState<'unreachable' | 'other' | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [adding, setAdding] = useState(false)
  const [status, setStatus] = useState('')
  const [added, setAdded] = useState<DocSummary | null>(null)
  const [toRemove, setToRemove] = useState<DocSummary | null>(null)
  const [query, setQuery] = useState('')
  const [grid, setGrid] = useState(true)
  const [sortBy, setSortBy] = useState<'lastRead' | 'title' | 'addedAt'>('lastRead')
  const [listStatus, setListStatus] = useState('')
  const [dropping, setDropping] = useState(false)
  const [now] = useState(() => Date.now())
  const dragDepth = useRef(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    document.title = 'Your library – PagePal'
    window.scrollTo(0, 0)
    headingRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    let ignore = false
    listDocs().then(
      (found) => { if (!ignore) setDocs(found) },
      (error: unknown) => {
        if (!ignore) setLoadFailure(error instanceof ApiError && error.status === 0 ? 'unreachable' : 'other')
      },
    )
    return () => { ignore = true }
  }, [loadAttempt])

  useEffect(() => {
    if (toRemove) dialogRef.current?.showModal()
  }, [toRemove])

  function retryLoad() {
    setLoadFailure(null)
    setLoadAttempt((attempt) => attempt + 1)
    headingRef.current?.focus()
  }

  const chooseFile = () => {
    if (!adding) inputRef.current?.click()
  }

  async function addFile(file: File) {
    if (adding) {
      setStatus('A file is already being added. Wait until it finishes.')
      return
    }
    if (toRemove) {
      setStatus('Close the remove confirmation before adding a file.')
      return
    }
    setAdding(true)
    setAdded(null)
    setStatus(`Adding “${file.name}”…`)
    const result = await addToLibrary(file, accountSignal())
    setStatus(result?.status ?? '')
    setAdded(result?.doc ?? null)
    setAdding(false)
  }

  const dropAddFile = useEffectEvent((file: File) => { void addFile(file) })

  const removeDialogOpen = useEffectEvent(() => toRemove !== null)
  useEffect(() => {
    const isFileDrag = (event: DragEvent) => event.dataTransfer?.types.includes('Files') === true
    const dragEnter = (event: DragEvent) => {
      if (removeDialogOpen() || !isFileDrag(event)) return
      event.preventDefault()
      dragDepth.current += 1
      setDropping(true)
    }
    const dragOver = (event: DragEvent) => {
      if (removeDialogOpen() || !isFileDrag(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    }
    const dragLeave = (event: DragEvent) => {
      if (removeDialogOpen() || !isFileDrag(event)) return
      if (event.relatedTarget === null) dragDepth.current = 0
      else dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDropping(false)
    }
    const drop = (event: DragEvent) => {
      event.preventDefault()
      dragDepth.current = 0
      setDropping(false)
      if (removeDialogOpen() || !isFileDrag(event)) return
      const files = event.dataTransfer?.files
      if (!files || files.length === 0) return
      if (files.length > 1) setStatus('Only one file can be added at a time — adding the first file.')
      dropAddFile(files[0])
    }
    window.addEventListener('dragenter', dragEnter)
    window.addEventListener('dragover', dragOver)
    window.addEventListener('dragleave', dragLeave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', dragEnter)
      window.removeEventListener('dragover', dragOver)
      window.removeEventListener('dragleave', dragLeave)
      window.removeEventListener('drop', drop)
    }
  }, [])

  async function addToLibrary(file: File, signal: AbortSignal): Promise<AddResult | null> {
    let read: Omit<NewDoc, 'pdf'>
    try {
      read = /\.epub$/i.test(file.name) || file.type === 'application/epub+zip'
        ? await (await import('../reader/epub.ts')).readEpub(file)
        : await readPdf(file)
    } catch (error) {
      if (!(error instanceof PdfReadError)) console.error(error)
      let reason: AddFailure = error instanceof PdfReadError ? error.reason : 'unreadable'
      if (reason === 'unreadable' && (await serverUnreachable())) reason = 'unreachable'
      return signal.aborted ? null : { status: couldNotAdd(file.name, reason), doc: null }
    }
    if (signal.aborted) return null
    try {
      const doc = await addDoc(file, read, signal)
      setDocs((current) => current && [doc, ...current])
      if (doc.paragraphCount === 0) {
        return {
          status: `Added “${doc.name}”. PagePal found no readable text in it (it may be a scan), so Text view and your buddy won't work with it. You can still read it.`,
          doc,
        }
      }
      return { status: `Added “${doc.name}”.`, doc }
    } catch (error) {
      return signal.aborted ? null : { status: couldNotAdd(file.name, saveFailure(error)), doc: null }
    }
  }

  async function removeChosen() {
    if (!toRemove) return
    const doc = toRemove
    try {
      await removeDoc(doc.id)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) {
        dialogRef.current?.close()
        setAdded(null)
        setStatus(`Couldn't remove “${doc.name}”. Try again.`)
        return
      }
    }
    dialogRef.current?.close()
    headingRef.current?.focus()
    setDocs((current) => current && current.filter((kept) => kept.id !== doc.id))
    setAdded(null)
    setStatus(`Removed “${doc.name}”.`)
  }

  const fullDocs = docs ?? []
  const displayed = filterAndSortDocs(fullDocs, query, sortBy)
  const hero = filterAndSortDocs(fullDocs, '', 'lastRead').find((doc) => doc.lastReadAt !== null) ?? null

  function changeQuery(value: string) {
    setQuery(value)
    setListStatus(`Showing ${filterAndSortDocs(fullDocs, value, sortBy).length} of ${fullDocs.length} books`)
  }
  function changeSort(value: 'lastRead' | 'title' | 'addedAt') {
    setSortBy(value)
    setListStatus(`Showing ${filterAndSortDocs(fullDocs, query, value).length} of ${fullDocs.length} books`)
  }

  if (loadFailure) {
    return (
      <main className="library-screen">
        <h1 ref={headingRef} tabIndex={-1}>Your library</h1>
        <p>{loadFailure === 'unreachable' ? `Your library couldn't be loaded. ${UNREACHABLE_MESSAGE}` : "Your library couldn't be loaded."}</p>
        <button type="button" onClick={retryLoad}>Try again</button>
      </main>
    )
  }

  const empty = docs !== null && docs.length === 0
  return (
    <main className="library-screen">
      {dropping && <div className="drop-overlay" role="status">Drop a PDF or EPUB to add it to your shelf</div>}
      <header className="library-header">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>Your library</h1>
          <p className="account-line">Signed in as {username}</p>
        </div>
        {docs && !empty && (
          <label className="library-search">
            <span className="visually-hidden">Search by title</span>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <circle cx="10.5" cy="10.5" r="7" />
              <path d="m16 16 5 5" />
            </svg>
            <input type="search" value={query} onChange={(event) => changeQuery(event.target.value)} placeholder="Search by title" />
          </label>
        )}
        <button type="button" className="primary" aria-disabled={adding || undefined} onClick={chooseFile}>
          <ZoomInIcon /> Add book
        </button>
      </header>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.epub,application/pdf,application/epub+zip"
        hidden
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void addFile(file)
        }}
      />
      <div className="add-result">
        <p role="status" className="status">{status}</p>
        {added && <button type="button" onClick={() => navigate(readerPath(added.id))}>Open it</button>}
      </div>

      {docs === null ? (
        <p className="loading-status" role="status">Loading your library…</p>
      ) : empty ? (
        <section className="empty-shelf">
          <PagePalWelcome />
          <h2>Your shelf is empty</h2>
          <p>Drop a PDF or EPUB here or choose one from your laptop.</p>
          <button type="button" className="primary" aria-disabled={adding || undefined} onClick={chooseFile}>Choose a PDF or EPUB</button>
        </section>
      ) : (
        <>
          {hero && !query && <ContinueReading doc={hero} now={now} />}
          <div className="library-tools">
            <h2>{query.trim() ? 'Search results' : 'All books'} <span>{displayed.length}</span></h2>
            <label>
              <span className="visually-hidden">Sort books</span>
              <select value={sortBy} onChange={(event) => changeSort(event.target.value as 'lastRead' | 'title' | 'addedAt')}>
                <option value="lastRead">Last read</option>
                <option value="title">Title</option>
                <option value="addedAt">Recently added</option>
              </select>
            </label>
            <div className="library-view" role="group" aria-label="Library view">
              <button type="button" title="Grid" aria-label="Grid" aria-pressed={grid} onClick={() => setGrid(true)}>
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <rect x="3" y="3" width="7" height="7" rx="1" />
                  <rect x="14" y="3" width="7" height="7" rx="1" />
                  <rect x="3" y="14" width="7" height="7" rx="1" />
                  <rect x="14" y="14" width="7" height="7" rx="1" />
                </svg>
              </button>
              <button type="button" title="List" aria-label="List" aria-pressed={!grid} onClick={() => setGrid(false)}>
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path d="M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13" />
                </svg>
              </button>
            </div>
          </div>
          <p className="visually-hidden" role="status" aria-live="polite">{listStatus}</p>
          {displayed.length === 0 ? (
            <section className="empty-filter">
              <p>No books match</p>
              <button type="button" onClick={() => {
                setQuery('')
                setSortBy('lastRead')
                setListStatus(`Showing ${fullDocs.length} of ${fullDocs.length} books`)
              }}>Clear</button>
            </section>
          ) : (
            <ul className={grid ? 'doc-list shelf-grid' : 'doc-list'}>
              {displayed.map((doc) => (
                <li key={doc.id} className="doc-list-item">
                  <BookCover doc={doc} />
                  <div className="doc-copy">
                    <h3>
                      <button type="button" className="open-button" title={doc.name} onClick={() => navigate(readerPath(doc.id))}>
                        <span className="visually-hidden">{doc.lastReadAt === null ? 'Open' : 'Resume'} </span>
                        {doc.name}
                      </button>
                    </h3>
                    {grid && doc.currentPage !== null && doc.pageCount > 0 && (
                      <progress value={doc.currentPage} max={doc.pageCount} aria-label="Reading progress" />
                    )}
                    <p>
                      {doc.format === 'epub' ? 'EPUB · ' : 'PDF · '}
                      {doc.lastReadAt === null
                        ? 'Not started'
                        : formatRelativeTime(doc.lastReadAt, now, navigator.language)}
                      {doc.currentPage !== null && doc.pageCount > 0 && ` · ${positionLabel(doc)}`}
                    </p>
                    {doc.paragraphCount === 0 && <span className="no-text-badge">no readable text</span>}
                  </div>
                  <button type="button" className="remove-button" title="Remove" aria-label={`Remove ${doc.name}`} onClick={() => setToRemove(doc)}>
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                    </svg>
                  </button>
                </li>
              ))}
              {grid && !query && (
                <li>
                  <button type="button" className="add-cover" aria-disabled={adding || undefined} onClick={chooseFile}>
                    <ZoomInIcon />Add book
                  </button>
                </li>
              )}
            </ul>
          )}
        </>
      )}
      <PastSessions docs={docs} />
      <dialog
        ref={dialogRef}
        aria-labelledby="remove-dialog-title"
        aria-describedby="remove-dialog-description"
        onClose={() => setToRemove(null)}
      >
        <h2 id="remove-dialog-title">Remove “{toRemove?.name}”?</h2>
        <p id="remove-dialog-description">
          PagePal's copy and your place in it will be deleted from this laptop. Your own file stays where it is, so
          you can add it again any time. Your past session summaries stay.
        </p>
        <div className="actions">
          <button type="button" onClick={() => dialogRef.current?.close()}>Keep it</button>
          <button type="button" className="primary" onClick={removeChosen}>Remove</button>
        </div>
      </dialog>
    </main>
  )
}

function positionLabel(doc: DocSummary) {
  return doc.format === 'epub'
    ? `${Math.round(100 * (doc.currentPage ?? 0) / doc.pageCount)}% read`
    : `Page ${doc.currentPage} of ${doc.pageCount}`
}

function BookCover({ doc }: { doc: DocSummary }) {
  return (
    <div className="book-cover" aria-hidden="true">
      {doc.hasThumbnail ? <img loading="lazy" src={thumbnailUrl(doc.id)} alt="" /> : <span>{doc.name}</span>}
    </div>
  )
}

function ContinueReading({ doc, now }: { doc: DocSummary; now: number }) {
  const progress = computeReadingProgress(doc.currentPage, doc.pageCount)
  return (
    <section className="continue-reading" aria-label="Continue reading">
      <BookCover doc={doc} />
      <p className="continue-eyebrow">Last opened</p>
      <h2>{doc.name}</h2>
      <p className="continue-status">
        {doc.currentPage === null
          ? formatRelativeTime(doc.lastReadAt, now, navigator.language)
          : `${positionLabel(doc)} · ${formatRelativeTime(doc.lastReadAt, now, navigator.language)}`}
      </p>
      {progress !== null && (
        <div className="reading-progress" aria-label={`${Math.round(progress * 100)} percent read`}>
          <span style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      <button type="button" className="primary" onClick={() => navigate(readerPath(doc.id))}>Continue reading</button>
    </section>
  )
}

function couldNotAdd(file: string, reason: AddFailure): string {
  return `Couldn't add “${file}”: ${ADD_FAILURES[reason]}`
}

function saveFailure(error: unknown): AddFailure {
  if (!(error instanceof ApiError)) {
    console.error(error)
    return 'unreadable'
  }
  if (error.status === 0) return 'unreachable'
  if (error.status === 400) return 'unreadable'
  if (error.status === 413) return 'tooLarge'
  return 'notSaved'
}

async function serverUnreachable(): Promise<boolean> {
  try {
    await getMe()
    return false
  } catch (error) {
    return error instanceof ApiError && error.status === 0
  }
}
