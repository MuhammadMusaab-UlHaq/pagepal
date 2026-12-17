import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { bookPath, unpackBook } from './epub.ts'

describe('EPUB resources', () => {
  it('resolves relative paths and escaped names inside the book', () => {
    expect(bookPath('OPS/chapters/1.xhtml', '../images/blue%20hour.jpg#cover')).toBe(
      'OPS/images/blue hour.jpg',
    )
    expect(bookPath('OPS/book.opf', 'c1.xhtml')).toBe('OPS/c1.xhtml')
  })

  it('skips network and executable references', () => {
    for (const value of [
      'https://example.org/book',
      '//example.org/image',
      'data:text/html,hi',
      'javascript:test()',
      '',
    ]) {
      expect(bookPath('book.opf', value)).toBe('')
    }
  })

  it('checks the book type and omits unused media', () => {
    expect(() => unpackBook(zipSync({ mimetype: strToU8('application/zip') }))).toThrow()
    const files = unpackBook(
      zipSync({ mimetype: strToU8('application/epub+zip'), 'voice.mp3': new Uint8Array(5) }),
    )
    expect(files['voice.mp3']).toBeUndefined()
  })
})
