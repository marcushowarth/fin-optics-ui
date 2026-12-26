import { describe, it, expect } from 'vitest'
import { breakdownSeries, breakdownLevels } from '../breakdown'
import type { FinancialItem, ItemGroup } from '../../types'

const item = (id: string, name: string, groupId?: string) => ({
  type: 'investment', id, name, description: '', start: '2026-01', startValue: 1, annualGrowthRate: 0,
  ...(groupId ? { groupId } : {}),
}) as FinancialItem

const months = ['2026-01', '2026-02']

describe('breakdownSeries', () => {
  it('at the items level gives one series per item with data, in item order, named by the item', () => {
    const items = [item('a', 'Alpha'), item('b', 'Beta'), item('c', 'Gamma')]
    const byItem = { b: { '2026-01': 2, '2026-02': 3 }, a: { '2026-01': 1, '2026-02': 1 } }
    expect(breakdownSeries([], items, byItem, months, 0)).toEqual([
      { name: 'Alpha', data: [1, 1] },
      { name: 'Beta', data: [2, 3] },
    ])
  })

  const groups: ItemGroup[] = [
    { id: 'r', name: 'Retirement' },
    { id: 'isa', name: 'ISA', parentId: 'r' },
    { id: 'sipp', name: 'SIPP', parentId: 'r' },
    { id: 'h', name: 'House' },
  ]
  const items = [
    item('a', 'ISA UK', 'isa'),
    item('b', 'ISA US', 'isa'),
    item('c', 'SIPP All', 'sipp'),
    item('d', 'Pot', 'r'),
    item('e', 'Flat', 'h'),
    item('f', 'Cash'),
  ]
  const v = (x: number, y: number) => ({ '2026-01': x, '2026-02': y })
  const byItem = { a: v(1, 2), b: v(10, 20), c: v(100, 200), d: v(1000, 2000), e: v(5, 5), f: v(7, 7) }

  it('at level 1 gives one series per top-level group, summing everything beneath it', () => {
    const out = breakdownSeries(groups, items, byItem, months, 1)
    expect(out.find(s => s.name === 'Retirement')?.data).toEqual([1111, 2222])
    expect(out.find(s => s.name === 'House')?.data).toEqual([5, 5])
  })

  it('at level 2 splits a top-level group into its subgroups; items directly in it keep their own series', () => {
    const out = breakdownSeries(groups, items, byItem, months, 2)
    expect(out.map(s => s.name)).toEqual(['ISA', 'SIPP', 'Pot', 'Flat', 'Cash'])
    expect(out[0].data).toEqual([11, 22])
    expect(out[1].data).toEqual([100, 200])
  })

  it('keeps an ungrouped item as its own series at every level', () => {
    for (const level of [0, 1, 2, 3]) {
      expect(breakdownSeries(groups, items, byItem, months, level).find(s => s.name === 'Cash')?.data).toEqual([7, 7])
    }
  })

  it('adds up to the same total at every level', () => {
    const total = (level: number) => breakdownSeries(groups, items, byItem, months, level)
      .reduce((sum, s) => sum + s.data.reduce<number>((a, x) => a + (x ?? 0), 0), 0)
    expect(total(0)).toBe(total(1))
    expect(total(1)).toBe(total(2))
    expect(total(2)).toBe(total(3))
  })

  it('leaves a month null when nothing beneath has a value for it', () => {
    const sparse = { a: { '2026-02': 4 }, b: { '2026-02': 6 } }
    const out = breakdownSeries(groups, items, sparse, months, 1)
    expect(out.find(s => s.name === 'Retirement')?.data).toEqual([null, 10])
  })

  it('makes no series for a group whose items have no data', () => {
    const out = breakdownSeries(groups, items, { e: v(5, 5) }, months, 1)
    expect(out.map(s => s.name)).toEqual(['House'])
  })
})

describe('breakdownLevels', () => {
  const g: ItemGroup[] = [
    { id: 'r', name: 'R' }, { id: 'i', name: 'I', parentId: 'r' }, { id: 'e', name: 'Empty', parentId: 'i' },
  ]
  it('is 0 with no groups, else the deepest level that holds an item', () => {
    expect(breakdownLevels([], [item('a', 'A')])).toBe(0)
    expect(breakdownLevels(g, [item('a', 'A', 'r')])).toBe(1)
    expect(breakdownLevels(g, [item('a', 'A', 'r'), item('b', 'B', 'i')])).toBe(2)
  })
})
