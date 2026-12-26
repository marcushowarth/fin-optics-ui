// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useProjectionStore } from '../../stores/projection'
import PlanTimeline from '../PlanTimeline.vue'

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

const mk = (id: string, groupId?: string) => ({
  type: 'expenditure', id, name: id, description: '', start: '2026-01', monthlyAmount: 1, annualGrowthRate: 0,
  ...(groupId ? { groupId } : {}),
}) as never

function setup() {
  storage.clear()
  setActivePinia(createPinia())
  const store = useProjectionStore()
  store.applyPlan({
    version: 3,
    groups: [{ id: 'p', name: 'P' }, { id: 'g', name: 'G', parentId: 'p' }],
    items: [mk('a', 'g'), mk('b', 'p'), mk('c')],
  })
  const wrapper = mount(PlanTimeline)
  return { store, wrapper }
}

const labelCount = (w: ReturnType<typeof mount>) => w.findAll('.labels-col .label-row').length
const barRowCount = (w: ReturnType<typeof mount>) => w.findAll('.bars-area .timeline-row').length

beforeEach(() => storage.clear())

describe('PlanTimeline groups', () => {
  it('has one bar row for every label row, groups included', () => {
    const { wrapper } = setup()
    expect(labelCount(wrapper)).toBe(5)
    expect(barRowCount(wrapper)).toBe(5)
  })

  it('stays aligned when a group is collapsed, and the list view shares the state', async () => {
    const { wrapper, store } = setup()
    await wrapper.find('.group-label button.toggle').trigger('click')
    expect(store.collapsedGroups.has('p')).toBe(true)
    expect(labelCount(wrapper)).toBe(2)
    expect(barRowCount(wrapper)).toBe(2)
  })

  it('dropping an item on a group label puts it in the group', async () => {
    const { wrapper, store } = setup()
    const itemLabel = wrapper.findAll('.labels-col .label-row').find(r => r.text().includes('c'))!
    await itemLabel.find('.handle').trigger('dragstart')
    const groupLabel = wrapper.findAll('.group-label')[1]
    await groupLabel.trigger('dragover')
    await groupLabel.trigger('drop')
    expect(store.items.find(i => i.id === 'c')?.groupId).toBe('g')
  })
})
