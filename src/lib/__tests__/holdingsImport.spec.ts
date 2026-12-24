import { describe, it, expect } from 'vitest'
import { parseTable, parseAmount, extractHoldings, groupTranches, describeHoldings, applyHoldingsImport, holdingsToCsv, EXAMPLE_HOLDINGS_CSV } from '../holdingsImport'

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


const map = { tranche: 0, name: 1, value: 2 }

describe('extractHoldings', () => {
  it('reads columns by the mapping, not by position', () => {
    const rows = [['x', '10', 'Bond', 'Gilt A']]
    const r = extractHoldings(rows, { tranche: 2, name: 3, value: 1 })
    expect(r.holdings).toEqual([{ tranche: 'Bond', name: 'Gilt A', value: 10 }])
  })

  it('skips rows with no tranche or no value, and starts at firstRow', () => {
    const rows = [
      ['Tranche', 'Name', 'Value'],
      ['', 'THEME HEADER', ''],
      ['Bond', 'Gilt A', ''],
      ['', 'Orphan', '5'],
      ['Bond', 'Gilt B', '100'],
    ]
    const r = extractHoldings(rows, map, 1)
    expect(r.holdings).toEqual([{ tranche: 'Bond', name: 'Gilt B', value: 100 }])
    expect(r.errors).toEqual([])
  })

  it('reports an unreadable or negative value by line without the row contents', () => {
    const rows = [['Bond', 'Gilt A', 'PENDING'], ['Gold', 'Bar', '(5)']]
    const r = extractHoldings(rows, map)
    expect(r.errors).toEqual([
      { line: 1, reason: 'value is not a number' },
      { line: 2, reason: 'value is negative' },
    ])
    expect(JSON.stringify(r.errors)).not.toMatch(/Gilt|Bar|PENDING/)
  })
})

describe('groupTranches', () => {
  const holdings = [
    { tranche: 'Bond', name: 'Gilt A', value: 100 },
    { tranche: 'Gold', name: 'Bar', value: 100 },
    { tranche: 'Bond', name: 'Gilt B', value: 200 },
    { tranche: 'Gold', name: 'Unheld', value: 0 },
  ]

  it('sums holdings by tranche, in first-seen order, dropping unheld ones', () => {
    const g = groupTranches(holdings)
    expect(g.tranches.map(t => [t.name, t.value])).toEqual([['Bond', 300], ['Gold', 100]])
    expect(g.total).toBe(400)
  })

  it('gives shares that total 1', () => {
    const g = groupTranches(holdings)
    expect(g.tranches.map(t => t.share)).toEqual([0.75, 0.25])
    expect(g.tranches.reduce((a, t) => a + t.share, 0)).toBeCloseTo(1)
  })

  it('handles nothing held', () => {
    expect(groupTranches([])).toEqual({ tranches: [], total: 0 })
  })
})

describe('describeHoldings', () => {
  it('lists held holdings by name under their tranche, with no values', () => {
    const text = describeHoldings([
      { tranche: 'Bond', name: 'Gilt A', value: 100 },
      { tranche: 'Gold', name: 'Bar', value: 50 },
      { tranche: 'Bond', name: 'Gilt B', value: 200 },
      { tranche: 'Gold', name: 'Unheld', value: 0 },
    ])
    expect(text).toBe('Bond: Gilt A, Gilt B\nGold: Bar')
  })
})

import type { FinancialItem, InvestmentItem } from '../../types'

describe('applyHoldingsImport', () => {
  const holdings = [
    { tranche: 'Bond', name: 'Gilt A', value: 100 },
    { tranche: 'Gold', name: 'Bar', value: 300 },
  ]
  const opts = { wrapper: 'ISA', start: '2027-01', annualGrowthRate: 0.04 }

  it('creates a new investment named for the wrapper', () => {
    const out = applyHoldingsImport([], holdings, opts)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      type: 'investment', name: 'ISA', start: '2027-01', startValue: 400, annualGrowthRate: 0.04,
      description: 'Bond: Gilt A\nGold: Bar',
      tranches: [{ name: 'Bond', value: 100, share: 0.25 }, { name: 'Gold', value: 300, share: 0.75 }],
    })
  })

  it('updates value, tranches and description of the same-named investment and keeps its settings', () => {
    const existing: InvestmentItem = {
      type: 'investment', name: 'ISA', description: 'old', start: '2026-06', startValue: 1,
      annualGrowthRate: 0.07, monthlyContribution: 50, contributionStart: '2027-02',
      drawdownStart: '2031-01', monthlyDrawdown: 900, drawdownGrowthRate: 0.02,
    }
    const other: FinancialItem = { type: 'asset', name: 'House', description: '', start: '2026-01', startValue: 5, annualGrowthRate: 0.03 }
    const out = applyHoldingsImport([other, existing], holdings, opts)
    expect(out).toHaveLength(2)
    expect(out[0]).toBe(other)
    expect(out[1]).toMatchObject({
      name: 'ISA', startValue: 400, start: '2026-06', annualGrowthRate: 0.07,
      monthlyContribution: 50, contributionStart: '2027-02', drawdownStart: '2031-01',
      monthlyDrawdown: 900, drawdownGrowthRate: 0.02, description: 'Bond: Gilt A\nGold: Bar',
    })
    expect((out[1] as InvestmentItem).tranches).toHaveLength(2)
  })

  it('does not touch a non-investment item of the same name', () => {
    const asset: FinancialItem = { type: 'asset', name: 'ISA', description: '', start: '2026-01', startValue: 5, annualGrowthRate: 0.03 }
    const out = applyHoldingsImport([asset], holdings, opts)
    expect(out).toHaveLength(2)
    expect(out[0]).toBe(asset)
  })

  it('survives a plan JSON round trip with its tranches', () => {
    const out = applyHoldingsImport([], holdings, opts)
    expect(JSON.parse(JSON.stringify(out))).toEqual(out)
  })
})


describe('holdingsToCsv', () => {
  const holdings = [
    { tranche: 'UK', name: 'BP', value: 1000 },
    { tranche: 'US', name: 'Acme, Inc "A"', value: 2500.5 },
    { tranche: 'UK', name: 'Unheld', value: 0 },
  ]

  it('writes Tranche, Name, Value rows with quoting, holdings kept under their tranche', () => {
    const [item] = applyHoldingsImport([], holdings, { wrapper: 'ISA', start: '2027-01', annualGrowthRate: 0.04 }) as InvestmentItem[]
    expect(holdingsToCsv(item)).toBe(
      'Tranche,Name,Value\nUK,BP,1000\nUS,"Acme, Inc ""A""",2500.5\n',
    )
  })

  it('round trips: export then import gives the same item', () => {
    const opts = { wrapper: 'ISA', start: '2027-01', annualGrowthRate: 0.04 }
    const [item] = applyHoldingsImport([], holdings, opts) as InvestmentItem[]
    const rows = parseTable(holdingsToCsv(item))
    const again = extractHoldings(rows, { tranche: 0, name: 1, value: 2 }, 1)
    expect(again.errors).toEqual([])
    expect(applyHoldingsImport([], again.holdings, opts)).toEqual([item])
  })

  it('has an example that imports cleanly into four tranches', () => {
    const r = extractHoldings(parseTable(EXAMPLE_HOLDINGS_CSV), { tranche: 0, name: 1, value: 2 }, 1)
    expect(r.errors).toEqual([])
    expect(groupTranches(r.holdings).tranches.map(t => t.name)).toEqual(['UK', 'US', 'Passive', 'Active'])
  })
})
