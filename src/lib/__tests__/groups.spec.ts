import { describe, it, expect } from 'vitest'
import {
  MAX_GROUP_DEPTH, groupDepth, subtreeHeight, canSetParent, createGroup, removeGroup, buildTree, groupTotals, newId,
} from '../groups'
import type { FinancialItem, ItemGroup } from '../../types'

const g = (id: string, parentId?: string): ItemGroup => ({ id, name: id, ...(parentId ? { parentId } : {}) })
const item = (id: string, groupId?: string): FinancialItem => ({
  type: 'expenditure', id, name: id, description: '', start: '2026-01', monthlyAmount: 1, annualGrowthRate: 0,
  ...(groupId ? { groupId } : {}),
})

describe('depth', () => {
  const groups = [g('a'), g('b', 'a'), g('c', 'b'), g('x')]

  it('counts top-level as 1 and the cap is 3', () => {
    expect(MAX_GROUP_DEPTH).toBe(3)
    expect([groupDepth(groups, 'a'), groupDepth(groups, 'b'), groupDepth(groups, 'c')]).toEqual([1, 2, 3])
  })

  it('measures the height of a subtree', () => {
    expect(subtreeHeight(groups, 'a')).toBe(3)
    expect(subtreeHeight(groups, 'c')).toBe(1)
  })
})

describe('canSetParent', () => {
  const groups = [g('a'), g('b', 'a'), g('c', 'b'), g('x'), g('y', 'x')]

  it('allows moving to the top level or under a group with room', () => {
    expect(canSetParent(groups, 'y', null)).toBe(true)
    expect(canSetParent(groups, 'y', 'a')).toBe(true)
  })

  it('refuses itself and its own descendants', () => {
    expect(canSetParent(groups, 'a', 'a')).toBe(false)
    expect(canSetParent(groups, 'a', 'c')).toBe(false)
  })

  it('refuses anything that would pass the depth cap, counting the moved subtree', () => {
    expect(canSetParent(groups, 'x', 'c')).toBe(false)
    expect(canSetParent(groups, 'y', 'c')).toBe(false)
    expect(canSetParent(groups, 'y', 'b')).toBe(true)
    expect(canSetParent(groups, 'x', 'b')).toBe(false)
  })
})

describe('createGroup', () => {
  it('makes a group with a fresh id, under a parent that has room', () => {
    const groups = [g('a'), g('b', 'a')]
    const made = createGroup(groups, 'Bills', 'b')
    expect(made).toMatchObject({ name: 'Bills', parentId: 'b' })
    expect(made?.id).toBeTruthy()
    expect(groups.map(x => x.id)).not.toContain(made?.id)
  })

  it('returns null when the parent is already at the depth cap or unknown', () => {
    const groups = [g('a'), g('b', 'a'), g('c', 'b')]
    expect(createGroup(groups, 'Too deep', 'c')).toBeNull()
    expect(createGroup(groups, 'Orphan', 'nope')).toBeNull()
  })
})

describe('newId', () => {
  it('gives different ids', () => {
    expect(newId()).not.toBe(newId())
  })
})

describe('removeGroup', () => {
  it('moves child groups and items up to the removed group\'s parent', () => {
    const groups = [g('a'), g('b', 'a'), g('c', 'b')]
    const items = [item('i1', 'b'), item('i2', 'a')]
    const out = removeGroup(groups, items, 'b')
    expect(out.groups.map(x => [x.id, x.parentId])).toEqual([['a', undefined], ['c', 'a']])
    expect(out.items.map(i => i.groupId)).toEqual(['a', 'a'])
  })

  it('moves things to the top level when a top-level group goes', () => {
    const groups = [g('a'), g('b', 'a')]
    const items = [item('i1', 'a')]
    const out = removeGroup(groups, items, 'a')
    expect(out.groups).toEqual([g('b')])
    expect(out.items[0].groupId).toBeUndefined()
  })
})

