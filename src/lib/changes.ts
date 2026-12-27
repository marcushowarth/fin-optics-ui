import type { FinancialItem, InvestmentChange, InvestmentItem } from '../types'

const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// Keep only the changes the model can use: a known kind, a month, and for a sale
// exactly one of amount and percent. A target that is missing, the item itself,
// or not an investment becomes cash. Kept in date order.
export function cleanChanges(items: FinancialItem[]): FinancialItem[] {
  const investments = new Set(items.filter(i => i.type === 'investment').map(i => i.id))
  return items.map(item => {
    if (!('changes' in item)) return item
    const { changes: raw, ...rest } = item as InvestmentItem
    if (item.type !== 'investment' || !Array.isArray(raw)) return rest as FinancialItem

    const kept: InvestmentChange[] = []
    for (const c of raw as unknown[]) {
      const change = c as Record<string, unknown> | null
      if (!change || !isMonth(change.date)) continue
      if (change.kind === 'drawdown' && isNumber(change.monthlyDrawdown)) {
        kept.push({ kind: 'drawdown', date: change.date, monthlyDrawdown: change.monthlyDrawdown })
      } else if (change.kind === 'sale' && isNumber(change.amount) !== isNumber(change.percent)) {
        const target = typeof change.target === 'string' && change.target !== item.id
          && investments.has(change.target) ? change.target : undefined
        kept.push({
          kind: 'sale',
          date: change.date,
          ...(isNumber(change.amount) ? { amount: change.amount } : { percent: change.percent as number }),
          ...(target ? { target } : {}),
        })
      }
    }
    if (kept.length === 0) return rest as FinancialItem
    kept.sort((a, b) => a.date.localeCompare(b.date))
    return { ...rest, changes: kept } as FinancialItem
  })
}

// Point every sale that sends money to `targetId` at the cash position instead.
export function clearTarget(items: FinancialItem[], targetId: string): { items: FinancialItem[]; cleared: number } {
  let cleared = 0
  const out = items.map(item => {
    if (item.type !== 'investment' || !item.changes) return item
    const changes = item.changes.map(c => {
      if (c.kind !== 'sale' || c.target !== targetId) return c
      cleared++
      const { target: _gone, ...rest } = c
      return rest
    })
    return { ...item, changes }
  })
  return { items: out, cleared }
}
