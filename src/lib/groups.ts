import type { FinancialItem, ItemGroup } from '../types'

// Groups nest up to this many levels; items are always leaves beneath them.
export const MAX_GROUP_DEPTH = 3

export function newId(): string {
  return crypto.randomUUID()
}

const byId = (groups: ItemGroup[]) => new Map(groups.map(x => [x.id, x]))

// Top-level is 1. A group whose parent is missing counts as top-level.
export function groupDepth(groups: ItemGroup[], id: string): number {
  const map = byId(groups)
  let depth = 1
  let cur = map.get(id)
  const seen = new Set<string>()
  while (cur?.parentId && map.has(cur.parentId) && !seen.has(cur.id)) {
    seen.add(cur.id)
    depth++
    cur = map.get(cur.parentId)
  }
  return depth
}

function childrenOf(groups: ItemGroup[], id: string): ItemGroup[] {
  return groups.filter(x => x.parentId === id)
}

export function descendantGroupIds(groups: ItemGroup[], id: string): string[] {
  const out: string[] = []
  const walk = (cur: string) => {
    for (const c of childrenOf(groups, cur)) { out.push(c.id); walk(c.id) }
  }
  walk(id)
  return out
}

// Levels in the subtree rooted at id, itself included: a lone group is 1.
export function subtreeHeight(groups: ItemGroup[], id: string): number {
  const kids = childrenOf(groups, id)
  return 1 + (kids.length === 0 ? 0 : Math.max(...kids.map(k => subtreeHeight(groups, k.id))))
}

// parentId null means the top level.
export function canSetParent(groups: ItemGroup[], id: string, parentId: string | null): boolean {
  if (parentId === null) return true
  if (parentId === id) return false
  if (!groups.some(x => x.id === parentId)) return false
  if (descendantGroupIds(groups, id).includes(parentId)) return false
  return groupDepth(groups, parentId) + subtreeHeight(groups, id) <= MAX_GROUP_DEPTH
}

export function createGroup(groups: ItemGroup[], name: string, parentId: string | null): ItemGroup | null {
  if (parentId !== null) {
    if (!groups.some(x => x.id === parentId)) return null
    if (groupDepth(groups, parentId) + 1 > MAX_GROUP_DEPTH) return null
  }
  return { id: newId(), name, ...(parentId !== null ? { parentId } : {}) }
}

// Children (groups and items) move up to the removed group's parent.
export function removeGroup(groups: ItemGroup[], items: FinancialItem[], id: string) {
  const removed = groups.find(x => x.id === id)
  const parentId = removed?.parentId
  const reparent = <T extends { parentId?: string; groupId?: string }>(o: T, key: 'parentId' | 'groupId'): T => {
    const { [key]: _drop, ...rest } = o
    return (parentId ? { ...rest, [key]: parentId } : rest) as T
  }
  return {
    groups: groups.filter(x => x.id !== id).map(x => (x.parentId === id ? reparent(x, 'parentId') : x)),
    items: items.map(i => (i.groupId === id ? reparent(i, 'groupId') : i)),
  }
}

export interface GroupNode {
  group: ItemGroup
  children: GroupNode[]
  items: FinancialItem[]
}

// Array order is kept at every level. An unknown parent or group counts as none.
export function buildTree(groups: ItemGroup[], items: FinancialItem[]) {
  const known = new Set(groups.map(x => x.id))
  const node = (group: ItemGroup): GroupNode => ({
    group,
    children: groups.filter(x => x.parentId === group.id).map(node),
    items: items.filter(i => i.groupId === group.id),
  })
  return {
    nodes: groups.filter(x => !x.parentId || !known.has(x.parentId)).map(node),
    ungrouped: items.filter(i => !i.groupId || !known.has(i.groupId)),
  }
}

type Series = Record<string, number>
type ByItem = Record<string, Series> | undefined | null

function add(into: Series, from: Series | undefined) {
  if (!from) return
  for (const [month, v] of Object.entries(from)) into[month] = (into[month] ?? 0) + v
}

