import { describe, expect, it } from 'vitest'
import type { PdfLocation } from '../types.ts'
import { placeToReturnTo, type Place, type ViewSwitch } from './viewSwitch.ts'

function pdf(pageNumber: number, top: number, zoom: PdfLocation['zoom'] = 'page-width'): Place {
  return { view: 'pdf', location: { pageNumber, left: -12, top, zoom } }
}

function text(paragraphId: string): Place {
  return { view: 'text', paragraphId }
}

describe('placeToReturnTo', () => {
  it('is null before the first switch', () => {
    expect(placeToReturnTo(null, pdf(2, 500))).toBeNull()
  })

  it('returns to where the switch came from before the new view has reported a place', () => {
    expect(placeToReturnTo({ from: text('p7'), landed: null }, pdf(2, 500))).toEqual(text('p7'))
  })

  it('returns to the paragraph Text view was on while the PDF view is still where the switch landed', () => {
    const fromText: ViewSwitch = { from: text('p7'), landed: pdf(2, 500) }
    expect(placeToReturnTo(fromText, pdf(2, 500))).toEqual(text('p7'))
  })

  it('works the paragraph out afresh once the student has moved in the PDF view', () => {
    const fromText: ViewSwitch = { from: text('p7'), landed: pdf(2, 500) }
    expect(placeToReturnTo(fromText, pdf(2, 480))).toBeNull()
    expect(placeToReturnTo(fromText, pdf(3, 500))).toBeNull()
    expect(placeToReturnTo(fromText, { view: 'pdf', location: { pageNumber: 2, left: 40, top: 500, zoom: 'page-width' } })).toBeNull()
  })

  it('doesn’t count a point or two of rounding as moving', () => {
    const fromText: ViewSwitch = { from: text('p7'), landed: pdf(2, 500) }
    expect(placeToReturnTo(fromText, pdf(2, 502))).toEqual(text('p7'))
  })

  it('doesn’t count zooming as moving, even when it re-centres the page', () => {
    const fromText: ViewSwitch = { from: text('p7'), landed: pdf(2, 500) }
    expect(placeToReturnTo(fromText, pdf(2, 500, 1.5))).toEqual(text('p7'))
    expect(placeToReturnTo(fromText, { view: 'pdf', location: { pageNumber: 2, left: -40, top: 501, zoom: 0.8 } })).toEqual(text('p7'))
  })

  it('returns to the PDF place it came from while Text view is still on the paragraph it landed on', () => {
    const fromPdf: ViewSwitch = { from: pdf(4, 120), landed: text('p12') }
    expect(placeToReturnTo(fromPdf, text('p12'))).toEqual(pdf(4, 120))
    expect(placeToReturnTo(fromPdf, text('p13'))).toBeNull()
  })
})
