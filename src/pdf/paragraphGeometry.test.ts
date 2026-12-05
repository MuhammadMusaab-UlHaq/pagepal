import { describe, expect, it } from 'vitest'
import type { Box, PdfLocation, Section } from '../types.ts'
import { JUMP_MARGIN_PT, locationOfBox, ON_SCREEN_MIN_PT, paragraphAtLocation, paragraphAtPoint } from './paragraphGeometry.ts'

// A US Letter paper (612 × 792 pt) with two columns on page 1, a page of figures with no text, then one
// paragraph across the full width of page 3.
const LEFT_COLUMN = { left: 72, right: 300 }
const RIGHT_COLUMN = { left: 312, right: 540 }

function box(page: number, column: { left: number; right: number }, bottom: number, top: number): Box {
  return { page, ...column, bottom, top }
}

const sections: Section[] = [
  {
    id: 's1',
    title: null,
    titleBox: null,
    paragraphs: [
      { id: 'p1', text: 'Left, top.', page: 1, boxes: [box(1, LEFT_COLUMN, 600, 700)] },
      { id: 'p2', text: 'Left, middle.', page: 1, boxes: [box(1, LEFT_COLUMN, 400, 590)] },
      { id: 'p3', text: 'Left, bottom.', page: 1, boxes: [box(1, LEFT_COLUMN, 200, 390)] },
      { id: 'p4', text: 'Right, top.', page: 1, boxes: [box(1, RIGHT_COLUMN, 500, 700)] },
      { id: 'p5', text: 'Right, bottom.', page: 1, boxes: [box(1, RIGHT_COLUMN, 200, 490)] },
    ],
  },
  {
    id: 's2',
    title: 'Results',
    titleBox: box(3, LEFT_COLUMN, 712, 726),
    paragraphs: [{ id: 'p6', text: 'Page three.', page: 3, boxes: [box(3, { left: 72, right: 540 }, 600, 700)] }],
  },
]

function at(pageNumber: number, top: number): PdfLocation {
  return { pageNumber, left: 0, top, zoom: 'page-width' }
}

describe('paragraphAtLocation', () => {
  it('picks the left-column paragraph when the page area starts mid-page in two columns', () => {
    expect(paragraphAtLocation(sections, at(1, 450))?.id).toBe('p2')
  })

  it('skips a paragraph that only just shows below the top edge', () => {
    expect(paragraphAtLocation(sections, at(1, 400 + ON_SCREEN_MIN_PT - 4))?.id).toBe('p3')
    expect(paragraphAtLocation(sections, at(1, 400 + ON_SCREEN_MIN_PT))?.id).toBe('p2')
  })

  it('counts a paragraph shorter than ON_SCREEN_MIN_PT once all of it shows', () => {
    const oneLine: Section[] = [
      {
        id: 's1',
        title: null,
        titleBox: null,
        paragraphs: [
          { id: 'p1', text: 'One short line.', page: 1, boxes: [box(1, LEFT_COLUMN, 690, 700)] },
          { id: 'p2', text: 'The next paragraph.', page: 1, boxes: [box(1, LEFT_COLUMN, 600, 680)] },
        ],
      },
    ]
    expect(paragraphAtLocation(oneLine, at(1, 705))?.id).toBe('p1')
    expect(paragraphAtLocation(oneLine, at(1, 698))?.id).toBe('p2')
  })

  it('uses the next page’s first paragraph on a page with no paragraphs', () => {
    expect(paragraphAtLocation(sections, at(2, 500))?.id).toBe('p6')
  })

  it('falls back to the last paragraph past the end', () => {
    expect(paragraphAtLocation(sections, at(3, 300))?.id).toBe('p6')
  })

  it('is null for a doc with no paragraphs', () => {
    expect(paragraphAtLocation([{ id: 's1', title: null, titleBox: null, paragraphs: [] }], at(1, 700))).toBeNull()
  })
})

describe('locationOfBox', () => {
  it('leaves JUMP_MARGIN_PT above and to the left of the box, and keeps the zoom', () => {
    expect(locationOfBox(box(3, LEFT_COLUMN, 600, 700), 1.25)).toEqual({
      pageNumber: 3,
      left: 72 - JUMP_MARGIN_PT,
      top: 700 + JUMP_MARGIN_PT,
      zoom: 1.25,
    })
  })
})

describe('paragraphAtPoint', () => {
  const near = (page: number, x: number, y: number, margin = 12) => paragraphAtPoint(sections, page, x, y, margin)?.id ?? null

  it('finds the paragraph whose box the point is inside, in either column', () => {
    expect(near(1, 150, 650)).toBe('p1')
    expect(near(1, 150, 300)).toBe('p3')
    expect(near(1, 400, 650)).toBe('p4')
    expect(near(3, 300, 650)).toBe('p6')
  })

  it('counts a point just outside a box, within the margin', () => {
    expect(near(1, 150, 708)).toBe('p1')
    expect(near(1, 150, 720)).toBeNull()
  })

  it('picks the nearer paragraph in the gap between two', () => {
    expect(near(1, 150, 597)).toBe('p1') // 3 pt below p1, 7 pt above p2
    expect(near(1, 150, 593)).toBe('p2')
  })

  it('picks the nearer column in the gutter between them', () => {
    expect(near(1, 303, 650)).toBe('p1')
    expect(near(1, 309, 650)).toBe('p4')
  })

  it('is null off the paragraphs: a margin, a page with no text, a page with none of them', () => {
    expect(near(1, 20, 650)).toBeNull()
    expect(near(2, 300, 400)).toBeNull()
    expect(near(9, 300, 400)).toBeNull()
  })
})