describe('buildTree', () => {
  it('nests groups and puts each item under its group, ungrouped ones apart, in array order', () => {
    const groups = [g('a'), g('b', 'a'), g('x')]
    const items = [item('i1', 'b'), item('i2'), item('i3', 'a'), item('i4', 'gone')]
    const t = buildTree(groups, items)
    expect(t.nodes.map(n => n.group.id)).toEqual(['a', 'x'])
    expect(t.nodes[0].children.map(n => n.group.id)).toEqual(['b'])
    expect(t.nodes[0].children[0].items.map(i => i.id)).toEqual(['i1'])
    expect(t.nodes[0].items.map(i => i.id)).toEqual(['i3'])
    expect(t.ungrouped.map(i => i.id)).toEqual(['i2', 'i4'])
  })
})

describe('groupTotals', () => {
  it('sums positions and flows separately over a group and everything beneath it', () => {
    const groups = [g('a'), g('b', 'a')]
    const items = [item('i1', 'b'), item('i2', 'a'), item('i3')]
    const positions = { i1: { '2026-01': 10, '2026-02': 20 }, i2: { '2026-01': 5 }, i3: { '2026-01': 99 } }
    const flows = { i1: { '2026-01': -3 }, i2: { '2026-01': 4 } }
    const t = groupTotals(groups, items, positions, flows)
    expect(t.a.positions).toEqual({ '2026-01': 15, '2026-02': 20 })
    expect(t.a.flows).toEqual({ '2026-01': 1 })
    expect(t.b.positions).toEqual({ '2026-01': 10, '2026-02': 20 })
    expect(t.b.flows).toEqual({ '2026-01': -3 })
  })
})

import { flattenRows, groupOptions, itemCount } from '../groups'

describe('flattenRows', () => {
  const groups = [g('a'), g('b', 'a'), g('x')]
  const items = [item('i1', 'b'), item('i2'), item('i3', 'a'), item('i4', 'x')]

  it('lists each group, then its items, then its subgroups, with depth; ungrouped items last at depth 0', () => {
    const rows = flattenRows(buildTree(groups, items), new Set())
    expect(rows.map(r => [r.kind, r.kind === 'group' ? r.group.id : r.item.id, r.depth])).toEqual([
      ['group', 'a', 0], ['item', 'i3', 1], ['group', 'b', 1], ['item', 'i1', 2],
      ['group', 'x', 0], ['item', 'i4', 1],
      ['item', 'i2', 0],
    ])
  })

  it('hides what is inside a collapsed group but still lists the group', () => {
    const rows = flattenRows(buildTree(groups, items), new Set(['a']))
    expect(rows.map(r => (r.kind === 'group' ? r.group.id : r.item.id))).toEqual(['a', 'x', 'i4', 'i2'])
    expect(rows[0]).toMatchObject({ kind: 'group', collapsed: true })
  })

  it('counts items in a group and everything beneath it', () => {
    const rows = flattenRows(buildTree(groups, items), new Set())
    expect(rows.filter(r => r.kind === 'group').map(r => (r.kind === 'group' ? r.itemCount : 0))).toEqual([2, 1, 1])
    expect(itemCount(buildTree(groups, items).nodes[0])).toBe(2)
  })
})

describe('groupOptions', () => {
  it('lists groups in tree order with their depth, for a picker', () => {
    const groups = [g('a'), g('x'), g('b', 'a')]
    expect(groupOptions(groups).map(o => [o.id, o.depth])).toEqual([['a', 0], ['b', 1], ['x', 0]])
  })
})

import { firstMonthValue } from '../groups'

describe('firstMonthValue', () => {
  it('gives the earliest month in a series and its value', () => {
    expect(firstMonthValue({ '2026-03': 30, '2026-01': 10, '2026-02': 20 })).toEqual({ month: '2026-01', value: 10 })
  })

  it('gives nothing for an empty or missing series', () => {
    expect(firstMonthValue({})).toBeNull()
    expect(firstMonthValue(undefined)).toBeNull()
  })
})
