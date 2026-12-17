// What a chat question is asked about: every page with a paragraph on screen, in either view. Text view shows
// no page breaks, so its screen often runs from the end of one page into the next; sending only one page left
// the rest of the screen out, and the buddy said the answer wasn't in the text. A page is still the unit, so
// whatever is on screen comes with the text around it.
import { MAX_INTERVENTION_PARAGRAPHS } from '../limits.ts'
import type { Section } from '../types.ts'

/**
 * The pages a question is about, in order: the page each on-screen paragraph starts on (so one carried over
 * from the page before brings that page too). With nothing on screen to go by, the current paragraph's page,
 * else the PDF page showing; empty with neither.
 */
export function chatPages(
  sections: Section[],
  onScreenIds: readonly string[],
  currentParagraphId: string | null,
  pdfPage: number | null,
): number[] {
  const wanted = new Set(onScreenIds)
  if (wanted.size === 0 && currentParagraphId !== null) wanted.add(currentParagraphId)
  const pages = new Set<number>()
  for (const section of sections) {
    for (const paragraph of section.paragraphs) {
      if (wanted.has(paragraph.id)) pages.add(paragraph.page)
    }
  }
  if (pages.size === 0 && pdfPage !== null) pages.add(pdfPage)
  return [...pages].sort((a, b) => a - b)
}

/**
 * IDs of the paragraphs with any part on one of `pages`, in reading order. Past the server's limit for one
 * buddy request, the on-screen ones are kept first, then the rest in reading order. Empty when the pages have
 * no text (figures, a scan).
 */
export function chatParagraphIds(sections: Section[], pages: readonly number[], onScreenIds: readonly string[] = []): string[] {
  const onPages = new Set(pages)
  const all: string[] = []
  for (const section of sections) {
    for (const paragraph of section.paragraphs) {
      if (onPages.has(paragraph.page) || paragraph.boxes.some((box) => onPages.has(box.page))) all.push(paragraph.id)
    }
  }
  if (all.length <= MAX_INTERVENTION_PARAGRAPHS) return all
  const onScreen = new Set(onScreenIds)
  const kept = new Set(all.filter((id) => onScreen.has(id)).slice(0, MAX_INTERVENTION_PARAGRAPHS))
  for (const id of all) {
    if (kept.size === MAX_INTERVENTION_PARAGRAPHS) break
    kept.add(id)
  }
  return all.filter((id) => kept.has(id))
}
