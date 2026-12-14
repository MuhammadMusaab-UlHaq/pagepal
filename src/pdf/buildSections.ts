// Turns positioned text runs into sections and paragraphs. No pdf.js here, so it runs in tests.
// PT = PDF points (1/72 in); EM = multiples of the line's font size.
import type { Box, Section } from '../types.ts'

export interface TextRun { text: string; x: number; y: number; width: number; fontSize: number } // x = left edge, y = baseline; PT
export interface PageText { runs: TextRun[]; bottom: number; top: number } // page bounds: pdf.js page.view[1] and [3]; PT
/** A title from the PDF's outline (bookmarks) and the 1-based page it points to. */
export interface HeadingHint { title: string; page: number }

const FONT_SIZE_STEP_PT = 0.5       // sizes are rounded to this before comparing
const SAME_LINE_TOLERANCE_EM = 0.5  // baselines this close form one line (keeps super/subscripts in place)
const WORD_GAP_EM = 0.15            // a wider gap between runs becomes a space
const DEFAULT_LINE_GAP_EM = 1.2     // used when there are too few lines to measure spacing
const PARAGRAPH_GAP_RATIO = 1.35    // a gap this many times the typical line spacing starts a paragraph
const PARAGRAPH_INDENT_EM = 0.8     // a first-line indent this deep starts a paragraph
const FONT_SIZE_CHANGE_RATIO = 0.1  // a size change above 10% starts a new block
const HEADING_SIZE_RATIO = 1.15     // blocks this much larger than body text can be headings
const HEADING_MAX_LINES = 3
const HEADING_MAX_CHARS = 150
const EDGE_LINES_PER_PAGE = 2       // lines checked at the top and at the bottom of each page
// LaTeX puts page numbers about 11% of the page height from the bottom and running heads about 13% from the top,
// so a 10% band would miss them.
const EDGE_BAND_RATIO = 0.15        // ...and only if they are this close to that edge, as a share of the page height
const REPEATED_EDGE_MIN_PAGES = 3   // an edge line on this many pages is a running header or footer
const ASCENT_EM = 0.8               // a line's box reaches this far above its baseline
const DESCENT_EM = 0.2              // and this far below it
const BOX_ROUNDING_PT = 0.1         // keeps the stored boxes short

const PAGE_NUMBER_PATTERNS = [
  /^\d{1,4}$/,
  /^page \d+( of \d+)?$/i,
  /^\d+ ?(\/|of) ?\d+$/i,
  /^[-–—] ?\d+ ?[-–—]$/,
  /^[ivxlc]{1,7}$/, // front-matter numbering; capitals are more often words, like "I" or "CV"
]
// "2", "2.", "2.1", "IV." or "A." before a heading, which outline titles often leave out or add.
const SECTION_NUMBER = /^(\d+(\.\d+)*\.?|[ivxlcdm]+\.|[a-z]\.)\s*/i
// Bullets as Word, Google Docs and slide tools write them. The \uF0xx ones are Symbol and Wingdings glyphs, which
// pdf.js gives as private-use characters: \uF0B7 •, \uF0A7 ▪, \uF06E ■, \uF076 ❖, \uF0D8 ➢, \uF0FC ✓.
const LIST_MARKER =
  /^([•◦▪‣∙●○■□◆◇►▸➢➤❖✓✔–—*\uF0B7\uF0A7\uF06E\uF076\uF0D8\uF0FC-]|\d{1,2}[.)]|[a-z]\))\s/
