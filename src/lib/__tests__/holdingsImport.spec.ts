import { describe, it, expect } from 'vitest'
import { parseTable, parseAmount } from '../holdingsImport'

describe('parseTable', () => {
  it('reads tab-separated and comma-separated text to the same rows', () => {
    const tsv = 'Tranche\tName\tValue\nBond\tGilt A\t100\n'
    const csv = 'Tranche,Name,Value\nBond,Gilt A,100\n'
    expect(parseTable(tsv)).toEqual(parseTable(csv))
    expect(parseTable(csv)).toEqual([['Tranche', 'Name', 'Value'], ['Bond', 'Gilt A', '100']])
  })

  it('keeps commas inside quoted cells', () => {
    expect(parseTable('Equity,"Acme, PBC",1\n')).toEqual([['Equity', 'Acme, PBC', '1']])
  })

  it('ignores repeated byte-order marks at the start', () => {
    expect(parseTable('\uFEFF\uFEFFA,B\n')).toEqual([['A', 'B']])
  })

  it('drops a trailing blank line and keeps blank cells', () => {
    expect(parseTable('A,,C\n\n')).toEqual([['A', '', 'C']])
  })
})

describe('parseAmount', () => {
  it('reads currency signs, thousands separators and padding', () => {
    expect(parseAmount('"£1,234.50"'.replace(/"/g, ''))).toBe(1234.5)
    expect(parseAmount(' £ 30,525.17 ')).toBe(30525.17)
  })

  it('reads brackets as negative and a dash as zero', () => {
    expect(parseAmount('(1,000.00)')).toBe(-1000)
    expect(parseAmount(' £ -   ')).toBe(0)
  })

  it('returns null for text that is not an amount', () => {
    expect(parseAmount('PENDING')).toBeNull()
    expect(parseAmount('')).toBeNull()
  })
})
