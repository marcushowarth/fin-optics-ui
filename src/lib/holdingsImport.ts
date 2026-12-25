import type { FinancialItem, InvestmentItem, ItemGroup, TrancheHolding } from '../types'
import { createGroup, newId } from './groups'

// Reads holdings pasted from a spreadsheet (tab-separated) or loaded from a
// CSV file. Pure functions, no I/O.

export function parseTable(text: string): string[][] {
  const clean = text.replace(/^\uFEFF+/, '')
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = firstLine.includes('\t') ? '\t' : ','

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let touched = false

  const endRow = () => {
    row.push(cell)
    if (touched) rows.push(row)
    row = []
    cell = ''
    touched = false
  }

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') { quoted = true; touched = true }
    else if (ch === delimiter) { row.push(cell); cell = ''; touched = true }
    else if (ch === '\n') endRow()
    else if (ch === '\r') { /* handled with \n */ }
    else { cell += ch; touched = true }
  }
  endRow()
  return rows
}

export function parseAmount(raw: string): number | null {
  const s = raw.replace(/[£\s,]/g, '')
  if (s === '') return null
  if (s === '-') return 0
  const negative = /^\(.*\)$/.test(s)
  const digits = negative ? s.slice(1, -1) : s
  if (!/^-?\d+(\.\d+)?$/.test(digits)) return null
  const n = Number(digits)
  return negative ? -n : n
}

export interface ColumnMap { tranche: number; name: number; value: number }
export interface Holding { tranche: string; name: string; value: number }
export interface ImportError { line: number; reason: string }
export interface Tranche { name: string; value: number; share: number; holdings: TrancheHolding[] }

// Lines in errors are 1-based positions in the pasted text. Rows with no
// tranche or no value (theme headers, blanks) are skipped, not errors.
export function extractHoldings(rows: string[][], map: ColumnMap, firstRow = 0) {
  const holdings: Holding[] = []
  const errors: ImportError[] = []
  for (let i = firstRow; i < rows.length; i++) {
    const row = rows[i]
    const tranche = (row[map.tranche] ?? '').trim()
    const rawValue = (row[map.value] ?? '').trim()
    if (tranche === '' || rawValue === '') continue
    const value = parseAmount(rawValue)
    if (value === null) { errors.push({ line: i + 1, reason: 'value is not a number' }); continue }
    if (value < 0) { errors.push({ line: i + 1, reason: 'value is negative' }); continue }
    holdings.push({ tranche, name: (row[map.name] ?? '').trim(), value })
  }
  return { holdings, errors }
}

export function groupTranches(holdings: Holding[]): { tranches: Tranche[]; total: number } {
  const held = new Map<string, TrancheHolding[]>()
  for (const h of holdings) {
    if (h.value <= 0) continue
    held.set(h.tranche, [...(held.get(h.tranche) ?? []), { name: h.name, value: h.value }])
  }
  const sums = [...held].map(([name, hs]) => ({ name, hs, value: hs.reduce((a, h) => a + h.value, 0) }))
  const total = sums.reduce((a, t) => a + t.value, 0)
  const tranches = sums.map(t => ({ name: t.name, value: t.value, share: t.value / total, holdings: t.hs }))
  return { tranches, total }
}

export interface ImportOptions { group: string; start: string; annualGrowthRate: number }

// A group is found by name, wherever it sits; a new name makes a top-level group.
function findOrCreateGroup(groups: ItemGroup[], name: string): { groups: ItemGroup[]; group: ItemGroup } {
  const found = groups.find(g => g.name === name)
  if (found) return { groups, group: found }
  const group = createGroup(groups, name, null) as ItemGroup
  return { groups: [...groups, group], group }
}

const isTrancheOf = (i: FinancialItem, groupId: string, tranche: string): i is InvestmentItem =>
  i.type === 'investment' && i.groupId === groupId && i.tranche === tranche

// One investment per tranche, inside the named group. An existing investment in
// that group for the same tranche (found by those two, so renaming it is fine)
// gets the new value and description and keeps its growth, contribution, timing
// and drawdown. start and annualGrowthRate apply only to a new one.
export function applyHoldingsImport(
  items: FinancialItem[], groups: ItemGroup[], holdings: Holding[], opts: ImportOptions,
): { items: FinancialItem[]; groups: ItemGroup[] } {
  const made = findOrCreateGroup(groups, opts.group)
  let out = items
  for (const t of groupTranches(holdings).tranches) {
    const description = t.holdings.map(h => h.name).join(', ')
    const index = out.findIndex(i => isTrancheOf(i, made.group.id, t.name))
    if (index === -1) {
      const created: InvestmentItem = {
        type: 'investment', id: newId(), name: `${opts.group} ${t.name}`, description,
        start: opts.start, startValue: t.value, annualGrowthRate: opts.annualGrowthRate,
        groupId: made.group.id, tranche: t.name,
      }
      out = [...out, created]
    } else {
      const updated: InvestmentItem = { ...(out[index] as InvestmentItem), startValue: t.value, description }
      out = out.map((it, i) => (i === index ? updated : it))
    }
  }
  return { items: out, groups: made.groups }
}

// Tranches of the named group already on the plan that the import doesn't
// contain. They are left as they are; the wizard says so.
export function staleTranches(items: FinancialItem[], groups: ItemGroup[], holdings: Holding[], groupName: string): string[] {
  const group = groups.find(g => g.name === groupName)
  if (!group) return []
  const present = new Set(groupTranches(holdings).tranches.map(t => t.name))
  return items
    .filter((i): i is InvestmentItem => i.type === 'investment' && i.groupId === group.id && !!i.tranche)
    .map(i => i.tranche as string)
    .filter(t => !present.has(t))
}

// Plans imported before groups existed tagged each item with a `wrapper`. Turn
// each wrapper into a group (reusing one of that name) and drop the tag.
export function migrateWrappers(items: FinancialItem[], groups: ItemGroup[]): { items: FinancialItem[]; groups: ItemGroup[] } {
  let gs = groups
  const out = items.map(i => {
    const { wrapper, ...rest } = i as FinancialItem & { wrapper?: string }
    if (wrapper === undefined) return i
    if (rest.groupId || !wrapper) return rest as FinancialItem
    const made = findOrCreateGroup(gs, wrapper)
    gs = made.groups
    return { ...rest, groupId: made.group.id } as FinancialItem
  })
  return { items: out, groups: gs }
}

// Illustrative only: made-up amounts, not advice.
export const EXAMPLE_HOLDINGS_CSV = `Tranche,Name,Value
UK,BP,4000
UK,Rolls-Royce Holdings,6000
US,Apple,5000
US,Alphabet,5000
Passive,Vanguard LifeStrategy 80% Equity Fund A Acc,30000
Active,Scottish Mortgage Investment Trust,10000
`
