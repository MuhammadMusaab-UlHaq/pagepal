import { describe, expect, it } from 'vitest'
import { buildSections, type HeadingHint, type PageText, type TextRun } from './buildSections.ts'

// Layout used throughout: 12 pt text with 16 pt line spacing and a left margin at x = 72.
function run(
  text: string,
  y: number,
  { x = 72, size = 12, width = text.length * size * 0.5 }: { x?: number; size?: number; width?: number } = {},
): TextRun {
  return { text, x, y, width, fontSize: size }
}

function letterPage(runs: TextRun[]): PageText {
  return { runs, bottom: 0, top: 792 }
}

// A 16:9 slide is 484 × 272 pt.
function slidePage(runs: TextRun[]): PageText {
  return { runs, bottom: 0, top: 272 }
}

/** buildSections on US Letter pages, without the boxes, which only the box tests check. */
function build(pages: TextRun[][], headingHints?: HeadingHint[]) {
  return buildSections(pages.map(letterPage), headingHints).map(({ titleBox: _titleBox, paragraphs, ...section }) => ({
    ...section,
    paragraphs: paragraphs.map(({ boxes: _boxes, ...paragraph }) => paragraph),
  }))
}

function paragraphTexts(sections: { paragraphs: { text: string }[] }[]): string[] {
  return sections.flatMap((section) => section.paragraphs.map((paragraph) => paragraph.text))
}

