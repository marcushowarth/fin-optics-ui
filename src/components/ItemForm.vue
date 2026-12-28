<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useProjectionStore } from '../stores/projection'
import MonthPicker from './MonthPicker.vue'
import type {
  ItemType, AssetItem, InvestmentItem, InvestmentChange,
  IncomeItem, ExpenditureItem, LiabilityItem, FinancialEventItem, FinancialItem,
} from '../types'
import { STEP_LARGE, STEP_MEDIUM, STEP_SMALL } from '../lib/amountStep'
import { newId, groupOptions } from '../lib/groups'

const store = useProjectionStore()

const today = new Date()
const todayYM = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`

const type = ref<ItemType>('income')
const name = ref('')
const description = ref('')
const groupId = ref('')
const groupChoices = computed(() => groupOptions(store.groups))

// Shared date fields
const start = ref(todayYM)
const end = ref('')

// Asset / Investment
const startValue = ref<number | ''>('')
const annualGrowthRate = ref<number | ''>('')
const saleDate = ref('')

// Investment contribution / drawdown
const contributionStart = ref('')
const monthlyContribution = ref<number | ''>('')
const contributionGrowthRate = ref<number | ''>('')
const contributionEnd = ref('')
const drawdownStart = ref('')
const monthlyDrawdown = ref<number | ''>('')
const drawdownGrowthRate = ref<number | ''>('')

// Investment dated changes (a sale, or a new monthly drawdown from a date). Each row
// is a draft: `value` is the sale's amount or percent (per `mode`), or the new drawdown.
interface ChangeRow {
  key: number
  kind: 'sale' | 'drawdown'
  date: string
  mode: 'amount' | 'percent'
  value: number | ''
  target: string
}
let rowKey = 0
const changeRows = ref<ChangeRow[]>([])

function addChange(kind: 'sale' | 'drawdown') {
  changeRows.value.push({ key: rowKey++, kind, date: '', mode: 'amount', value: '', target: '' })
}

function rowOf(c: InvestmentChange): ChangeRow {
  return c.kind === 'sale'
    ? { key: rowKey++, kind: 'sale', date: c.date, mode: c.percent !== undefined ? 'percent' : 'amount',
        value: c.percent ?? c.amount ?? '', target: c.target ?? '' }
    : { key: rowKey++, kind: 'drawdown', date: c.date, mode: 'amount', value: c.monthlyDrawdown, target: '' }
}

// Rows with no date or no amount are left out; a percentage is held to 0-100.
function changesOf(rows: ChangeRow[]): InvestmentChange[] {
  const out: InvestmentChange[] = []
  for (const r of rows) {
    if (!r.date || r.value === '' || !(+r.value >= 0)) continue
    if (r.kind === 'drawdown') out.push({ kind: 'drawdown', date: r.date, monthlyDrawdown: +r.value })
    else out.push({
      kind: 'sale', date: r.date,
      ...(r.mode === 'percent' ? { percent: Math.min(100, +r.value) } : { amount: +r.value }),
      ...(r.target ? { target: r.target } : {}),
    })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

// Other investments a sale can pay into, labelled with their group.
const targetChoices = computed(() => {
  const self = store.editingIndex !== null ? store.items[store.editingIndex]?.id : undefined
  return store.items
    .filter(i => i.type === 'investment' && i.id !== self)
    .map(i => {
      const group = store.groups.find(g => g.id === i.groupId)
      return { id: i.id, label: group ? `${group.name} · ${i.name}` : i.name }
    })
})

// Income / Expenditure
const monthlyAmount = ref<number | ''>('')

// Liability
const balance = ref<number | ''>('')
const annualInterestRate = ref<number | ''>('')
const monthlyRepayment = ref<number | ''>('')

// One-off event (reuses `start` as the event date)
const direction = ref<'in' | 'out'>('out')
const eventAmount = ref<number | ''>('')

const TYPES: { value: ItemType; label: string }[] = [
  { value: 'asset',        label: 'Asset' },
  { value: 'investment',   label: 'Investment' },
  { value: 'income',       label: 'Income' },
  { value: 'expenditure',  label: 'Expenditure' },
  { value: 'liability',    label: 'Liability' },
  { value: 'event',        label: 'One-off' },
]

const NAME_PLACEHOLDERS: Record<ItemType, string> = {
  'asset':        'e.g. Property',
  'investment':   'e.g. Stocks & Shares ISA',
  'income':       'e.g. Main salary',
  'expenditure':  'e.g. Rent',
  'liability':    'e.g. Mortgage',
  'event':        'e.g. Wedding, Inheritance',
}

// --- Wizard -----------------------------------------------------------------
// Grouped steps: basics → timing → amounts. Because timing is entered before
// amounts, every date field can default forward off `start` (see MonthPicker
// :min) — no disabled guards needed; the engine validates the rest by running
// the projection.
//
// Investment breaks this shared shape: it has three independent date+amount
// concepts (core pot, contribution, drawdown) rather than one timing step
// followed by one amounts step, so it gets its own four-step sequence with
// each concept grouped together instead.

const step = ref(0)

const steps = computed<string[]>(() =>
  type.value === 'investment'
    ? ['basics', 'amounts', 'contribution', 'drawdown', 'changes']
    : ['basics', 'timing', 'amounts'],
)

const currentStep = computed(() => steps.value[step.value])
const isLast = computed(() => step.value === steps.value.length - 1)
const isEditing = computed(() => store.editingIndex !== null)

// Only basics needs a guard (a name); timing/amounts advance freely.
const canAdvance = computed(() =>
  currentStep.value === 'basics' ? !!name.value.trim() : true,
)

watch(type, () => { step.value = 0 })

function next() {
  if (canAdvance.value && step.value < steps.value.length - 1) step.value++
}

function back() {
  if (step.value > 0) step.value--
}

const STEP_TITLES: Record<string, string> = {
  basics:       'Type & name',
  timing:       'Timing',
  amounts:      'Amounts',
  contribution: 'Contribution',
  drawdown:     'Drawdown',
  changes:      'Dated changes',
}

const isValid = computed(() => {
  if (!name.value.trim()) return false
  switch (type.value) {
    case 'asset':
      return !!start.value && startValue.value !== '' && annualGrowthRate.value !== ''
    case 'investment':
      return !!start.value && startValue.value !== '' && annualGrowthRate.value !== ''
    case 'income':
      return !!start.value && monthlyAmount.value !== '' && annualGrowthRate.value !== ''
    case 'expenditure':
      return !!start.value && monthlyAmount.value !== '' && annualGrowthRate.value !== ''
    case 'liability':
      return !!start.value && balance.value !== '' && annualInterestRate.value !== '' && monthlyRepayment.value !== ''
    case 'event':
      return !!start.value && eventAmount.value !== ''
  }
})

function reset() {
  name.value = ''
  groupId.value = ''
  description.value = ''
  start.value = todayYM
  end.value = ''
  startValue.value = ''
  annualGrowthRate.value = ''
  saleDate.value = ''
  contributionStart.value = ''
  monthlyContribution.value = ''
  contributionGrowthRate.value = ''
  contributionEnd.value = ''
  drawdownStart.value = ''
  monthlyDrawdown.value = ''
  drawdownGrowthRate.value = ''
  changeRows.value = []
  monthlyAmount.value = ''
  balance.value = ''
  annualInterestRate.value = ''
  monthlyRepayment.value = ''
  direction.value = 'out'
  eventAmount.value = ''
  step.value = 0
}

// Stored rates are decimals (0.03); the form shows them as percentages (3).
// Round to absorb float noise, e.g. 0.035 * 100 = 3.4999999999999996.
const toPercent = (d: number) => Math.round(d * 1e6) / 1e4

// Repopulate the form from an existing item, then walk it through the carousel
// again from step 1. Optional fields fall back to the empty/unset state.
function load(item: FinancialItem) {
  reset()
  type.value = item.type
  name.value = item.name
  description.value = item.description
  groupId.value = item.groupId ?? ''
  switch (item.type) {
    case 'asset':
      start.value = item.start
      startValue.value = item.startValue
      annualGrowthRate.value = toPercent(item.annualGrowthRate)
      saleDate.value = item.saleDate ?? ''
      break
    case 'investment':
      start.value = item.start
      startValue.value = item.startValue
      annualGrowthRate.value = toPercent(item.annualGrowthRate)
      contributionStart.value = item.contributionStart ?? ''
      monthlyContribution.value = item.monthlyContribution ?? ''
      contributionGrowthRate.value = item.contributionGrowthRate !== undefined ? toPercent(item.contributionGrowthRate) : ''
      contributionEnd.value = item.contributionEnd ?? ''
      drawdownStart.value = item.drawdownStart ?? ''
      monthlyDrawdown.value = item.monthlyDrawdown ?? ''
      drawdownGrowthRate.value = item.drawdownGrowthRate !== undefined ? toPercent(item.drawdownGrowthRate) : ''
      changeRows.value = (item.changes ?? []).map(rowOf)
      break
    case 'income':
      start.value = item.start
      end.value = item.end ?? ''
      monthlyAmount.value = item.monthlyAmount
      annualGrowthRate.value = toPercent(item.annualGrowthRate)
      break
    case 'expenditure':
      start.value = item.start
      end.value = item.end ?? ''
      monthlyAmount.value = item.monthlyAmount
      annualGrowthRate.value = toPercent(item.annualGrowthRate)
      break
    case 'liability':
      start.value = item.start
      balance.value = item.balance
      annualInterestRate.value = toPercent(item.annualInterestRate)
      monthlyRepayment.value = item.monthlyRepayment
      break
    case 'event':
      start.value = item.date
      direction.value = item.amount < 0 ? 'out' : 'in'
      eventAmount.value = Math.abs(item.amount)
      break
  }
  step.value = 0
}

// immediate: true — the form now mounts fresh each time it opens (see App.vue's
// v-if modal), by which point editingIndex has already been set, so a
// non-immediate watch would never see the transition.
watch(() => store.editingIndex, (idx) => {
  if (idx !== null) load(store.items[idx])
  else reset()
}, { immediate: true })

function cancel() {
  store.cancelEdit()
}

// The form always opens in a modal (see App.vue) — Escape closes it, same as Cancel/Done.
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && store.formOpen) store.cancelEdit()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))

function submit() {
  if (!isValid.value) return
  let item: FinancialItem

  const prev = store.editingIndex !== null ? store.items[store.editingIndex] : undefined
  const base = {
    id: prev?.id ?? newId(),
    name: name.value.trim(),
    description: description.value.trim(),
    ...(groupId.value ? { groupId: groupId.value } : {}),
  }

  switch (type.value) {
    case 'asset': {
      const a: AssetItem = { ...base, type: 'asset', start: start.value, startValue: +startValue.value, annualGrowthRate: +annualGrowthRate.value / 100 }
      if (saleDate.value) a.saleDate = saleDate.value
      item = a
      break
    }
    case 'investment': {
      const inv: InvestmentItem = { ...base, type: 'investment', start: start.value, startValue: +startValue.value, annualGrowthRate: +annualGrowthRate.value / 100 }
      if (contributionStart.value) inv.contributionStart = contributionStart.value
      if (monthlyContribution.value !== '') inv.monthlyContribution = +monthlyContribution.value
      if (contributionGrowthRate.value !== '') inv.contributionGrowthRate = +contributionGrowthRate.value / 100
      if (contributionEnd.value) inv.contributionEnd = contributionEnd.value
      if (drawdownStart.value) inv.drawdownStart = drawdownStart.value
      if (monthlyDrawdown.value !== '') inv.monthlyDrawdown = +monthlyDrawdown.value
      if (drawdownGrowthRate.value !== '') inv.drawdownGrowthRate = +drawdownGrowthRate.value / 100
      const changes = changesOf(changeRows.value)
      if (changes.length > 0) inv.changes = changes
      // The form has no fields for the tranche the holdings import set; carry it over.
      if (prev?.type === 'investment') {
        if (prev.tranche) inv.tranche = prev.tranche
      }
      item = inv
      break
    }
    case 'income': {
      const inc: IncomeItem = { ...base, type: 'income', start: start.value, monthlyAmount: +monthlyAmount.value, annualGrowthRate: +annualGrowthRate.value / 100 }
      if (end.value) inc.end = end.value
      item = inc
      break
    }
    case 'expenditure': {
      const exp: ExpenditureItem = { ...base, type: 'expenditure', start: start.value, monthlyAmount: +monthlyAmount.value, annualGrowthRate: +annualGrowthRate.value / 100 }
      if (end.value) exp.end = end.value
      item = exp
      break
    }
    case 'liability':
      item = { ...base, type: 'liability', start: start.value, balance: +balance.value, annualInterestRate: +annualInterestRate.value / 100, monthlyRepayment: +monthlyRepayment.value } as LiabilityItem
      break
    case 'event': {
      const magnitude = +eventAmount.value
      const ev: FinancialEventItem = { ...base, type: 'event', date: start.value, amount: direction.value === 'out' ? -magnitude : magnitude }
      item = ev
      break
    }
  }

  if (store.editingIndex !== null) {
    store.updateItem(store.editingIndex, item)
    store.cancelEdit()
  } else {
    store.addItem(item)
  }
  reset()
}
</script>

<template>
  <form class="item-form" novalidate @submit.prevent="submit">
    <header class="wizard-head">
      <h2>{{ isEditing ? 'Edit Item' : 'Add Item' }}</h2>
      <span class="progress">Step {{ step + 1 }}/{{ steps.length }} · {{ STEP_TITLES[currentStep] }}</span>
    </header>

    <!-- Step: basics -->
    <div v-if="currentStep === 'basics'" class="step">
      <div class="row">
        <label>Type</label>
        <select v-model="type">
          <option v-for="t in TYPES" :key="t.value" :value="t.value">{{ t.label }}</option>
        </select>
      </div>
      <div class="row">
        <label>Name</label>
        <input v-model="name" type="text" :placeholder="NAME_PLACEHOLDERS[type]" @keydown.enter.prevent="next" />
      </div>
      <div class="row">
        <label>Description</label>
        <input v-model="description" type="text" placeholder="Optional" />
      </div>
      <div class="row">
        <label>Group</label>
        <select v-model="groupId">
          <option value="">None</option>
          <option v-for="o in groupChoices" :key="o.id" :value="o.id">{{ '\u00A0\u00A0'.repeat(o.depth) }}{{ o.name }}</option>
        </select>
      </div>
    </div>

    <!-- Step: timing -->
    <div v-else-if="currentStep === 'timing'" class="step">
      <template v-if="type === 'asset'">
        <div class="row"><label>Start</label><MonthPicker v-model="start" :required="true" /></div>
        <div class="row"><label>Sale Date</label><MonthPicker v-model="saleDate" :min="start" /></div>
      </template>
      <template v-else-if="type === 'income' || type === 'expenditure'">
        <div class="row"><label>Start</label><MonthPicker v-model="start" :required="true" /></div>
        <div class="row"><label>End</label><MonthPicker v-model="end" :min="start" /></div>
      </template>
      <template v-else-if="type === 'liability'">
        <div class="row"><label>Start</label><MonthPicker v-model="start" :required="true" /></div>
      </template>
      <template v-else-if="type === 'event'">
        <div class="row"><label>Date</label><MonthPicker v-model="start" :required="true" /></div>
      </template>
    </div>

    <!-- Step: amounts -->
    <div v-else-if="currentStep === 'amounts'" class="step">
      <template v-if="type === 'asset'">
        <div class="row"><label>Start Value (£)</label><input v-model.number="startValue" type="number" min="0" :step="STEP_LARGE" /></div>
        <div class="row"><label>Annual Growth Rate (%)</label><input v-model.number="annualGrowthRate" type="number" step="0.001" /></div>
      </template>
      <template v-else-if="type === 'investment'">
        <div class="row"><label>Start Value (£)</label><input v-model.number="startValue" type="number" min="0" :step="STEP_LARGE" /></div>
        <div class="row"><label>Annual Growth Rate (%)</label><input v-model.number="annualGrowthRate" type="number" step="0.001" /></div>
      </template>
      <template v-else-if="type === 'income'">
        <div class="row"><label>Monthly Amount (£)</label><input v-model.number="monthlyAmount" type="number" min="0" :step="STEP_SMALL" /></div>
        <div class="row"><label>Annual Growth Rate (%)</label><input v-model.number="annualGrowthRate" type="number" step="0.001" /></div>
      </template>
      <template v-else-if="type === 'expenditure'">
        <div class="row"><label>Monthly Amount (£)</label><input v-model.number="monthlyAmount" type="number" min="0" :step="STEP_SMALL" /></div>
        <div class="row"><label>Annual Growth Rate (%)</label><input v-model.number="annualGrowthRate" type="number" step="0.001" /></div>
      </template>
      <template v-else-if="type === 'event'">
        <div class="row">
          <label>Direction</label>
          <select v-model="direction">
            <option value="out">Money out</option>
            <option value="in">Money in</option>
          </select>
        </div>
        <div class="row"><label>Amount (£)</label><input v-model.number="eventAmount" type="number" min="0" :step="STEP_MEDIUM" /></div>
      </template>
      <template v-else-if="type === 'liability'">
        <div class="row"><label>Balance (£)</label><input v-model.number="balance" type="number" min="0" :step="STEP_LARGE" /></div>
        <div class="row"><label>Annual Interest Rate (%)</label><input v-model.number="annualInterestRate" type="number" step="0.001" /></div>
        <div class="row"><label>Monthly Repayment (£)</label><input v-model.number="monthlyRepayment" type="number" min="0" :step="STEP_SMALL" /></div>
      </template>
    </div>

    <!-- Step: contribution (Investment only) -->
    <div v-else-if="currentStep === 'contribution'" class="step">
      <div class="row"><label>Start</label><MonthPicker v-model="start" :required="true" /></div>
      <div class="row"><label>Contribution Start</label><MonthPicker v-model="contributionStart" :min="start" /></div>
      <div class="row"><label>Monthly Contribution (£)</label><input v-model.number="monthlyContribution" type="number" min="0" :step="STEP_SMALL" /></div>
      <div class="row"><label>Contribution Growth Rate (%)</label><input v-model.number="contributionGrowthRate" type="number" step="0.001" /></div>
      <div class="row"><label>Contribution End</label><MonthPicker v-model="contributionEnd" :min="contributionStart || start" /></div>
    </div>

    <!-- Step: drawdown (Investment only) -->
    <div v-else-if="currentStep === 'drawdown'" class="step">
      <div class="row"><label>Drawdown Start</label><MonthPicker v-model="drawdownStart" :min="start" /></div>
      <div class="row"><label>Monthly Drawdown (£)</label><input v-model.number="monthlyDrawdown" type="number" min="0" :step="STEP_SMALL" /></div>
      <div class="row"><label>Drawdown Growth Rate (%)</label><input v-model.number="drawdownGrowthRate" type="number" step="0.001" /></div>
    </div>

    <!-- Step: dated changes (Investment only) -->
    <div v-else class="step changes-step">
      <p class="hint">A sale takes money out of this investment on a date: a fixed amount or a percentage of what it holds, paid to cash or into another investment. A drawdown change sets a new monthly drawdown from its date.</p>
      <div v-for="(c, i) in changeRows" :key="c.key" class="change-row">
        <span class="change-kind">{{ c.kind === 'sale' ? 'Sale' : 'Drawdown' }}</span>
        <MonthPicker v-model="c.date" :min="start" class="change-date" />
        <template v-if="c.kind === 'sale'">
          <select v-model="c.mode" class="change-mode" aria-label="Amount or percentage">
            <option value="amount">£</option>
            <option value="percent">%</option>
          </select>
          <input v-model.number="c.value" class="change-value" type="number" min="0" :step="c.mode === 'percent' ? 1 : STEP_SMALL" aria-label="Sale size" />
          <select v-model="c.target" class="change-target" aria-label="Proceeds go to">
            <option value="">Cash</option>
            <option v-for="t in targetChoices" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
        </template>
        <input v-else v-model.number="c.value" class="change-value" type="number" min="0" :step="STEP_SMALL" aria-label="New monthly drawdown (£)" />
        <button type="button" class="remove-change" aria-label="Remove change" @click="changeRows.splice(i, 1)">✕</button>
      </div>
      <div class="row change-add">
        <button type="button" class="ghost add-sale" @click="addChange('sale')">+ Sale</button>
        <button type="button" class="ghost add-drawdown" @click="addChange('drawdown')">+ Drawdown change</button>
      </div>
    </div>

    <div class="nav">
      <button v-if="isEditing" type="button" class="reset" @click="cancel">Cancel</button>
      <template v-else>
        <button type="button" class="reset" @click="reset">Reset</button>
        <button type="button" class="reset done" @click="cancel">Done</button>
      </template>
      <button type="button" class="ghost" :disabled="step === 0" @click="back">← Back</button>
      <button v-if="!isLast" type="button" class="next" :disabled="!canAdvance" @click="next">Next →</button>
      <button v-else type="submit" class="add" :disabled="!isValid">{{ isEditing ? 'Save' : 'Add' }}</button>
    </div>
  </form>
</template>

<style scoped>
.item-form {
  background: #fff;
  border: 1px solid #ddd;
  border-radius: 6px;
  padding: 1.5rem;
  max-width: 480px;
}
.wizard-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 1.1rem;
}
h2 { margin: 0; font-size: 1.1rem; }
.progress { font-size: 0.75rem; color: #999; }
.step { min-height: 132px; }
.row {
  display: grid;
  grid-template-columns: 160px 1fr;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.6rem;
}
label { font-size: 0.85rem; color: #555; }
input, select {
  padding: 0.35rem 0.5rem;
  border: 1px solid #ccc;
  border-radius: 4px;
  font-size: 0.9rem;
  width: 100%;
  box-sizing: border-box;
}
.nav {
  display: flex;
  gap: 0.5rem;
  margin-top: 1rem;
}
.nav button {
  padding: 0.45rem 1.2rem;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.9rem;
}
.nav .ghost { margin-left: auto; }
.nav .next, .nav .add { color: #fff; }
.nav .next { background: #333; }
.nav .add { background: #1a5c3a; }
.nav .ghost { background: #f0f0f0; color: #555; }
.nav .reset { background: none; color: #999; padding-left: 0; }
.nav .reset:hover { color: #c00; }
.nav .done:hover { color: #1a5c3a; }
.nav button:disabled { background: #eee; color: #bbb; cursor: not-allowed; }
.nav .next:disabled, .nav .add:disabled { background: #ccc; color: #fff; }

.changes-step .hint { margin: 0 0 0.75rem; font-size: 0.85rem; opacity: 0.75; }
.change-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  align-items: center;
  margin-bottom: 0.6rem;
  padding-bottom: 0.6rem;
  border-bottom: 1px solid rgba(128, 128, 128, 0.2);
}
.change-row .change-date { flex: 0 0 9rem; }
.change-row .change-mode { flex: 0 0 4rem; width: 4rem; }
.change-row .change-value { flex: 0 0 6rem; width: 6rem; }
.change-row .change-target { flex: 1 1 10rem; min-width: 0; }
.change-row .change-kind { font-weight: 600; font-size: 0.85rem; width: 5rem; }
.change-row .remove-change { background: none; border: none; cursor: pointer; opacity: 0.6; }
.change-row .remove-change:hover { opacity: 1; }
.change-add { display: flex; gap: 0.5rem; }
</style>
