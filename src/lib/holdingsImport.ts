import type { FinancialItem, InvestmentItem, TrancheBreakdown } from '../types'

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

export function groupTranches(holdings: Holding[]): { tranches: TrancheBreakdown[]; total: number } {
  const held = new Map<string, { name: string; value: number }[]>()
  for (const h of holdings) {
    if (h.value <= 0) continue
    held.set(h.tranche, [...(held.get(h.tranche) ?? []), { name: h.name, value: h.value }])
  }
  const sums = [...held].map(([name, hs]) => ({ name, hs, value: hs.reduce((a, h) => a + h.value, 0) }))
  const total = sums.reduce((a, t) => a + t.value, 0)
  const tranches = sums.map(t => ({ name: t.name, value: t.value, share: t.value / total, holdings: t.hs }))
  return { tranches, total }
}

export function describeHoldings(holdings: Holding[]): string {
  const names = new Map<string, string[]>()
  for (const h of holdings) {
    if (h.value <= 0) continue
    names.set(h.tranche, [...(names.get(h.tranche) ?? []), h.name])
  }
  return [...names].map(([t, n]) => `${t}: ${n.join(', ')}`).join('\n')
}

export interface ImportOptions { wrapper: string; start: string; annualGrowthRate: number }

// Creates the investment for a wrapper, or updates the investment of that name:
// value, tranches and description change; growth, contribution, timing and
// drawdown are kept. start and annualGrowthRate apply only to a new item.
export function applyHoldingsImport(
  items: FinancialItem[], holdings: Holding[], opts: ImportOptions,
): FinancialItem[] {
  const { tranches, total } = groupTranches(holdings)
  const description = describeHoldings(holdings)
  const index = items.findIndex(i => i.type === 'investment' && i.name === opts.wrapper)
  if (index === -1) {
    const created: InvestmentItem = {
      type: 'investment', name: opts.wrapper, description,
      start: opts.start, startValue: total, annualGrowthRate: opts.annualGrowthRate, tranches,
    }
    return [...items, created]
  }
  const updated: InvestmentItem = { ...(items[index] as InvestmentItem), startValue: total, tranches, description }
  return items.map((it, i) => (i === index ? updated : it))
}

const cell = (v: string | number) => {
  const t = String(v)
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

// One row per held holding, so re-importing the file rebuilds the item.
export function holdingsToCsv(item: InvestmentItem): string {
  const rows = (item.tranches ?? []).flatMap(t => t.holdings.map(h => [t.name, h.name, h.value]))
  return ['Tranche,Name,Value', ...rows.map(r => r.map(cell).join(','))].join('\n') + '\n'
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
