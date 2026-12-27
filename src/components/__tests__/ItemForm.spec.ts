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
