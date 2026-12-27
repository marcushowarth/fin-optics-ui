// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'
import { useProjectionStore } from '../../stores/projection'
import ItemForm from '../ItemForm.vue'

// Node's own localStorage shadows jsdom's and is missing without a file, so stub it as the store spec does.
const storage = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
  clear: () => storage.clear(),
})

vi.mock('../../api/projection', () => ({
  fetchProjection: vi.fn().mockResolvedValue({
    nominal: { netWorth: {}, cashPosition: {}, itemPositions: {}, itemFlows: {}, warnings: [] },
    realTerms: null,
  }),
}))

const groups = [
  { id: 'r', name: 'Retirement' },
  { id: 'isa', name: 'ISA', parentId: 'r' },
  { id: 'h', name: 'House' },
]
const spend = {
  type: 'expenditure', id: 'e1', name: 'Bills', description: '', start: '2026-01', monthlyAmount: 100, annualGrowthRate: 0, groupId: 'h',
}
const invest = {
  type: 'investment', id: 'v1', name: 'ISA UK', description: 'BP', start: '2026-01', startValue: 1000, annualGrowthRate: 0.05,
  tranche: 'UK', groupId: 'isa',
}

function setup(items: unknown[]) {
  storage.clear()
  setActivePinia(createPinia())
  const store = useProjectionStore()
  store.applyPlan({ version: 3, groups, items: items as never })
  const wrapper = mount(ItemForm)
  return { store, wrapper }
}

// Walk the carousel to its last step.
async function toLastStep(wrapper: ReturnType<typeof mount>) {
  for (let n = 0; n < 6 && wrapper.find('button.next').exists(); n++) {
    await wrapper.find('button.next').trigger('click')
  }
}

const groupSelect = (w: ReturnType<typeof mount>) =>
  w.findAll('select').find(s => s.text().includes('None'))!

beforeEach(() => storage.clear())

describe('ItemForm group picker', () => {
  it('lists None first, then groups in tree order, nested ones indented', async () => {
    const { wrapper, store } = setup([spend])
    store.startEdit(0)
    await nextTick()
    const labels = groupSelect(wrapper).findAll('option').map(o => (o.element.textContent ?? '').replace(/\u00A0/g, '_'))
    expect(labels).toEqual(['None', 'Retirement', '__ISA', 'House'])
  })

  it('shows the item\'s group when editing', async () => {
    const { wrapper, store } = setup([spend])
    store.startEdit(0)
    await nextTick()
    expect((groupSelect(wrapper).element as HTMLSelectElement).value).toBe('h')
  })

  it('saves a changed group on the edited item', async () => {
    const { wrapper, store } = setup([spend])
    store.startEdit(0)
    await nextTick()
    await groupSelect(wrapper).setValue('isa')
    await toLastStep(wrapper)
    await wrapper.find('form').trigger('submit')
    expect(store.items[0].groupId).toBe('isa')
    expect(store.items[0].id).toBe('e1')
  })

  it('choosing None takes the item out of its group', async () => {
    const { wrapper, store } = setup([spend])
    store.startEdit(0)
    await nextTick()
    await groupSelect(wrapper).setValue('')
    await toLastStep(wrapper)
    await wrapper.find('form').trigger('submit')
    expect(store.items[0].groupId).toBeUndefined()
  })

  it('editing an imported investment keeps its tranche and group', async () => {
    const { wrapper, store } = setup([invest])
    store.startEdit(0)
    await nextTick()
    await toLastStep(wrapper)
    await wrapper.find('form').trigger('submit')
    expect(store.items[0]).toMatchObject({ tranche: 'UK', groupId: 'isa', id: 'v1' })
  })
})

// ---- Dated changes (card 1311) ----

// The real month picker wraps a date-picker library; a plain input stands in for it.
const MonthStub = {
  props: ['modelValue'],
  emits: ['update:modelValue'],
  template: '<input class="month" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
}

const holder = {
  type: 'investment', id: 'sipp', name: 'SIPP', description: '', start: '2026-01', startValue: 100000, annualGrowthRate: 0.04,
  groupId: 'r',
}
const cashTranche = {
  type: 'investment', id: 'cash', name: 'SIPP cash', description: '', start: '2026-01', startValue: 0, annualGrowthRate: 0,
  groupId: 'r',
}
const salary = {
  type: 'income', id: 'pay', name: 'Salary', description: '', start: '2026-01', monthlyAmount: 1000, annualGrowthRate: 0,
}

