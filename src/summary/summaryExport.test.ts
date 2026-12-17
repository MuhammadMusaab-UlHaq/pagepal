import { describe, expect, it } from 'vitest'
import { csvCell } from './summaryExport.ts'

describe('csvCell', () => {
  it('quotes cells and neutralizes spreadsheet formulas after whitespace', () => {
    expect(csvCell('=1+1')).toBe(`"'=1+1"`)
    expect(csvCell('  @SUM(A1:A2)')).toBe(`"'  @SUM(A1:A2)"`)
    expect(csvCell('normal, "quoted" text')).toBe(`"normal, ""quoted"" text"`)
    expect(csvCell(null)).toBe('""')
  })
})
