import { describe, expect, it } from 'vitest'
import { readerParagraphPath, routeFromPath } from './router.ts'

describe('reader passage routes', () => {
  it('creates and parses a reader link with a paragraph query', () => {
    const path = readerParagraphPath('doc 1', 'p2')
    expect(path).toBe('/read/doc%201?paragraph=p2')
    expect(routeFromPath(path)).toEqual({ name: 'reader', docId: 'doc 1', paragraphId: 'p2' })
  })

  it('ignores malformed or ambiguous paragraph query values', () => {
    expect(routeFromPath('/read/doc?paragraph=%3Cscript%3E')).toEqual({
      name: 'reader',
      docId: 'doc',
      paragraphId: null,
    })
    expect(routeFromPath('/read/doc?paragraph=p1&paragraph=p2')).toEqual({
      name: 'reader',
      docId: 'doc',
      paragraphId: null,
    })
  })
})
