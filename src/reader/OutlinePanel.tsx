import { useEffect, useRef } from 'react'
import { CloseIcon } from '../components/icons.tsx'
import type { Box, Section } from '../types.ts'

/** An entry in the PDF's own outline, as pdf.js gives it. */
export interface OutlineItem {
  title: string
  dest: string | unknown[] | null // a place in this PDF
  url: string | null              // a web address; pdf.js leaves out unsafe ones
  items: OutlineItem[]
}

interface OutlinePanelProps {
  outline: OutlineItem[] | null // the PDF's own; without one, the headings PagePal found are listed
  sections: Section[]
  onChooseDestination: (dest: string | unknown[]) => void
  onChooseHeading: (titleBox: Box) => void
  onClose: () => void
}

/** Lies over the left of the page area, so the pages keep their size while it's open. */
export function OutlinePanel({ outline, sections, onChooseDestination, onChooseHeading, onClose }: OutlinePanelProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  function contents() {
    if (outline && outline.length > 0) return <OutlineList items={outline} onChoose={onChooseDestination} />
    const headings = sections.flatMap(({ id, title, titleBox }) =>
      title !== null && titleBox !== null ? [{ id, title, titleBox }] : [],
    )
    if (headings.length === 0) return <p>This PDF has no outline, and PagePal found no headings in it.</p>
    return (
      <ul className="outline-list">
        {headings.map(({ id, title, titleBox }) => (
          <li key={id}>
            <button type="button" className="outline-item" onClick={() => onChooseHeading(titleBox)}>
              {title}
            </button>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <nav className="outline-panel" aria-labelledby="outline-heading">
      <div className="outline-header">
        <h2 ref={headingRef} id="outline-heading" tabIndex={-1}>
          Outline
        </h2>
        <button type="button" className="icon-button" aria-label="Close outline" title="Close outline" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {contents()}
    </nav>
  )
}

function OutlineList({ items, onChoose }: { items: OutlineItem[]; onChoose: (dest: string | unknown[]) => void }) {
  return (
    <ul className="outline-list">
      {items.map(({ title, dest, url, items: children }, index) => (
        // The outline never changes while it shows, so the position is a stable key.
        <li key={index}>
          {dest ? (
            <button type="button" className="outline-item" onClick={() => onChoose(dest)}>
              {title}
            </button>
          ) : url ? (
            <a className="outline-item" href={url} target="_blank" rel="noopener noreferrer">
              {title}
            </a>
          ) : (
            <span className="outline-item">{title}</span>
          )}
          {children.length > 0 && <OutlineList items={children} onChoose={onChoose} />}
        </li>
      ))}
    </ul>
  )
}
