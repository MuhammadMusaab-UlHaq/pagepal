// Where paragraphs sit on the PDF's pages, so the student's place carries over between the PDF view and
// Text view. Boxes and locations are both in PDF points, origin at the bottom-left of the page, so a larger
// `top` is higher on the page.
import type { Box, Paragraph, PdfLocation, Section, Zoom } from '../types.ts'

/** How much of a paragraph must show below the top edge of the page area for it to count as the one being read. */
export const ON_SCREEN_MIN_PT = 12
/** Space left above and to the left of a paragraph when the PDF view jumps to it. */
export const JUMP_MARGIN_PT = 18

/**
 * The first paragraph, in reading order, that shows below the top edge of the page area: it has a box on a
 * later page, or at least ON_SCREEN_MIN_PT of a box on the same page below `location.top`. Past the last
 * paragraph it is the last one; null when the doc has no paragraphs.
 */
export function paragraphAtLocation(sections: Section[], location: PdfLocation): Paragraph | null {
  let last: Paragraph | null = null
  for (const section of sections) {
    for (const paragraph of section.paragraphs) {
      if (paragraph.boxes.some((box) => showsBelowTop(box, location))) return paragraph
      last = paragraph
    }
  }
  return last
}

function showsBelowTop(box: Box, location: PdfLocation): boolean {
  if (box.page !== location.pageNumber) return box.page > location.pageNumber
  const shown = Math.min(box.top, location.top) - box.bottom
  // A one-line paragraph in small type is shorter than ON_SCREEN_MIN_PT, so it counts once all of it shows.
  return shown >= Math.min(ON_SCREEN_MIN_PT, box.top - box.bottom)
}

/** The PDF view's place that puts `box` at the top-left of the page area, with JUMP_MARGIN_PT around it. */
export function locationOfBox(box: Box, zoom: Zoom): PdfLocation {
  return { pageNumber: box.page, left: box.left - JUMP_MARGIN_PT, top: box.top + JUMP_MARGIN_PT, zoom }
}