// Position and flow totals per group, over the group and everything beneath it.
// Kept apart on purpose: a mixed group has no single meaningful number. Signs
// are as the engine reports them.
export function groupTotals(groups: ItemGroup[], items: FinancialItem[], positions: ByItem, flows: ByItem) {
  const out: Record<string, { positions: Series; flows: Series }> = {}
  for (const grp of groups) {
    const ids = new Set([grp.id, ...descendantGroupIds(groups, grp.id)])
    const t = { positions: {} as Series, flows: {} as Series }
    for (const i of items) {
      if (!i.groupId || !ids.has(i.groupId)) continue
      add(t.positions, positions?.[i.id])
      add(t.flows, flows?.[i.id])
    }
    out[grp.id] = t
  }
  return out
}

// The earliest month of a series and its value, or null when it has none.
export function firstMonthValue(series: Series | undefined | null): { month: string; value: number } | null {
  const months = Object.keys(series ?? {}).sort()
  return months.length ? { month: months[0], value: series![months[0]] } : null
}

export function itemCount(node: GroupNode): number {
  return node.items.length + node.children.reduce((n, c) => n + itemCount(c), 0)
}

export type Row =
  | { kind: 'group'; group: ItemGroup; depth: number; itemCount: number; collapsed: boolean }
  | { kind: 'item'; item: FinancialItem; depth: number }

// The tree as one list of rows for a table: a group, its items, then its
// subgroups. A collapsed group's contents are left out. Ungrouped items last.
export function flattenRows(tree: ReturnType<typeof buildTree>, collapsed: Set<string>): Row[] {
  const rows: Row[] = []
  const walk = (node: GroupNode, depth: number) => {
    const isCollapsed = collapsed.has(node.group.id)
    rows.push({ kind: 'group', group: node.group, depth, itemCount: itemCount(node), collapsed: isCollapsed })
    if (isCollapsed) return
    for (const i of node.items) rows.push({ kind: 'item', item: i, depth: depth + 1 })
    for (const c of node.children) walk(c, depth + 1)
  }
  for (const n of tree.nodes) walk(n, 0)
  for (const i of tree.ungrouped) rows.push({ kind: 'item', item: i, depth: 0 })
  return rows
}

// Groups in tree order with their depth, for a picker.
export function groupOptions(groups: ItemGroup[]): { id: string; name: string; depth: number }[] {
  const out: { id: string; name: string; depth: number }[] = []
  const walk = (node: GroupNode, depth: number) => {
    out.push({ id: node.group.id, name: node.group.name, depth })
    node.children.forEach(c => walk(c, depth + 1))
  }
  buildTree(groups, []).nodes.forEach(n => walk(n, 0))
  return out
}

/** Repair a group list that came from outside (a plan file): repeated ids get fresh ones (the first keeps it); unknown parents, parent loops and anything past the depth cap go to the top level. */
export function repairGroups(groups: ItemGroup[]): ItemGroup[] {
  const known = new Set(groups.map(g => g.id))
  const used = new Set<string>()
  const work = groups.map(g => {
    const copy = g.parentId && known.has(g.parentId) ? { ...g } : withoutParent(g)
    if (used.has(copy.id)) copy.id = newId()
    used.add(copy.id)
    return copy
  })
  const map = byId(work)
  for (const g of work) {
    const seen = new Set<string>([g.id])
    let cur = g.parentId ? map.get(g.parentId) : undefined
    while (cur) {
      if (seen.has(cur.id)) {
        delete g.parentId
        break
      }
      seen.add(cur.id)
      cur = cur.parentId ? map.get(cur.parentId) : undefined
    }
  }
  for (const g of work) {
    if (groupDepth(work, g.id) > MAX_GROUP_DEPTH) delete g.parentId
  }
  return work
}

function withoutParent(g: ItemGroup): ItemGroup {
  const { parentId: _gone, ...rest } = g
  return rest
}
