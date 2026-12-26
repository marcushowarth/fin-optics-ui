<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import MonthPicker from './MonthPicker.vue'
import { useProjectionStore } from '../stores/projection'
import {
  EXAMPLE_HOLDINGS_CSV, applyHoldingsImport, extractHoldings, groupTranches, parseTable, staleTranches,
} from '../lib/holdingsImport'
import { formatCurrency as fmtGBP } from '../format'

const emit = defineEmits<{ close: [] }>()
const store = useProjectionStore()

const text = ref('')
const rows = computed(() => parseTable(text.value))
const width = computed(() => Math.max(0, ...rows.value.map(r => r.length)))

// 1-based row holding the column labels; 0 means no header row.
const headerRow = ref(0)
const trancheCol = ref(0)
const nameCol = ref(1)
const valueCol = ref(2)

// Pick sensible defaults when the text changes: find the header row by a
// "tranche" label, then match the other columns by their labels.
watch(rows, (rs) => {
  const h = rs.findIndex(r => r.some(c => /tranche/i.test(c)))
  const labels = h >= 0 ? rs[h] : (rs[0] ?? [])
  headerRow.value = h >= 0 ? h + 1 : (rs.length > 0 && parseableHeader(rs[0]) ? 1 : 0)
  const find = (re: RegExp, fallback: number) => {
    const i = labels.findIndex(c => re.test(c))
    return i >= 0 ? i : fallback
  }
  trancheCol.value = find(/tranche/i, 0)
  nameCol.value = find(/^(name|holding)$/i, 1)
  valueCol.value = find(/current value|^value$/i, 2)
})

function parseableHeader(row: string[]) {
  return row.length > 0 && row.some(c => /[a-z]/i.test(c)) && !row.some(c => /^[£\d,.\s()-]+$/.test(c) && c.trim() !== '')
}

function colLabel(i: number) {
  const label = headerRow.value > 0 ? (rows.value[headerRow.value - 1]?.[i] ?? '').trim() : ''
  return `${i + 1}${label ? ` · ${label.slice(0, 30)}` : ''}`
}

const extracted = computed(() =>
  extractHoldings(rows.value, { tranche: trancheCol.value, name: nameCol.value, value: valueCol.value }, headerRow.value),
)
const grouped = computed(() => groupTranches(extracted.value.holdings))

const groupInput = ref('ISA')
const groupName = computed(() => groupInput.value.trim())
const groupNames = computed(() => [...new Set(store.groups.map(g => g.name))])
const targetGroup = computed(() => store.groups.find(g => g.name === groupName.value))
const existingTranches = computed(() => new Set(
  store.items.flatMap(i => (i.type === 'investment' && targetGroup.value && i.groupId === targetGroup.value.id && i.tranche ? [i.tranche] : [])),
))
const updating = computed(() => grouped.value.tranches.filter(t => existingTranches.value.has(t.name)).length)
const creating = computed(() => grouped.value.tranches.length - updating.value)
const stale = computed(() => staleTranches(store.items, store.groups, extracted.value.holdings, groupName.value))
const start = ref(store.from)
const growthPct = ref<number | ''>('')

const canImport = computed(() =>
  groupName.value !== '' &&
  grouped.value.tranches.length > 0 &&
  extracted.value.errors.length === 0 &&
  (creating.value === 0 || (!!start.value && growthPct.value !== '')),
)

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) text.value = await file.text()
  input.value = ''
}

