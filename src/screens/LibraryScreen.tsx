import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { accountSignal, addDoc, ApiError, getMe, listDocs, removeDoc, thumbnailUrl, UNREACHABLE_MESSAGE } from '../api.ts'
import { DocumentIcon } from '../components/icons.tsx'
import { PastSessions } from '../summary/PastSessions.tsx'
import { MAX_PDF_MB } from '../limits.ts'
import { PdfReadError, readPdf, type ReadFailure } from '../pdf/readPdf.ts'
import { navigate, readerPath } from '../router.ts'
import type { DocSummary, EpochMs, NewDoc } from '../types.ts'

type AddFailure = ReadFailure | 'unreachable' | 'notSaved'

// Each follows "Couldn't add “file”: ".
const ADD_FAILURES: Record<AddFailure, string> = {
  notPdf: "it isn't a PDF. Choose a file that ends in .pdf.",
  tooLarge: `it's larger than ${MAX_PDF_MB} MB. Choose a smaller PDF.`,
  password: "it's password-protected. Save a copy without a password and add that.",
  unreadable: 'the file may be damaged. Try downloading it again.',
  unreachable: UNREACHABLE_MESSAGE,
  notSaved: "PagePal couldn't save it on this laptop. Check there's free space, then try again.",
}

/** The status line to show after adding, and the doc if it was added. */
interface AddResult {
  status: string
  doc: DocSummary | null
}

interface LibraryScreenProps {
  username: string
}

