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