const SENTENCE_END = /[.!?:…]["'”’)\]]*$/
const WORD_SPLIT_AT_END = /\p{L}[-\u00AD\u2010]$/u
const HYPHEN_AT_END = /[-\u00AD\u2010]$/

interface Line {
  text: string
  x: number     // smallest x of its runs
  right: number // largest x + width of its runs
  y: number     // baseline of its first run at the line's size, not of a raised mark before it
  size: number  // rounded size that covers the most characters
  page: number  // 1-based
}

interface Block {
  text: string
  size: number
  lineCount: number
  boxes: Box[]
  hinted: boolean // its only line matches an outline title
}

/**
 * A line on a hint's page whose text matches the hint's title becomes a heading of its own, even at body size.
 * Without hints, sections come only from font sizes.
 */
export function buildSections(pages: PageText[], headingHints: HeadingHint[] = []): Section[] {
  const linesByPage = pages.map((page, index) => readLines(page.runs, index + 1))
  const candidates = headerAndFooterCandidates(linesByPage, pages)
  // Left out of the body size: on sparse slides, a long, small footer can have more characters than the body text.
  const otherLines = linesByPage.flat().filter((line) => !candidates.has(line))
  const bodySize = sizeWithMostCharacters(
    (otherLines.length > 0 ? otherLines : linesByPage.flat()).map((line) => ({ size: line.size, chars: line.text.length })),
  )
  // Removed before blocks are built, so a header or page number between two pages can't split a paragraph.
  const keptByPage = removeHeadersAndPageNumbers(linesByPage, candidates, bodySize)
  const lineSpacing = typicalLineSpacing(keptByPage, bodySize)
  const hinted = hintedLines(keptByPage, headingHints)
  const blocks = buildBlocks(keptByPage.flat(), bodySize, lineSpacing, hinted)

  const sections: Section[] = []
  let paragraphCount = 0
  for (const block of blocks) {
    if (!/[\p{L}\p{N}]/u.test(block.text)) continue
    if (block.hinted || isHeading(block, bodySize)) {
      sections.push({ id: `s${sections.length + 1}`, title: block.text, titleBox: block.boxes[0], paragraphs: [] })
      continue
    }
    if (sections.length === 0) sections.push({ id: 's1', title: null, titleBox: null, paragraphs: [] })
    paragraphCount++
    sections[sections.length - 1].paragraphs.push({
      id: `p${paragraphCount}`,
      text: block.text,
      page: block.boxes[0].page,
      boxes: block.boxes,
    })
  }
  return sections
}

// Runs stay in content-stream order: it usually keeps columns together, and sorting would not.
function readLines(runs: TextRun[], page: number): Line[] {
  const groups: TextRun[][] = []
  for (const run of runs) {
    if (!run.text.trim() || run.fontSize <= 0) continue
    const group = groups.at(-1)
    if (group && Math.abs(run.y - group[0].y) <= SAME_LINE_TOLERANCE_EM * Math.max(run.fontSize, group[0].fontSize)) {
      group.push(run)
    } else {
      groups.push([run])
    }
  }
  return groups.map((group) => toLine(group, page))
}

function toLine(runs: TextRun[], page: number): Line {
  let text = runs[0].text
  for (let i = 1; i < runs.length; i++) {
    const previous = runs[i - 1]
    const run = runs[i]
    const gap = run.x - (previous.x + previous.width)
    const wordGap = WORD_GAP_EM * Math.max(run.fontSize, previous.fontSize)
    if (gap > wordGap && !/\s$/.test(text) && !/^\s/.test(run.text)) text += ' '
    text += run.text
  }
  const size = sizeWithMostCharacters(runs.map((run) => ({ size: roundSize(run.fontSize), chars: run.text.length })))
  return {
    text: text.replace(/\s+/g, ' ').trim(),
    x: Math.min(...runs.map((run) => run.x)),
    right: Math.max(...runs.map((run) => run.x + run.width)),
    y: (runs.find((run) => roundSize(run.fontSize) === size) ?? runs[0]).y,
    size,
    page,
  }
}

function roundSize(size: number): number {
  return Math.round(size / FONT_SIZE_STEP_PT) * FONT_SIZE_STEP_PT
}

/** The first size seen wins a tie. */
function sizeWithMostCharacters(counts: { size: number; chars: number }[]): number {
  const charsBySize = new Map<number, number>()
  for (const { size, chars } of counts) charsBySize.set(size, (charsBySize.get(size) ?? 0) + chars)
  let best = 0
  let bestChars = -1
  for (const [size, chars] of charsBySize) {
    if (chars > bestChars) {
      best = size
      bestChars = chars
    }
  }
  return best
}

/** Edge lines that are page numbers or repeat on several pages: running headers and footers, or slide titles. */
function headerAndFooterCandidates(linesByPage: Line[][], pages: PageText[]): Set<Line> {
  const edgesByPage = linesByPage.map((lines, index) => edgeLines(lines, pages[index].bottom, pages[index].top))
  const pagesWithEdgeKey = new Map<string, number>()
  for (const edges of edgesByPage) {
    for (const key of new Set([...edges].map(edgeKey))) pagesWithEdgeKey.set(key, (pagesWithEdgeKey.get(key) ?? 0) + 1)
  }
  const candidates = new Set<Line>()
  for (const line of edgesByPage.flatMap((edges) => [...edges])) {
    const repeated = (pagesWithEdgeKey.get(edgeKey(line)) ?? 0) >= REPEATED_EDGE_MIN_PAGES
    if (isPageNumber(line) || repeated) candidates.add(line)
  }
  return candidates
}

function removeHeadersAndPageNumbers(linesByPage: Line[][], candidates: Set<Line>, bodySize: number): Line[][] {
  return linesByPage.map((lines) =>
    lines.filter((line) => {
      if (!candidates.has(line)) return true
      if (isPageNumber(line)) return false
      // Larger lines stay, so a slide title repeated on every slide survives.
      return line.size > bodySize
    }),
  )
}

function isPageNumber(line: Line): boolean {
  return PAGE_NUMBER_PATTERNS.some((pattern) => pattern.test(line.text))
}

// On a page with few lines, such as a slide, the top and bottom lines are often body text,
// so they only count when they are close to the page's edge.
function edgeLines(lines: Line[], bottom: number, top: number): Set<Line> {
  const band = EDGE_BAND_RATIO * (top - bottom)
  const highestFirst = [...lines].sort((a, b) => b.y - a.y)
  const nearTop = highestFirst.slice(0, EDGE_LINES_PER_PAGE).filter((line) => line.y >= top - band)
  const nearBottom = highestFirst.slice(-EDGE_LINES_PER_PAGE).filter((line) => line.y <= bottom + band)
  return new Set([...nearTop, ...nearBottom])
}

// "Week 9 notes" and "Week 10 notes" share a key.
function edgeKey(line: Line): string {
  return line.text.toLowerCase().replace(/\d+/g, '#')
}

function typicalLineSpacing(linesByPage: Line[][], bodySize: number): number {
  const drops: number[] = []
  for (const lines of linesByPage) {
    for (let i = 1; i < lines.length; i++) {
      const previous = lines[i - 1]
      const line = lines[i]
      const drop = previous.y - line.y
      if (previous.size === bodySize && line.size === bodySize && drop > 0) drops.push(drop)
    }
  }
  if (drops.length === 0) return DEFAULT_LINE_GAP_EM * bodySize
  drops.sort((a, b) => a - b)
  // For an even count, the lower of the two middle values, so paragraph gaps don't pull it up.
  return drops[Math.floor((drops.length - 1) / 2)]
}

/** For each hint, the first line on its page with the same title. */
function hintedLines(linesByPage: Line[][], hints: HeadingHint[]): Set<Line> {
  const hinted = new Set<Line>()
  for (const hint of hints) {
    const title = headingKey(hint.title)
    if (!/\p{L}/u.test(title)) continue
    const line = linesByPage[hint.page - 1]?.find((candidate) => !hinted.has(candidate) && headingKey(candidate.text) === title)
    if (line) hinted.add(line)
  }
  return hinted
}

/** Ignores case, extra spaces and leading section numbers. */
function headingKey(text: string): string {
  return text.trim().replace(SECTION_NUMBER, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function buildBlocks(lines: Line[], bodySize: number, lineSpacing: number, hinted: Set<Line>): Block[] {
  const blocks: Block[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const box = lineBox(line)
    // A hinted line is a block on its own, so it can split the paragraph it sat in.
    const aroundHint = i > 0 && (hinted.has(line) || hinted.has(lines[i - 1]))
    if (i === 0 || aroundHint || startsBlock(line, lines[i - 1], bodySize, lineSpacing)) {
      blocks.push({ text: line.text, size: line.size, lineCount: 1, boxes: [box], hinted: hinted.has(line) })
    } else {
      const block = blocks[blocks.length - 1]
      block.text = joinLines(block.text, line.text)
      block.lineCount++
      if (isFlowBreak(line, lines[i - 1])) block.boxes.push(box)
      else extendBox(block.boxes[block.boxes.length - 1], box)
    }
  }
  return blocks
}

/** A new page, or a line higher than the last one (the next column). */
function isFlowBreak(line: Line, previous: Line): boolean {
  return line.page !== previous.page || line.y > previous.y
}

function lineBox(line: Line): Box {
  return {
    page: line.page,
    left: roundForBox(line.x),
    bottom: roundForBox(line.y - DESCENT_EM * line.size),
    right: roundForBox(line.right),
    top: roundForBox(line.y + ASCENT_EM * line.size),
  }
}

// Divides by the steps per point rather than multiplying by the step: 7444 * 0.1 is 744.4000000000001.
function roundForBox(value: number): number {
  return Math.round(value / BOX_ROUNDING_PT) / (1 / BOX_ROUNDING_PT)
}

function extendBox(box: Box, other: Box): void {
  box.left = Math.min(box.left, other.left)
  box.bottom = Math.min(box.bottom, other.bottom)
  box.right = Math.max(box.right, other.right)
  box.top = Math.max(box.top, other.top)
}

function startsBlock(line: Line, previous: Line, bodySize: number, lineSpacing: number): boolean {
  if (Math.abs(line.size - previous.size) > FONT_SIZE_CHANGE_RATIO * previous.size) return true
  if (LIST_MARKER.test(line.text)) return true
  // Gap and indent mean nothing across a flow break, so a new block starts only after a finished
  // sentence or a heading-size line.
  if (isFlowBreak(line, previous)) {
    return SENTENCE_END.test(previous.text) || previous.size >= HEADING_SIZE_RATIO * bodySize
  }
  if (previous.y - line.y > PARAGRAPH_GAP_RATIO * lineSpacing * (line.size / bodySize)) return true
  // The shorter next line of a centred title starts further right, which isn't a paragraph indent.
  if (line.size >= HEADING_SIZE_RATIO * bodySize) return false
  // Under a list marker, a deeper line is a hanging indent, not a new paragraph.
  return line.x - previous.x > PARAGRAPH_INDENT_EM * line.size && !LIST_MARKER.test(previous.text)
}

function joinLines(text: string, next: string): string {
  if (WORD_SPLIT_AT_END.test(text) && /^\p{Ll}/u.test(next)) return text.slice(0, -1) + next
  if (HYPHEN_AT_END.test(text)) return text + next // "COVID-" + "19"
  return `${text} ${next}`
}

function isHeading(block: Block, bodySize: number): boolean {
  return (
    block.size >= HEADING_SIZE_RATIO * bodySize &&
    block.lineCount <= HEADING_MAX_LINES &&
    block.text.length <= HEADING_MAX_CHARS &&
    /\p{L}/u.test(block.text)
  )
}