export function LibraryScreen({ username }: LibraryScreenProps) {
  const [docs, setDocs] = useState<DocSummary[] | null>(null) // null until loaded
  const [loadFailure, setLoadFailure] = useState<'unreachable' | 'other' | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [adding, setAdding] = useState(false)
  const [status, setStatus] = useState('')
  const [added, setAdded] = useState<DocSummary | null>(null) // offered with "Open it"
  const [toRemove, setToRemove] = useState<DocSummary | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  // Coming back from the reader, the element that had focus is gone, so focus would fall back to the page.
  useEffect(() => {
    document.title = 'Your library – PagePal'
    window.scrollTo(0, 0)
    headingRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    let ignore = false // StrictMode runs effects twice in development
    listDocs().then(
      (found) => {
        if (!ignore) setDocs(found)
      },
      (error: unknown) => {
        if (!ignore) setLoadFailure(error instanceof ApiError && error.status === 0 ? 'unreachable' : 'other')
      },
    )
    return () => {
      ignore = true
    }
  }, [loadAttempt])

  // Opened after the render, so the dialog already shows this doc's name when it gets focus.
  useEffect(() => {
    if (toRemove) dialogRef.current?.showModal()
  }, [toRemove])

  function retryLoad() {
    setLoadFailure(null)
    setLoadAttempt((attempt) => attempt + 1)
    headingRef.current?.focus() // the Try again button is about to go
  }

  function chooseFile() {
    if (!adding) inputRef.current?.click()
  }

  async function addFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = '' // so the same file can be chosen again
    if (!file) return
    setAdding(true)
    setAdded(null)
    setStatus(`Adding “${file.name}”…`)
    const result = await addToLibrary(file, accountSignal())
    if (!result) return
    setStatus(result.status)
    setAdded(result.doc)
    setAdding(false)
  }

  /** Null when the student signed out first: then nothing is sent, or the request is stopped. */
  async function addToLibrary(file: File, signal: AbortSignal): Promise<AddResult | null> {
    let read: Omit<NewDoc, 'pdf'>
    try {
      read = await readPdf(file)
    } catch (error) {
      if (!(error instanceof PdfReadError)) console.error(error)
      let reason: AddFailure = error instanceof PdfReadError ? error.reason : 'unreadable'
      // pdf.js loads its worker from the PagePal server, so while the server is down every PDF reads as damaged.
      if (reason === 'unreadable' && (await serverUnreachable())) reason = 'unreachable'
      return signal.aborted ? null : { status: couldNotAdd(file.name, reason), doc: null }
    }
    if (signal.aborted) return null
    let doc: DocSummary
    try {
      doc = await addDoc(file, read, signal)
    } catch (error) {
      return signal.aborted ? null : { status: couldNotAdd(file.name, saveFailure(error)), doc: null }
    }
    setDocs((current) => current && [doc, ...current])
    if (doc.paragraphCount > 0) return { status: `Added “${doc.name}”.`, doc }
    const status = `Added “${doc.name}”. PagePal found no readable text in it (it may be a scan), so Text view and your buddy won't work with it. You can still read it.`
    return { status, doc }
  }

  async function removeChosen() {
    if (!toRemove) return
    const doc = toRemove
    try {
      await removeDoc(doc.id)
    } catch (error) {
      // A 404 means it's already gone, perhaps removed in another tab, so carry on as if this removed it.
      if (!(error instanceof ApiError && error.status === 404)) {
        dialogRef.current?.close()
        setAdded(null)
        setStatus(`Couldn't remove “${doc.name}”. Try again.`)
        return
      }
    }
    dialogRef.current?.close()
    headingRef.current?.focus() // the card, and the Remove button that had focus, are about to go
    setDocs((current) => current && current.filter((kept) => kept.id !== doc.id))
    setAdded(null)
    setStatus(`Removed “${doc.name}”.`)
  }

  function libraryContent() {
    if (loadFailure) {
      return (
        <div>
          <p>
            Your library couldn't be loaded.
            {loadFailure === 'unreachable' && ` ${UNREACHABLE_MESSAGE}`}
          </p>
          <button type="button" onClick={retryLoad}>
            Try again
          </button>
        </div>
      )
    }
    if (docs === null) return <p>Loading your library…</p>
    if (docs.length === 0) return <p>No PDFs yet. Add one to start reading.</p>
    return (
      <ul className="doc-list">
        {docs.map((doc) => (
          <li key={doc.id} className="doc-card">
            <DocThumb doc={doc} />
            <div className="doc-card-body">
              <h2>{doc.name}</h2>
              <p>Added {formatDate(doc.addedAt)}</p>
              <p>
                {countOf(doc.pageCount, 'page')}
                {doc.paragraphCount === 0 && ' · no readable text'}
              </p>
              <div className="actions">
                {/* Its ::after covers the card, so a click anywhere on the card opens the PDF */}
                <button
                  type="button"
                  className="open-button"
                  aria-label={`Open ${doc.name}`}
                  onClick={() => navigate(readerPath(doc.id))}
                >
                  Open
                </button>
                <button
                  type="button"
                  className="remove-button"
                  aria-label={`Remove ${doc.name}`}
                  onClick={() => setToRemove(doc)}
                >
                  Remove
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <main className="library-screen">
      <h1 ref={headingRef} tabIndex={-1}>
        Your library
      </h1>
      <p className="account-line">Signed in as {username}.</p>
      <p className="intro">
        PagePal keeps the PDFs you add, and where you stopped in each, in your account on this laptop. The files
        aren't sent anywhere else.
      </p>
      {/* aria-disabled rather than disabled, so keyboard focus stays on the button while a PDF is added */}
      <button type="button" className="primary" aria-disabled={adding || undefined} onClick={chooseFile}>
        Add a PDF
      </button>
      <input ref={inputRef} type="file" accept=".pdf,application/pdf" hidden onChange={addFile} />
      <div className="add-result">
        <p role="status" className="status">
          {status}
        </p>
        {/* Outside the status, which a screen reader reads out whenever it changes */}
        {added && (
          <button type="button" onClick={() => navigate(readerPath(added.id))}>
            Open it
          </button>
        )}
      </div>
      {libraryContent()}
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
          you can add it again any time.
        </p>
        <div className="actions">
          <button type="button" className="primary" onClick={() => dialogRef.current?.close()}>
            Keep it
          </button>
          <button type="button" onClick={removeChosen}>
            Remove
          </button>
        </div>
      </dialog>
    </main>
  )
}

/** The top of the first page, or a document icon when there's no picture or it doesn't load. */
function DocThumb({ doc }: { doc: DocSummary }) {
  const [failed, setFailed] = useState(false)
  if (doc.hasThumbnail && !failed) {
    return <img className="doc-thumb" src={thumbnailUrl(doc.id)} alt="" onError={() => setFailed(true)} />
  }
  return (
    <div className="doc-thumb doc-thumb-empty">
      <DocumentIcon />
    </div>
  )
}

function couldNotAdd(file: string, reason: AddFailure): string {
  return `Couldn't add “${file}”: ${ADD_FAILURES[reason]}`
}

function saveFailure(error: unknown): AddFailure {
  if (!(error instanceof ApiError)) {
    console.error(error) // the file couldn't be read a second time
    return 'unreadable'
  }
  if (error.status === 0) return 'unreachable'
  if (error.status === 400) return 'unreadable' // the server's checks on the file failed
  if (error.status === 413) return 'tooLarge'
  return 'notSaved'
}

/** True when the PagePal server doesn't answer at all. */
async function serverUnreachable(): Promise<boolean> {
  try {
    await getMe()
  } catch (error) {
    return error instanceof ApiError && error.status === 0
  }
  return false
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function formatDate(at: EpochMs): string {
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