function runImport() {
  const out = applyHoldingsImport(store.items, store.groups, extracted.value.holdings, {
    group: groupName.value,
    start: start.value,
    annualGrowthRate: growthPct.value === '' ? 0 : +growthPct.value / 100,
  })
  store.items = out.items
  store.groups = out.groups
  emit('close')
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`
</script>

<template>
  <div class="wizard" role="dialog" aria-label="Import holdings" @keydown.esc="emit('close')">
    <h2>Import holdings</h2>
    <p class="hint">
      Paste rows copied from your planning sheet, or load a CSV file. One import fills one group
      (for example ISA or SIPP; a new name makes a new group). Each tranche becomes its own investment in it, valued as the sum of its holdings,
      with the holding names as its description.
    </p>

    <div class="row">
      <textarea v-model="text" rows="6" placeholder="Paste here (tab-separated from a sheet, or CSV)" />
    </div>
    <div class="row actions">
      <label class="link">Load a CSV file<input type="file" accept=".csv,text/csv,text/plain" class="hidden-input" @change="onFile" /></label>
      <button class="link" type="button" @click="text = EXAMPLE_HOLDINGS_CSV">Use the example</button>
    </div>

    <template v-if="rows.length > 0">
      <div class="grid">
        <label>Header row <input v-model.number="headerRow" type="number" min="0" :max="rows.length" /> <small>0 = none</small></label>
        <label>Tranche column
          <select v-model.number="trancheCol"><option v-for="i in width" :key="i" :value="i - 1">{{ colLabel(i - 1) }}</option></select>
        </label>
        <label>Name column
          <select v-model.number="nameCol"><option v-for="i in width" :key="i" :value="i - 1">{{ colLabel(i - 1) }}</option></select>
        </label>
        <label>Value column
          <select v-model.number="valueCol"><option v-for="i in width" :key="i" :value="i - 1">{{ colLabel(i - 1) }}</option></select>
        </label>
      </div>

      <ul v-if="extracted.errors.length" class="errors">
        <li v-for="e in extracted.errors" :key="e.line">Line {{ e.line }}: {{ e.reason }}</li>
      </ul>

      <table v-if="grouped.tranches.length" class="tranches">
        <thead><tr><th>Tranche</th><th>Holdings</th><th class="num">Value</th><th class="num">Share</th></tr></thead>
        <tbody>
          <tr v-for="t in grouped.tranches" :key="t.name">
            <td>{{ t.name }}</td><td>{{ t.holdings.map(h => h.name).join(', ') }}</td>
            <td class="num">{{ fmtGBP(t.value) }}</td><td class="num">{{ pct(t.share) }}</td>
          </tr>
          <tr class="total"><td>Total</td><td></td><td class="num">{{ fmtGBP(grouped.total) }}</td><td class="num">100%</td></tr>
        </tbody>
      </table>

      <div class="grid">
        <label>Group
          <input v-model="groupInput" list="wizard-groups" />
          <datalist id="wizard-groups"><option v-for="n in groupNames" :key="n" :value="n" /></datalist>
        </label>
        <p class="hint">
          {{ targetGroup ? 'Uses the existing group.' : 'Makes a new group.' }}
          Creates {{ creating }} and updates {{ updating }} investment{{ creating + updating === 1 ? '' : 's' }}.
          Updates change value and description only; growth, contribution and drawdown stay.
        </p>
        <template v-if="creating > 0">
          <label>Start for new investments <MonthPicker v-model="start" :required="true" /></label>
          <label>Annual growth (%) for new investments <input v-model.number="growthPct" type="number" step="0.1" /></label>
        </template>
        <p v-if="stale.length" class="hint wide">
          Not in this import, left as they are: {{ stale.join(', ') }}.
        </p>
      </div>
    </template>

    <div class="row actions end">
      <button class="plan-btn" type="button" @click="emit('close')">Cancel</button>
      <button class="plan-btn primary" type="button" :disabled="!canImport" @click="runImport">
        Import {{ grouped.tranches.length }} tranche{{ grouped.tranches.length === 1 ? '' : 's' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.wizard { background: #fff; border-radius: 8px; padding: 1.25rem 1.5rem; width: min(760px, 100%); max-height: 90vh; overflow: auto; }
h2 { margin: 0 0 0.5rem; }
.hint { color: #555; font-size: 0.85rem; margin: 0 0 0.75rem; }
.hint.wide { grid-column: 1 / -1; }
textarea { width: 100%; box-sizing: border-box; font-family: monospace; font-size: 0.8rem; }
.row { margin-bottom: 0.5rem; }
.actions { display: flex; gap: 1rem; align-items: center; }
.actions.end { justify-content: flex-end; margin-top: 1rem; }
.grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem 1rem; margin: 0.75rem 0; font-size: 0.9rem; }
.grid label { display: flex; flex-direction: column; gap: 0.2rem; }
.hidden-input { display: none; }
.link { background: none; border: none; color: #1a5c3a; text-decoration: underline; cursor: pointer; padding: 0; font-size: 0.9rem; }
.errors { color: #c00; font-size: 0.85rem; margin: 0.5rem 0; }
.tranches { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
.tranches th, .tranches td { text-align: left; padding: 0.25rem 0.4rem; border-bottom: 1px solid #eee; }
.tranches .num { text-align: right; white-space: nowrap; }
.tranches .total td { font-weight: 600; }
.plan-btn { padding: 0.4rem 1rem; background: #fff; color: #1a5c3a; border: 1px solid #1a5c3a; border-radius: 4px; cursor: pointer; font-size: 0.9rem; }
.plan-btn.primary { background: #1a5c3a; color: #fff; }
.plan-btn:disabled { background: #fff; color: #999; border-color: #ccc; cursor: not-allowed; }
</style>
