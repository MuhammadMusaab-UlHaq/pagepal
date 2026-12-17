import { useEffect, useEffectEvent, useRef, useState, type MouseEvent, type RefObject } from 'react'
import type { CSSProperties } from 'react'
import type { Epub, BookBlock } from './epub.ts'
import { selectionQuestionPrefix } from './selectionQuestion.ts'
import type { Section, ReadingMark } from '../types.ts'
import { useReaderPrefs, type ReaderPrefs } from '../readerPrefs.ts'

/** A paragraph stops counting as the one being read once less than this much of it is below the top of the view. */
const ON_SCREEN_MIN_PX = 24

/** A paragraph to bring to the top. A new object scrolls there again, even to the same paragraph. */
export interface TextStart {
  paragraphId: string
}

interface TextViewProps {
  epub?: Epub
  chosen: string | null
  match: string | null
  onChoose: (id:string) => void
  marks: ReadingMark[]
  sections: Section[]
  start: TextStart | null // null starts at the top
  label: string
  viewRef: RefObject<HTMLDivElement | null> // the scrolling region
  onParagraphChange: (paragraphId: string) => void
  activeParagraphId: string | null
  buddyCollapsed: boolean
  onAskSelection: (question: string) => void
}

/** The PDF's text as large, well-spaced paragraphs. */
export function TextView({
  epub, chosen, match, onChoose, marks,
  sections,
  start,
  label,
  viewRef,
  onParagraphChange,
  activeParagraphId,
  buddyCollapsed,
  onAskSelection,
}: TextViewProps) {
  const saved = new Map(marks.map(item=>[item.paragraphId,item]))
  const paragraphChanged = useEffectEvent(onParagraphChange)
  const prefs = useReaderPrefs()
  const style = textColumnStyle(prefs)
  const [selectionPopover, setSelectionPopover] = useState<{ text: string; top: number; left: number } | null>(null)
  const [wasBuddyCollapsed, setWasBuddyCollapsed] = useState(buddyCollapsed)
  const popoverRef = useRef<HTMLButtonElement>(null)

  if (wasBuddyCollapsed !== buddyCollapsed) {
    setWasBuddyCollapsed(buddyCollapsed)
    if (buddyCollapsed) setSelectionPopover(null)
  }

  // Declared before the reporting effect, so the first paragraph that one reports is the one scrolled to here.
  // The first paragraph of a section brings its title along, so no half-cut title sits at the top.
  useEffect(() => {
    if (start === null) return
    const paragraph = viewRef.current?.querySelector(`[data-paragraph-id="${CSS.escape(start.paragraphId)}"]`)
    const title = paragraph?.parentElement?.previousElementSibling
    const target = title instanceof HTMLHeadingElement ? title : paragraph
    target?.scrollIntoView({ block: 'start' })
  }, [start, viewRef])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    let frame = 0
    let reported: string | null = null
    const report = () => {
      frame = 0
      const readingLine = view.getBoundingClientRect().top + ON_SCREEN_MIN_PX
      for (const paragraph of view.querySelectorAll<HTMLElement>('[data-paragraph-id]')) {
        if (paragraph.getBoundingClientRect().bottom < readingLine) continue
        const id = paragraph.dataset.paragraphId
        if (id && id !== reported) {
          reported = id
          paragraphChanged(id)
        }
        return
      }
    }
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(report)
    }
    report()
    view.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      view.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [viewRef])

  useEffect(() => {
    if (!selectionPopover) return
    const view = viewRef.current
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setSelectionPopover(null)
      view?.focus({ preventScroll: true })
    }
    const closeOnScroll = () => setSelectionPopover(null)
    const closeOutside = (event: globalThis.MouseEvent) => {
      if (event.target instanceof Node && !popoverRef.current?.contains(event.target)) setSelectionPopover(null)
    }
    window.addEventListener('keydown', closeOnEscape, { capture: true })
    window.addEventListener('scroll', closeOnScroll, { capture: true, passive: true })
    document.addEventListener('mousedown', closeOutside)
    view?.addEventListener('scroll', closeOnScroll, { passive: true })
    return () => {
      window.removeEventListener('keydown', closeOnEscape, { capture: true })
      window.removeEventListener('scroll', closeOnScroll, { capture: true })
      document.removeEventListener('mousedown', closeOutside)
      view?.removeEventListener('scroll', closeOnScroll)
    }
  }, [selectionPopover, viewRef])

  function updateSelectionPopover() {
    if (buddyCollapsed) return
    const selection = window.getSelection()
    const view = viewRef.current
    const textColumn = view?.querySelector('.text-column')
    if (!selection || selection.isCollapsed || !textColumn || !selection.toString().trim()) {
      setSelectionPopover(null)
      return
    }
    const range = selection.getRangeAt(0)
    if (!textColumn.contains(range.commonAncestorContainer)) {
      setSelectionPopover(null)
      return
    }
    const rect = range.getBoundingClientRect()
    const width = 128
    setSelectionPopover({
      text: selection.toString(),
      top: Math.max(8, rect.top - 56),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
    })
  }

  function askAboutSelection(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault()
    if (!selectionPopover) return
    onAskSelection(selectionQuestionPrefix(selectionPopover.text))
    setSelectionPopover(null)
  }

  return (
    <div
      ref={viewRef}
      className="text-view"
      style={style}
      role="region"
      aria-label={label}
      tabIndex={0}
      onMouseUp={updateSelectionPopover}
      onKeyUp={updateSelectionPopover}
    >
      <div className="text-column" style={style}>
        {sections.map((section) => (
          <section key={section.id}>
            {section.title !== null && <h2>{section.title}</h2>}
            {section.paragraphs.map((paragraph) => (
              <div key={paragraph.id}>
              {epub?.blocks.get(paragraph.id)?.images.map((image,index) => <BookImage key={index} epub={epub} image={image} />)}
              <p
                data-highlight={saved.get(paragraph.id)?.highlight || undefined}
                data-bookmark={saved.get(paragraph.id)?.bookmark || undefined}
                data-chosen={chosen===paragraph.id || match===paragraph.id || undefined}
                onClick={()=>onChoose(paragraph.id)}
                data-kind={epub?.blocks.get(paragraph.id)?.kind}
                data-paragraph-id={paragraph.id}
                className={prefs.paragraphSpotlight && paragraph.id !== activeParagraphId ? 'paragraph-dimmed' : undefined}
              >
                {epub?.blocks.get(paragraph.id)?.runs.map((run,index) => (
                  <span key={index} style={{fontWeight:run.bold ? 700 : undefined, fontStyle:run.italic ? 'italic' : undefined}}>{run.text}</span>
                )) ?? paragraph.text}
              </p>
              </div>
            ))}
          </section>
        ))}
        {epub?.trailing.map((image,index) => <BookImage key={index} epub={epub} image={image} />)}
      </div>
      {selectionPopover && (
        <button
          ref={popoverRef}
          type="button"
          className="selection-ask-button"
          style={{ top: selectionPopover.top, left: selectionPopover.left }}
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={askAboutSelection}
        >
          {/* The chat box remains the keyboard path for asking about selected text. */}
          Ask buddy
        </button>
      )}
    </div>
  )
}

