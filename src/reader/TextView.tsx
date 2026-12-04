import { useEffect, useEffectEvent, type RefObject } from 'react'
import type { Section } from '../types.ts'

/** A paragraph stops counting as the one being read once less than this much of it is below the top of the view. */
const ON_SCREEN_MIN_PX = 24

/** A paragraph to bring to the top. A new object scrolls there again, even to the same paragraph. */
export interface TextStart {
  paragraphId: string
}

interface TextViewProps {
  sections: Section[]
  start: TextStart | null // null starts at the top
  label: string
  viewRef: RefObject<HTMLDivElement | null> // the scrolling region
  onParagraphChange: (paragraphId: string) => void
}

/** The PDF's text as large, well-spaced paragraphs. */
export function TextView({ sections, start, label, viewRef, onParagraphChange }: TextViewProps) {
  const paragraphChanged = useEffectEvent(onParagraphChange)

  // Declared before the reporting effect, so the first paragraph that one reports is the one scrolled to here.
  // The first paragraph of a section brings its title along, so no half-cut title sits at the top.
  useEffect(() => {
    if (start === null) return
    const paragraph = viewRef.current?.querySelector(`[data-paragraph-id="${CSS.escape(start.paragraphId)}"]`)
    const title = paragraph?.previousElementSibling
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

  return (
    <div ref={viewRef} className="text-view" role="region" aria-label={label} tabIndex={0}>
      <div className="text-column">
        {sections.map((section) => (
          <section key={section.id}>
            {section.title !== null && <h2>{section.title}</h2>}
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph.id} data-paragraph-id={paragraph.id}>
                {paragraph.text}
              </p>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
