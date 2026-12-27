import type { FinancialItem, ItemGroup } from '../types'

export type ByItem = Record<string, Record<string, number>>
export type BreakdownSeries = { name: string; data: (number | null)[] }

// Group ids from the top level down to the item's own group.
function pathOf(groups: ItemGroup[], item: FinancialItem): ItemGroup[] {
  const byId = new Map(groups.map(g => [g.id, g]))
  const path: ItemGroup[] = []
  const seen = new Set<string>()
  let cur = item.groupId ? byId.get(item.groupId) : undefined
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    path.unshift(cur)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return path
}

// One series per group at `level` (1 = top level), summed over everything
// beneath it, in the order its items first appear. level 0 is one per item.
// An item sitting above the level (ungrouped, or in a shallower group) stays
// its own series, so the series always add up to the same total.
export function breakdownSeries(
  groups: ItemGroup[], items: FinancialItem[], byItem: ByItem, months: string[], level: number,
): BreakdownSeries[] {
  const out = new Map<string, BreakdownSeries>()
  for (const item of items) {
    const values = byItem[item.id]
    if (!values) continue
    const path = pathOf(groups, item)
    const target = level >= 1 && path.length >= level ? path[level - 1] : null
    const key = target ? `g:${target.id}` : `i:${item.id}`
    let series = out.get(key)
    if (!series) {
      series = { name: target ? target.name : item.name, data: months.map(() => null) }
      out.set(key, series)
    }
    months.forEach((m, k) => {
      const x = values[m]
      if (x !== undefined) series.data[k] = (series.data[k] ?? 0) + x
    })
  }
  return [...out.values()]
}

// How many group levels hold items (0 when nothing is grouped). The level
// choice offers Items plus 1 to this number.
export function breakdownLevels(groups: ItemGroup[], items: FinancialItem[]): number {
  return items.reduce((deepest, i) => Math.max(deepest, pathOf(groups, i).length), 0)
}