function BookImage({epub,image}: {epub:Epub; image:BookBlock['images'][number]}) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const blob = epub.images.get(image.source)
    if (!blob || !ref.current) return
    const url = URL.createObjectURL(blob)
    ref.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [epub,image])
  return <img ref={ref} className="book-image" loading="lazy" alt={image.alt} />
}

function textColumnStyle(prefs: ReaderPrefs): CSSProperties {
  const fonts = {
    lexend: "'Lexend Variable', 'Segoe UI', sans-serif",
    atkinson: "'Atkinson Hyperlegible', 'Segoe UI', sans-serif",
    literata: "'Literata Variable', Georgia, serif",
  }
  const sizes = { sm: '17px', md: '19px', lg: '21px' }
  const spacing = {
    cozy: { lineHeight: '1.65', letterSpacing: '0.012em' },
    airy: { lineHeight: '1.85', letterSpacing: '0.018em' },
    wide: { lineHeight: '2.05', letterSpacing: '0.028em' },
  }
  const widths = { narrow: '55ch', standard: '62ch', wide: '70ch' }
  const tints = {
    theme: { background: 'var(--bg-surface)', ink: 'var(--ink-primary)' },
    oat: { background: '#F4EFE6', ink: '#241F1C' },
    ivory: { background: '#FAF7F2', ink: '#241F1C' },
    cocoa: { background: '#191614', ink: '#EFEAE2' },
  }
  const tint = tints[prefs.pageTint]
  const line = spacing[prefs.spacing]
  return {
    '--reader-font': fonts[prefs.fontFamily],
    '--reader-size': sizes[prefs.fontSize],
    '--reader-lh': line.lineHeight,
    '--reader-ls': line.letterSpacing,
    '--reader-measure': widths[prefs.columnWidth],
    '--reader-bg': tint.background,
    '--reader-ink': tint.ink,
  } as CSSProperties
}
