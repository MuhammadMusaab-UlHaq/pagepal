import { describe, expect, it } from 'vitest'
import { MAX_INTERVENTION_PARAGRAPHS } from '../limits.ts'
import type { Box, Paragraph, Section } from '../types.ts'
import { chatPages, chatParagraphIds } from './chatContext.ts'

function box(page: number): Box {
  return { page, left: 72, right: 540, bottom: 100, top: 700 }
}

function paragraph(id: string, ...pages: number[]): Paragraph {
  return { id, text: `Text of ${id}.`, page: pages[0], boxes: pages.map(box) }
}

// Page 1: p1, p2. p3 runs from page 1 onto page 2. Page 2: p4. Page 3: figures only. Page 4: p5.
const sections: Section[] = [
  { id: 's1', title: null, titleBox: null, paragraphs: [paragraph('p1', 1), paragraph('p2', 1), paragraph('p3', 1, 2)] },
  { id: 's2', title: 'Results', titleBox: box(2), paragraphs: [paragraph('p4', 2)] },
  { id: 's3', title: 'Discussion', titleBox: box(4), paragraphs: [paragraph('p5', 4)] },
]

describe('chatPages', () => {
  it('takes every page with a paragraph on screen, as Text view runs on past a page break', () => {
    expect(chatPages(sections, ['p2', 'p4'], 'p2', null)).toEqual([1, 2])
    expect(chatPages(sections, ['p4', 'p5'], 'p4', 2)).toEqual([2, 4])
  })

  it('brings the page a carried-over paragraph starts on', () => {
    expect(chatPages(sections, ['p3'], 'p3', 2)).toEqual([1])
  })

  it("falls back to the current paragraph's page, then the PDF page showing", () => {
    expect(chatPages(sections, [], 'p4', 1)).toEqual([2])
    expect(chatPages(sections, [], null, 3)).toEqual([3])
    expect(chatPages(sections, ['p99'], 'p99', 3)).toEqual([3])
  })

  it('is empty with nothing to go by', () => {
    expect(chatPages(sections, [], null, null)).toEqual([])
  })
})

describe('chatParagraphIds', () => {
  it('takes every paragraph on the pages, across sections, in reading order', () => {
    expect(chatParagraphIds(sections, [1])).toEqual(['p1', 'p2', 'p3'])
    expect(chatParagraphIds(sections, [2, 1])).toEqual(['p1', 'p2', 'p3', 'p4'])
  })

  it('counts a paragraph carried over from the page before', () => {
    expect(chatParagraphIds(sections, [2])).toEqual(['p3', 'p4'])
  })

  it('is empty for pages with no text', () => {
    expect(chatParagraphIds(sections, [3])).toEqual([])
    expect(chatParagraphIds(sections, [])).toEqual([])
  })

  it("keeps what's on screen first when the pages pass the server's limit", () => {
    const extra = MAX_INTERVENTION_PARAGRAPHS + 5
    const many = Array.from({ length: extra }, (_, i) => paragraph(`p${i + 1}`, 1))
    const ids = chatParagraphIds([{ id: 's1', title: null, titleBox: null, paragraphs: many }], [1], [`p${extra}`])
    expect(ids).toHaveLength(MAX_INTERVENTION_PARAGRAPHS)
    expect(ids[0]).toBe('p1')
    expect(ids).toContain(`p${extra}`) // the last one, on screen, though reading order alone would drop it
  })
})