async function openChanges(items: unknown[], editIndex = 0) {
  storage.clear()
  setActivePinia(createPinia())
  const store = useProjectionStore()
  store.applyPlan({ version: 4, groups, items: items as never })
  const wrapper = mount(ItemForm, { global: { stubs: { MonthPicker: MonthStub } } })
  store.startEdit(editIndex)
  await nextTick()
  await toLastStep(wrapper)
  return { store, wrapper }
}

const rows = (w: ReturnType<typeof mount>) => w.findAll('.change-row')

describe('ItemForm dated changes', () => {
  it('an investment has a final step listing its changes in date order', async () => {
    const { wrapper } = await openChanges([
      { ...holder, changes: [
        { kind: 'sale', date: '2030-06', amount: 5000 },
        { kind: 'drawdown', date: '2028-01', monthlyDrawdown: 700 },
      ] },
      cashTranche,
    ])
    expect(wrapper.find('.progress').text()).toContain('Step 5/5')
    expect(rows(wrapper)).toHaveLength(2)
    expect((rows(wrapper)[0].find('input.month').element as HTMLInputElement).value).toBe('2028-01')
    expect(rows(wrapper)[0].text()).toContain('Drawdown')
    expect(rows(wrapper)[1].text()).toContain('Sale')
  })

  it('other item types have no changes step', async () => {
    const { wrapper } = await openChanges([salary])
    expect(wrapper.find('.progress').text()).toContain('Step 3/3')
    expect(wrapper.find('.changes-step').exists()).toBe(false)
  })

  it('a sale offers amount or percent, and proceeds to cash or another investment but not itself', async () => {
    const { wrapper } = await openChanges([holder, cashTranche, salary])
    await wrapper.find('.add-sale').trigger('click')

    const row = rows(wrapper)[0]
    expect(row.find('.change-mode').findAll('option').map(o => o.attributes('value'))).toEqual(['amount', 'percent'])
    const targets = row.find('.change-target').findAll('option').map(o => (o.element.textContent ?? '').trim())
    expect(targets).toEqual(['Cash', 'Retirement · SIPP cash'])
    expect((row.find('.change-target').element as HTMLSelectElement).value).toBe('')
  })

  it('saves a sale as a percentage into another investment', async () => {
    const { wrapper, store } = await openChanges([holder, cashTranche])
    await wrapper.find('.add-sale').trigger('click')
    const row = rows(wrapper)[0]
    await row.find('input.month').setValue('2031-06')
    await row.find('.change-mode').setValue('percent')
    await row.find('.change-value').setValue(25)
    await row.find('.change-target').setValue('cash')
    await wrapper.find('form').trigger('submit')

    expect((store.items[0] as { changes?: unknown }).changes)
      .toEqual([{ kind: 'sale', date: '2031-06', percent: 25, target: 'cash' }])
  })

  it('saves a fixed-amount sale to cash and a drawdown change, in date order', async () => {
    const { wrapper, store } = await openChanges([holder])
    await wrapper.find('.add-drawdown').trigger('click')
    await wrapper.find('.add-sale').trigger('click')
    const [dd, sale] = rows(wrapper)
    await dd.find('input.month').setValue('2035-01')
    await dd.find('.change-value').setValue(900)
    await sale.find('input.month').setValue('2032-03')
    await sale.find('.change-value').setValue(20000)
    await wrapper.find('form').trigger('submit')

    expect((store.items[0] as { changes?: unknown }).changes).toEqual([
      { kind: 'sale', date: '2032-03', amount: 20000 },
      { kind: 'drawdown', date: '2035-01', monthlyDrawdown: 900 },
    ])
  })

  it('removes a change', async () => {
    const { wrapper, store } = await openChanges([
      { ...holder, changes: [{ kind: 'sale', date: '2030-06', amount: 5000 }, { kind: 'sale', date: '2031-06', amount: 1 }] },
    ])
    await rows(wrapper)[0].find('.remove-change').trigger('click')
    await wrapper.find('form').trigger('submit')
    expect((store.items[0] as { changes?: { date: string }[] }).changes?.map(c => c.date)).toEqual(['2031-06'])
  })

  it('leaves out a change with no date or no amount', async () => {
    const { wrapper, store } = await openChanges([holder])
    await wrapper.find('.add-sale').trigger('click')
    await wrapper.find('form').trigger('submit')
    expect(store.items[0]).not.toHaveProperty('changes')
  })

  it('saving without touching the changes keeps them', async () => {
    const changes = [{ kind: 'sale', date: '2030-06', amount: 5000 }]
    const { wrapper, store } = await openChanges([{ ...holder, changes }])
    await wrapper.find('form').trigger('submit')
    expect((store.items[0] as { changes?: unknown }).changes).toEqual(changes)
  })
})