describe('buildSections', () => {
  it('joins runs on one baseline in stream order, adding a space only at a wide gap', () => {
    const sections = build([
      [
        run('Reading', 700),
        run('with', 700, { x: 118 }),
        run('bold', 700, { x: 146 }),
        run('face', 700, { x: 170 }),
        run('type.', 700, { x: 198 }),
      ],
    ])
    expect(sections).toEqual([
      { id: 's1', title: null, paragraphs: [{ id: 'p1', text: 'Reading with boldface type.', page: 1 }] },
    ])
  })

  it('keeps a superscript in its line', () => {
    const sections = build([
      [
        run('The formula E = mc', 700),
        run('2', 704, { x: 180, size: 7 }),
        run('is famous.', 700, { x: 188 }),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual(['The formula E = mc2 is famous.'])
  })

  it('keeps a paragraph together when a line starts with a raised mark', () => {
    const sections = build([
      [
        run('Carbon dating measures how much', 700),
        run('14', 689, { size: 7 }),
        run('C is left in a sample of', 684, { x: 80 }),
        run('bone or wood.', 668),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual(['Carbon dating measures how much 14C is left in a sample of bone or wood.'])
  })

  it('ignores blank runs and size-0 runs such as pdf.js end-of-line markers', () => {
    const sections = build([
      [
        run('Breaks help', 700),
        run(' ', 700, { x: 138, size: 0, width: 4 }),
        run('', 650, { x: 300, size: 0 }),
        run('   ', 600),
        run('hidden', 500, { size: 0 }),
        run('you focus.', 700, { x: 142 }),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual(['Breaks help you focus.'])
  })

  it('joins lines 16 pt apart into one paragraph with single spaces', () => {
    const sections = build([
      [
        run('Short breaks help you ', 700),
        run('come back to the text', 684),
        run('  with fresh attention.', 668),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual(['Short breaks help you come back to the text with fresh attention.'])
  })

  it('starts a new paragraph after a 28 pt gap', () => {
    const sections = build([
      [
        run('The first paragraph has', 700),
        run('two lines.', 684),
        run('The second one starts', 656),
        run('after a wider gap.', 640),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual([
      'The first paragraph has two lines.',
      'The second one starts after a wider gap.',
    ])
  })

  it('finds one paragraph per real paragraph in double-spaced text', () => {
    const sections = build([
      [
        run('Double-spaced text puts', 700),
        run('a wide gap between all', 668),
        run('of its lines.', 636),
        run('A real paragraph break', 584),
        run('is wider still.', 552),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual([
      'Double-spaced text puts a wide gap between all of its lines.',
      'A real paragraph break is wider still.',
    ])
  })

  it('starts a paragraph at a 1.5 em first-line indent with no extra gap', () => {
    const sections = build([
      [
        run('Each paragraph starts', 700, { x: 90 }),
        run('with an indented line.', 684),
        run('There is no extra gap', 668, { x: 90 }),
        run('between paragraphs.', 652),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual([
      'Each paragraph starts with an indented line.',
      'There is no extra gap between paragraphs.',
    ])
  })

  it('starts a paragraph at each bullet and keeps its hanging indent with it', () => {
    const sections = build([
      [
        run('Two things help:', 716),
        run('•', 700),
        run('short breaks that let', 700, { x: 84 }),
        run('you rest your eyes;', 684, { x: 84 }),
        run('•', 668),
        run('a quiet room.', 668, { x: 84 }),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual([
      'Two things help:',
      '• short breaks that let you rest your eyes;',
      '• a quiet room.',
    ])
  })

  it('starts a paragraph at other common bullets too, so a list is never run together', () => {
    const bullets = ['●', '○', '■', '◆', '►', '➢', '❖', '✓', '', '']
    const sections = build([bullets.map((bullet, i) => run(`${bullet} Item ${i + 1}.`, 700 - i * 16))])
    expect(paragraphTexts(sections)).toEqual(bullets.map((bullet, i) => `${bullet} Item ${i + 1}.`))
  })

  it('does not take a year at the start of a line for a numbered list marker', () => {
    const sections = build([
      [
        run('The library opened its quiet rooms in', 700),
        run('2026. In that year, more students came', 684),
        run('to study there than ever before.', 668),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual([
      'The library opened its quiet rooms in 2026. In that year, more students came to study there than ever before.',
    ])
  })

  it('makes a larger line a section title that owns the paragraphs after it', () => {
    const sections = build([
      [
        run('Introduction', 730, { size: 18 }),
        run('Reading on a screen is hard', 700),
        run('for many students.', 684),
        run('Breaks can help.', 656),
        run('Method', 610, { size: 18 }),
        run('We asked ten students to read.', 580),
      ],
    ])
    expect(sections).toEqual([
      {
        id: 's1',
        title: 'Introduction',
        paragraphs: [
          { id: 'p1', text: 'Reading on a screen is hard for many students.', page: 1 },
          { id: 'p2', text: 'Breaks can help.', page: 1 },
        ],
      },
      {
        id: 's2',
        title: 'Method',
        paragraphs: [{ id: 'p3', text: 'We asked ten students to read.', page: 1 }],
      },
    ])
  })

  it('puts text before the first heading, or in a document without headings, in an untitled section', () => {
    const withHeading = build([
      [
        run('A short note before any heading.', 700),
        run('Background', 660, { size: 18 }),
        run('The first section starts here.', 630),
      ],
    ])
    expect(withHeading).toEqual([
      { id: 's1', title: null, paragraphs: [{ id: 'p1', text: 'A short note before any heading.', page: 1 }] },
      { id: 's2', title: 'Background', paragraphs: [{ id: 'p2', text: 'The first section starts here.', page: 1 }] },
    ])

    const noHeadings = build([[run('A page of plain text.', 700)], [run('And a second page.', 700)]])
    expect(noHeadings).toEqual([
      {
        id: 's1',
        title: null,
        paragraphs: [
          { id: 'p1', text: 'A page of plain text.', page: 1 },
          { id: 'p2', text: 'And a second page.', page: 2 },
        ],
      },
    ])
  })

  it('joins two heading-size lines into one title but keeps a 4-line large block as a paragraph', () => {
    const sections = build([
      [
        run('Reading With Focus', 730, { size: 18 }),
        run('and Fewer Distractions', 708, { size: 18 }),
        run('This body text is the most common size in the document,', 678),
        run('so it sets the body size.', 662),
        run('One', 630, { size: 18 }),
        run('Two', 608, { size: 18 }),
        run('Three', 586, { size: 18 }),
        run('Four', 564, { size: 18 }),
      ],
    ])
    expect(sections).toEqual([
      {
        id: 's1',
        title: 'Reading With Focus and Fewer Distractions',
        paragraphs: [
          { id: 'p1', text: 'This body text is the most common size in the document, so it sets the body size.', page: 1 },
          { id: 'p2', text: 'One Two Three Four', page: 1 },
        ],
      },
    ])
  })

  it('joins the lines of a centred title into one heading, though the shorter line starts further right', () => {
    const sections = build([
      [
        run('Keeping Your Place: Attention Lapses During Solo', 708, { x: 90, size: 20 }),
        run('Reading', 684, { x: 270, size: 20 }),
        run('Students who study alone often know what they', 640),
        run('need to read but struggle to stay with it.', 624),
      ],
    ])
    expect(sections).toEqual([
      {
        id: 's1',
        title: 'Keeping Your Place: Attention Lapses During Solo Reading',
        paragraphs: [
          {
            id: 'p1',
            text: 'Students who study alone often know what they need to read but struggle to stay with it.',
            page: 1,
          },
        ],
      },
    ])
  })

  it('keeps a heading-size line longer than 150 characters as a paragraph', () => {
    const lead =
      'Students who took a short break every twenty minutes remembered more of what they had read, and most of them said the text felt easier to follow afterwards.'
    expect(lead.length).toBeGreaterThan(150)
    const sections = build([
      [
        run(lead, 720, { size: 18 }),
        run('In this study, forty students read the same chapter twice,', 680),
        run('once straight through and once with a short break every', 664),
        run('twenty minutes, then answered ten questions about it.', 648),
      ],
    ])
    expect(sections).toEqual([
      {
        id: 's1',
        title: null,
        paragraphs: [
          { id: 'p1', text: lead, page: 1 },
          {
            id: 'p2',
            text: 'In this study, forty students read the same chapter twice, once straight through and once with a short break every twenty minutes, then answered ten questions about it.',
            page: 1,
          },
        ],
      },
    ])
  })

  it('continues a sentence across a page break, keeps the start page and rejoins "concen-" + "tration"', () => {
    const sections = build([
      [
        run('Short breaks help you come back with fresh', 700),
        run('attention, and that makes concen-', 684),
        run('1', 40, { x: 300, size: 10 }),
      ],
      [
        // Mirrored margins: this page's text starts further right.
        run('tration easier after a pause.', 700, { x: 90 }),
        run('A new paragraph starts here.', 672, { x: 90 }),
        run('2', 40, { x: 300, size: 10 }),
      ],
    ])
    expect(paragraphTexts(sections)).toEqual([
      'Short breaks help you come back with fresh attention, and that makes concentration easier after a pause.',
      'A new paragraph starts here.',
    ])
    expect(sections[0].paragraphs.map((paragraph) => paragraph.page)).toEqual([1, 2])
  })

  it('starts a new paragraph on the next page when a page ends with a full stop', () => {
    const sections = build([
      [run('The first page ends with', 700), run('a full stop.', 684)],
      [run('So the next page starts', 700), run('a new paragraph.', 684)],
    ])
    expect(sections[0].paragraphs).toEqual([
      { id: 'p1', text: 'The first page ends with a full stop.', page: 1 },
      { id: 'p2', text: 'So the next page starts a new paragraph.', page: 2 },
    ])
  })

  it('continues a paragraph in the next column unless the column ends with a full stop', () => {
    const carriedOn = build([
      [
        run('The left column ends in the', 132),
        run('middle of a sentence that', 116),
        run('carries on in the next column.', 700, { x: 320 }),
      ],
    ])
    expect(paragraphTexts(carriedOn)).toEqual([
      'The left column ends in the middle of a sentence that carries on in the next column.',
    ])

    const ended = build([
      [
        run('The left column ends with', 132),
        run('a full stop.', 116),
        run('The next column starts a new one.', 700, { x: 320 }),
      ],
    ])
    expect(paragraphTexts(ended)).toEqual(['The left column ends with a full stop.', 'The next column starts a new one.'])
  })

  it('keeps titles on consecutive slides apart when a slide has only its title', () => {
    const sections = build([
      [
        run('Attention', 730, { size: 20 }),
        run('Reading a colour word can get in the way of naming its ink colour.', 700),
      ],
      [run('Example: the Stroop Task', 420, { size: 20 })],
      [
        run('Results', 730, { size: 20 }),
        run('People were slower when the word and the ink did not match.', 700),
      ],
    ])
    expect(sections).toEqual([
      {
        id: 's1',
        title: 'Attention',
        paragraphs: [{ id: 'p1', text: 'Reading a colour word can get in the way of naming its ink colour.', page: 1 }],
      },
      { id: 's2', title: 'Example: the Stroop Task', paragraphs: [] },
      {
        id: 's3',
        title: 'Results',
        paragraphs: [{ id: 'p2', text: 'People were slower when the word and the ink did not match.', page: 3 }],
      },
    ])
  })

  it('keeps the hyphen in "COVID-" + "19", with no space', () => {
    const sections = build([
      [run('Lockdowns during COVID-', 700), run('19 changed how students study.', 684)],
    ])
    expect(paragraphTexts(sections)).toEqual(['Lockdowns during COVID-19 changed how students study.'])
  })

  it('drops page numbers and running headers, but keeps repeated titles and headers on only 2 pages', () => {
    const numbered = build([
      [run('First page.', 700), run('12', 40, { x: 300, size: 10 })],
      [run('Second page.', 700), run('Page 3 of 9', 40, { x: 280, size: 10 })],
      [run('Third page.', 700), run('- 4 -', 40, { x: 290, size: 10 })],
      [run('iv', 760, { x: 300, size: 10 }), run('Fourth page.', 700)],
    ])
    expect(paragraphTexts(numbered)).toEqual(['First page.', 'Second page.', 'Third page.', 'Fourth page.'])

    const notesPage = (week: number, text: string) => [
      run(`Week ${week} notes`, 770, { size: 9 }),
      run('Key Ideas', 730, { size: 20 }),
      run(text, 700),
    ]
    const pages = [
      notesPage(1, 'Breaks help you focus on the text.'),
      notesPage(2, 'Short sessions work well for most people.'),
      notesPage(3, 'Quizzes help you remember what you read.'),
    ]
    const threePages = build(pages)
    expect(threePages.map((section) => section.title)).toEqual(['Key Ideas', 'Key Ideas', 'Key Ideas'])
    expect(paragraphTexts(threePages)).toEqual([
      'Breaks help you focus on the text.',
      'Short sessions work well for most people.',
      'Quizzes help you remember what you read.',
    ])

    const twoPages = build(pages.slice(0, 2))
    expect(paragraphTexts(twoPages)).toEqual([
      'Week 1 notes',
      'Breaks help you focus on the text.',
      'Week 2 notes',
      'Short sessions work well for most people.',
    ])
  })

  it('drops "3/9" and "3 of 9" page numbers', () => {
    const sections = build([
      [run('First page.', 700), run('3/9', 40, { x: 300, size: 10 })],
      [run('Second page.', 700), run('4 of 9', 40, { x: 300, size: 10 })],
    ])
    expect(paragraphTexts(sections)).toEqual(['First page.', 'Second page.'])
  })

  it('keeps footnote-size text as its own paragraph and drops a block that is only a bullet', () => {
    const sections = build([
      [
        run('Most students read better', 700),
        run('with short breaks.', 684),
        run('•', 640),
        run('1 From a class survey.', 626, { size: 9 }),
      ],
    ])
    expect(sections).toEqual([
      {
        id: 's1',
        title: null,
        paragraphs: [
          { id: 'p1', text: 'Most students read better with short breaks.', page: 1 },
          { id: 'p2', text: '1 From a class survey.', page: 1 },
        ],
      },
    ])
  })

  it('returns no sections for empty input', () => {
    expect(build([])).toEqual([])
    expect(build([[], []])).toEqual([])
  })

  it('keeps a bullet repeated on three slide-build pages, where every line is a top or bottom line', () => {
    const title = run('Taking Breaks', 236, { size: 20 })
    const first = run('• Short breaks help you focus.', 200)
    const second = run('• Stand up and stretch.', 180)
    const third = run('• Then read the next page.', 160)
    const sections = buildSections([
      slidePage([title, first]),
      slidePage([title, first, second]),
      slidePage([title, first, second, third]),
    ])
    expect(sections.map((section) => section.title)).toEqual(['Taking Breaks', 'Taking Breaks', 'Taking Breaks'])
    expect(paragraphTexts(sections)).toEqual([
      '• Short breaks help you focus.',
      '• Short breaks help you focus.',
      '• Stand up and stretch.',
      '• Short breaks help you focus.',
      '• Stand up and stretch.',
      '• Then read the next page.',
    ])
  })

  it('drops a footer and slide number in the bottom band of slides', () => {
    const slide = (number: number, bullet: string) =>
      slidePage([
        run('Taking Breaks', 236, { size: 20 }),
        run(bullet, 200),
        run('HCI lecture 9', 24, { size: 9 }),
        run(String(number), 12, { x: 440, size: 9 }),
      ])
    const sections = buildSections([
      slide(1, '• Short breaks help you focus.'),
      slide(2, '• Stand up and stretch.'),
      slide(3, '• Then read the next page.'),
    ])
    expect(paragraphTexts(sections)).toEqual([
      '• Short breaks help you focus.',
      '• Stand up and stretch.',
      '• Then read the next page.',
    ])
  })

  it('keeps the bullets on sparse slides as paragraphs when a long, small footer has more characters', () => {
    const slide = (number: number, bullets: string[]) =>
      slidePage([
        ...bullets.map((bullet, index) => run(bullet, 180 - 20 * index, { size: 11 })),
        run(`A. Lee (Univ.) · Reading on Screens · 4 Dec 2026 · ${number} / 20`, 12, { size: 6 }),
      ])
    const sections = buildSections([
      slide(1, ['• Take a short break.']),
      slide(2, ['• Stand up and stretch.', '• Drink some water.']),
      slide(3, ['• Then read on.']),
    ])
    expect(sections.map((section) => section.title)).toEqual([null])
    expect(paragraphTexts(sections)).toEqual([
      '• Take a short break.',
      '• Stand up and stretch.',
      '• Drink some water.',
      '• Then read on.',
    ])
  })

  it('measures the edge bands from the page bounds, so a page from y = 400 to 1192 still loses its page number', () => {
    const page = (number: number, text: string): PageText => ({
      runs: [run(text, 700), run(String(number), 450, { x: 300, size: 10 })],
      bottom: 400,
      top: 1192,
    })
    const sections = buildSections([page(1, 'First page.'), page(2, 'Second page.')])
    expect(paragraphTexts(sections)).toEqual(['First page.', 'Second page.'])
  })

  it('gives a two-line paragraph one box around both lines', () => {
    const sections = buildSections([letterPage([run('Short breaks help you', 700), run('come back to the text.', 684)])])
    expect(sections[0].paragraphs[0].boxes).toEqual([{ page: 1, left: 72, bottom: 681.6, right: 204, top: 709.6 }])
  })

  it('gives a paragraph that goes on in the next column one box per column', () => {
    const sections = buildSections([
      letterPage([
        run('The left column ends in the', 132),
        run('middle of a sentence that', 116),
        run('carries on in the next column.', 700, { x: 320 }),
      ]),
    ])
    expect(sections[0].paragraphs[0].boxes).toEqual([
      { page: 1, left: 72, bottom: 113.6, right: 234, top: 141.6 },
      { page: 1, left: 320, bottom: 697.6, right: 500, top: 709.6 },
    ])
  })

  it('gives a paragraph that goes on over a page break one box on each page', () => {
    const sections = buildSections([
      letterPage([run('Short breaks help you come back', 700), run('with fresh attention and', 684)]),
      letterPage([run('read on more easily.', 700, { x: 90 })]),
    ])
    expect(sections[0].paragraphs).toHaveLength(1)
    expect(sections[0].paragraphs[0].boxes).toEqual([
      { page: 1, left: 72, bottom: 681.6, right: 258, top: 709.6 },
      { page: 2, left: 90, bottom: 697.6, right: 210, top: 709.6 },
    ])
  })

  it('gives a section title the box of its heading, and the untitled first section none', () => {
    const sections = buildSections([
      letterPage([
        run('A short note before any heading.', 760),
        run('Introduction', 730, { size: 18 }),
        run('Reading on a screen is hard.', 700),
      ]),
    ])
    expect(sections.map((section) => section.titleBox)).toEqual([
      null,
      { page: 1, left: 72, bottom: 726.4, right: 180, top: 744.4 },
    ])
  })
})

describe('buildSections with outline titles as heading hints', () => {
  // A body-size "Method" heading with no extra space around it: without a hint it is part of a paragraph.
  const page = [
    run('Students read a chapter on a laptop', 700),
    run('while a buddy sat with them.', 684),
    run('Method', 668),
    run('We asked ten students to read', 652),
    run('for an hour each.', 636),
  ]

  it('makes the line matching an outline title a heading, splitting the paragraph it sat in', () => {
    expect(paragraphTexts(build([page]))).toEqual([
      'Students read a chapter on a laptop while a buddy sat with them. Method We asked ten students to read for an hour each.',
    ])
    expect(build([page], [{ title: 'Method', page: 1 }])).toEqual([
      { id: 's1', title: null, paragraphs: [{ id: 'p1', text: 'Students read a chapter on a laptop while a buddy sat with them.', page: 1 }] },
      { id: 's2', title: 'Method', paragraphs: [{ id: 'p2', text: 'We asked ten students to read for an hour each.', page: 1 }] },
    ])
  })

  it('ignores case, extra spaces and section numbering on either side', () => {
    const numbered = [run('Students read a chapter.', 700), run('2.1 Method', 684), run('We asked ten students.', 668)]
    for (const title of ['Method', '  2.1   METHOD ', '2. method', 'IV. Method', 'B. Method']) {
      const sections = build([numbered], [{ title, page: 1 }])
      expect(sections.map((section) => section.title), title).toEqual([null, '2.1 Method'])
    }
  })

  it("doesn't match a title on another page, part of a line, or a title with no letters", () => {
    const hints: HeadingHint[] = [
      { title: 'Method', page: 2 },
      { title: 'Students read', page: 1 },
      { title: '2.1', page: 1 },
      { title: 'Results', page: 9 },
    ]
    expect(build([page], hints)).toEqual(build([page]))
  })

  it('leaves a heading that font size already found as it was', () => {
    const pages = [[run('Introduction', 730, { size: 18 }), run('Reading on a screen is hard.', 700)]]
    expect(build(pages, [{ title: 'Introduction', page: 1 }])).toEqual(build(pages))
  })

  it('keeps two outline titles in a row as two headings, where size alone would join them', () => {
    const pages = [
      [
        run('2 Background', 700, { size: 15 }),
        run('2.1 Rereading as a signal', 680, { size: 15 }),
        run('Rereading is a normal part of studying', 650),
        run('difficult material.', 634),
      ],
    ]
    expect(build(pages).map((section) => section.title)).toEqual(['2 Background 2.1 Rereading as a signal'])
    const hints = [
      { title: '2 Background', page: 1 },
      { title: '2.1 Rereading as a signal', page: 1 },
    ]
    expect(build(pages, hints)).toEqual([
      { id: 's1', title: '2 Background', paragraphs: [] },
      {
        id: 's2',
        title: '2.1 Rereading as a signal',
        paragraphs: [{ id: 'p1', text: 'Rereading is a normal part of studying difficult material.', page: 1 }],
      },
    ])
  })

  it('makes only the first matching line on the page a heading for each title', () => {
    const repeated = [run('Summary', 700), run('The study found little.', 684), run('Summary', 668), run('It ends here.', 652)]
    const sections = build([repeated], [{ title: 'Summary', page: 1 }])
    expect(sections.map((section) => section.title)).toEqual(['Summary'])
    expect(paragraphTexts(sections)).toEqual(['The study found little. Summary It ends here.'])
  })
})
