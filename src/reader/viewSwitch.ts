// Switching views and straight back returns to the exact place the student left. Working it out again lands
// earlier each time: the PDF view leaves a margin above the paragraph, which can show the end of the one
// before; in two columns the left column comes first in reading order; and the way back to the PDF view goes
// to the paragraph's first line, which can be on the page before.
import type { PdfLocation } from '../types.ts'

/** Where the student is: a place in the PDF view, or the paragraph being read in Text view. */
export type Place = { view: 'pdf'; location: PdfLocation } | { view: 'text'; paragraphId: string }

/** A switch from one view to the other. */
export interface ViewSwitch {
  from: Place
  landed: Place | null // the first place the new view reported; null until it does
}

/**
 * Where switching back should go: the place the last switch came from, as long as the student is still where
 * it landed. Null when they have moved since, or there was no switch, so the place is worked out afresh.
 */
export function placeToReturnTo(last: ViewSwitch | null, current: Place): Place | null {
  if (last === null) return null
  return last.landed === null || samePlace(last.landed, current) ? last.from : null
}

// Zooming doesn't count as moving. It keeps the point at the top of the page area, give or take rounding,
// but it can change `left`: a page narrower than the page area is centred.
const SAME_PLACE_TOLERANCE_PT = 2

function samePlace(a: Place, b: Place): boolean {
  if (a.view === 'pdf' && b.view === 'pdf') {
    const near = (x: number, y: number) => Math.abs(x - y) <= SAME_PLACE_TOLERANCE_PT
    return (
      a.location.pageNumber === b.location.pageNumber &&
      near(a.location.top, b.location.top) &&
      (a.location.zoom !== b.location.zoom || near(a.location.left, b.location.left))
    )
  }
  return a.view === 'text' && b.view === 'text' && a.paragraphId === b.paragraphId
}
