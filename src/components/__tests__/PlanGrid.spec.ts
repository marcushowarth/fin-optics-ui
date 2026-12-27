// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useProjectionStore } from '../../stores/projection'
import PlanGrid from '../PlanGrid.vue'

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

function setup(groups: { id: string; name: string; parentId?: string }[], items: unknown[]) {
  localStorage.clear()
  setActivePinia(createPinia())
  const store = useProjectionStore()
  store.applyPlan({ version: 3, groups, items: items as never })
  const wrapper = mount(PlanGrid)
  return { store, wrapper }
}

const groupRows = (w: ReturnType<typeof mount>) => w.findAll('tr.group-row')

beforeEach(() => localStorage.clear())

describe('PlanGrid groups', () => {
  it('shows group rows with item counts and the items under them', () => {
    const { wrapper } = setup([{ id: 'g', name: 'ISA' }], [mk('a', 'g'), mk('b', 'g'), mk('c')])
    const rows = groupRows(wrapper)
    expect(rows).toHaveLength(1)
    expect(rows[0].find('.group-count').text()).toBe('2 items')
    expect(wrapper.findAll('tbody tr')).toHaveLength(1 + 3)
  })

  it('collapsing a group hides its items and the toggle says so', async () => {
    const { wrapper } = setup([{ id: 'g', name: 'ISA' }], [mk('a', 'g'), mk('c')])
    await wrapper.find('button.toggle').trigger('click')
    expect(wrapper.findAll('tbody tr')).toHaveLength(1 + 1)
    expect(wrapper.find('button.toggle').attributes('aria-label')).toBe('Expand group')
  })

  it('disables add-subgroup on a group at the depth cap and not above it', () => {
    const { wrapper } = setup(
      [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', parentId: 'a' }, { id: 'c', name: 'C', parentId: 'b' }],
      [],
    )
    const add = groupRows(wrapper).map(r => r.find('button[aria-label="Add subgroup"]').attributes('disabled') !== undefined)
    expect(add).toEqual([false, false, true])
  })

  it('adds a top-level group from the + Group button', async () => {
    const { wrapper, store } = setup([], [])
    await wrapper.find('button.add-group').trigger('click')
    expect(store.groups).toHaveLength(1)
    expect(store.groups[0].parentId).toBeUndefined()
  })

  it('removing a group asks first, then moves its items up', async () => {
    const { wrapper, store } = setup(
      [{ id: 'p', name: 'P' }, { id: 'g', name: 'G', parentId: 'p' }],
      [mk('a', 'g')],
    )
    const gRow = () => groupRows(wrapper)[1]
    await gRow().find('button[aria-label="Remove group"]').trigger('click')
    expect(store.groups).toHaveLength(2)
    expect(gRow().text()).toContain('Remove group?')
    await gRow().find('button[aria-label="Confirm remove group"]').trigger('click')
    expect(store.groups.map(g => g.id)).toEqual(['p'])
    expect(store.items[0].groupId).toBe('p')
  })

  it('cancelling the remove leaves the group alone', async () => {
    const { wrapper, store } = setup([{ id: 'g', name: 'G' }], [])
    await groupRows(wrapper)[0].find('button[aria-label="Remove group"]').trigger('click')
    await groupRows(wrapper)[0].find('button[aria-label="Cancel remove group"]').trigger('click')
    expect(store.groups).toHaveLength(1)
    expect(groupRows(wrapper)[0].text()).not.toContain('Remove group?')
  })

  it('renames a group from its name field, ignoring a blank name', async () => {
    const { wrapper, store } = setup([{ id: 'g', name: 'G' }], [])
    const input = groupRows(wrapper)[0].find('input.group-name')
    await input.setValue('Holidays')
    expect(store.groups[0].name).toBe('Holidays')
    await input.setValue('   ')
    expect(store.groups[0].name).toBe('Holidays')
  })
})

describe('PlanGrid drag and drop', () => {
  it('dragging an item by its handle onto a group row puts it in the group', async () => {
    const { wrapper, store } = setup([{ id: 'g', name: 'G' }], [mk('a'), mk('b')])
    const itemRow = wrapper.findAll('tbody tr').find(r => r.find('input.name:not(.group-name)').exists())!
    await itemRow.find('.handle').trigger('dragstart')
    await groupRows(wrapper)[0].trigger('dragover')
    await groupRows(wrapper)[0].trigger('drop')
    expect(store.items.find(i => i.id === 'a')?.groupId).toBe('g')
  })

  it('shows the no-group target while dragging, and dropping there clears the group', async () => {
    const { wrapper, store } = setup([{ id: 'g', name: 'G' }], [mk('a', 'g')])
    expect(wrapper.find('tr.no-group-row').exists()).toBe(false)
    const itemRow = wrapper.findAll('tbody tr').find(r => r.find('input.name:not(.group-name)').exists())!
    await itemRow.find('.handle').trigger('dragstart')
    const none = wrapper.find('tr.no-group-row')
    expect(none.exists()).toBe(true)
    await none.trigger('dragover')
    await none.trigger('drop')
    expect(store.items[0].groupId).toBeUndefined()
    expect(wrapper.find('tr.no-group-row').exists()).toBe(false)
  })

  it('dragging a group onto another nests it; a drop that would pass the cap is not accepted', async () => {
    const { wrapper, store } = setup(
      [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C', parentId: 'b' }, { id: 'd', name: 'D', parentId: 'c' }],
      [],
    )
    // Drag A onto D: A would be depth 4, refused.
    const rows = () => groupRows(wrapper)
    const named = (n: string) => rows().find(r => (r.find('input.group-name').element as HTMLInputElement).value === n)!
    await named('A').find('.handle').trigger('dragstart')
    await named('D').trigger('drop')
    expect(store.groups.find(g => g.id === 'a')?.parentId).toBeUndefined()
    // Drag A onto B: depth 2, accepted.
    await named('A').find('.handle').trigger('dragstart')
    await named('B').trigger('drop')
    expect(store.groups.find(g => g.id === 'a')?.parentId).toBe('b')
  })
})

describe('PlanGrid group roll-up totals', () => {
  const groups = [{ id: 'p', name: 'Pensions' }, { id: 'c', name: 'Cash', parentId: 'p' }]
  const inv = (id: string, groupId?: string) => ({
    type: 'asset', id, name: id, description: '', start: '2026-01', startValue: 1, annualGrowthRate: 0,
    ...(groupId ? { groupId } : {}),
  }) as never
  const withResult = (store: ReturnType<typeof useProjectionStore>, positions: Record<string, Record<string, number>>, flows: Record<string, Record<string, number>> = {}) => {
    store.result = {
      nominal: { netWorth: {}, cashPosition: {}, itemPositions: positions, itemFlows: flows, warnings: [] },
      realTerms: null,
    }
  }

  it('shows the value of everything beneath a group, subgroups included', async () => {
    const { wrapper, store } = setup(groups, [inv('a', 'p'), inv('b', 'c'), inv('z')])
    withResult(store, { a: { '2026-01': 1000, '2026-02': 1100 }, b: { '2026-01': 250 }, z: { '2026-01': 99999 } })
    await wrapper.vm.$nextTick()
    const [p, c] = groupRows(wrapper)
    expect(p.find('.group-value').text()).toBe('£1,250')
    expect(c.find('.group-value').text()).toBe('£250')
  })

  it('shows the monthly flow beside it, separately', async () => {
    const { wrapper, store } = setup(groups, [inv('a', 'p'), inv('b', 'c')])
    withResult(store, { a: { '2026-01': 1000 }, b: { '2026-01': 250 } }, { a: { '2026-01': -40 }, b: { '2026-01': 15 } })
    await wrapper.vm.$nextTick()
    const p = groupRows(wrapper)[0]
    expect(p.find('.group-value').text()).toBe('£1,250')
    expect(p.find('.group-flow').text()).toBe('-£25 a month')
  })

  it('still shows the totals when the group is collapsed', async () => {
    const { wrapper, store } = setup(groups, [inv('a', 'p')])
    withResult(store, { a: { '2026-01': 1000 } })
    await wrapper.vm.$nextTick()
    await wrapper.find('button.toggle').trigger('click')
    expect(groupRows(wrapper)[0].find('.group-value').text()).toBe('£1,000')
  })

  it('shows no figure for a group with nothing to total', async () => {
    const { wrapper, store } = setup(groups, [inv('a', 'p')])
    expect(groupRows(wrapper)[0].find('.group-value').exists()).toBe(false)
    withResult(store, {})
    await wrapper.vm.$nextTick()
    expect(groupRows(wrapper)[0].find('.group-value').exists()).toBe(false)
    expect(groupRows(wrapper)[0].find('.group-flow').exists()).toBe(false)
  })

  it('changes when the projection changes', async () => {
    const { wrapper, store } = setup(groups, [inv('a', 'p')])
    withResult(store, { a: { '2026-01': 1000 } })
    await wrapper.vm.$nextTick()
    withResult(store, { a: { '2026-01': 2000 } })
    await wrapper.vm.$nextTick()
    expect(groupRows(wrapper)[0].find('.group-value').text()).toBe('£2,000')
  })
})
