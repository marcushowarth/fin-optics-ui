// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'
import { useProjectionStore } from '../../stores/projection'
import NetWorthChart from '../NetWorthChart.vue'
import CashPositionChart from '../CashPositionChart.vue'
import ProjectionChart from '../ProjectionChart.vue'

// Node's own localStorage shadows jsdom's and is missing without a file, so stub it as the store spec does.
const storage = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
  clear: () => storage.clear(),
})

vi.mock('../../api/projection', () => ({ fetchProjection: vi.fn().mockResolvedValue(null) }))

const item = (id: string, name: string, groupId?: string) => ({
  type: 'investment', id, name, description: '', start: '2026-01', startValue: 1, annualGrowthRate: 0,
  ...(groupId ? { groupId } : {}),
}) as never

const v = (x: number, y: number) => ({ '2026-01': x, '2026-02': y })

function setup(groups: { id: string; name: string; parentId?: string }[]) {
  storage.clear()
  setActivePinia(createPinia())
  const store = useProjectionStore()
  store.applyPlan({
    version: 3, groups,
    items: [item('a', 'ISA UK', 'isa'), item('b', 'ISA US', 'isa'), item('c', 'Flat', 'h'), item('d', 'Cash')],
  })
  store.result = {
    nominal: {
      netWorth: v(18, 28),
      cashPosition: v(1, 2),
      itemPositions: { a: v(1, 2), b: v(10, 20), c: v(5, 5), d: v(2, 1) },
      itemFlows: { a: v(1, 1), b: v(2, 2), c: v(-3, -3) },
      warnings: [],
    },
    realTerms: null,
  } as never
  return store
}

const GROUPS = [
  { id: 'r', name: 'Retirement' },
  { id: 'isa', name: 'ISA', parentId: 'r' },
  { id: 'h', name: 'House' },
]

const names = (w: ReturnType<typeof mount>) =>
  (w.findComponent(ProjectionChart).props('series') as { name: string }[]).map(s => s.name)

const showBreakdown = (w: ReturnType<typeof mount>) => w.find('button.granular-btn').trigger('click')

beforeEach(() => storage.clear())

describe('Net Worth chart breakdown', () => {
  it('is by item until a level is chosen', async () => {
    setup(GROUPS)
    const w = mount(NetWorthChart, { global: { stubs: { ProjectionChart: true } } })
    await showBreakdown(w)
    expect(names(w)).toEqual(['ISA UK', 'ISA US', 'Flat', 'Cash'])
  })

  it('shows the groups at the chosen level, with ungrouped items kept as they are', async () => {
    setup(GROUPS)
    const w = mount(NetWorthChart, { global: { stubs: { ProjectionChart: true } } })
    await showBreakdown(w)
    await w.find('select.level-select').setValue('1')
    expect(names(w)).toEqual(['Retirement', 'House', 'Cash'])
  })
})

describe('level choice', () => {
  const stubs = { global: { stubs: { ProjectionChart: true } } }
  const options = (w: ReturnType<typeof mount>) => w.findAll('select.level-select option').map(o => o.text())

  it('is not offered when nothing is grouped', async () => {
    setup([])
    const w = mount(NetWorthChart, stubs)
    await showBreakdown(w)
    expect(w.find('select.level-select').exists()).toBe(false)
  })

  it('is not offered on the Total view', async () => {
    setup(GROUPS)
    const w = mount(NetWorthChart, stubs)
    expect(w.find('select.level-select').exists()).toBe(false)
  })

  it('offers by item plus one entry for each group level in use', async () => {
    const store = setup(GROUPS)
    store.items.push(item('e', 'Pot', 'isa'), item('f', 'Sub', 'sub'))
    store.groups.push({ id: 'sub', name: 'Sub', parentId: 'isa' })
    const w = mount(NetWorthChart, stubs)
    await showBreakdown(w)
    expect(options(w)).toEqual(['By item', 'Top level groups', 'Group level 2', 'Group level 3'])
  })

  it('applies to the Cash Position chart, using flows', async () => {
    setup(GROUPS)
    const w = mount(CashPositionChart, stubs)
    await showBreakdown(w)
    expect(names(w)).toEqual(['ISA UK', 'ISA US', 'Flat'])
    await w.find('select.level-select').setValue('1')
    const series = w.findComponent(ProjectionChart).props('series') as { name: string; data: number[] }[]
    expect(series.map(s => s.name)).toEqual(['Retirement', 'House'])
    expect(series[0].data).toEqual([3, 3])
    expect(series[1].data).toEqual([-3, -3])
  })

  it('does not change the Total view', async () => {
    const store = setup(GROUPS)
    store.breakdownLevel = 1
    const w = mount(NetWorthChart, stubs)
    expect(names(w)).toEqual(['Nominal'])
  })

  it('is one choice for both charts', async () => {
    setup(GROUPS)
    const nw = mount(NetWorthChart, stubs)
    const cash = mount(CashPositionChart, stubs)
    await showBreakdown(nw)
    await showBreakdown(cash)
    await nw.find('select.level-select').setValue('1')
    await nextTick()
    expect((cash.find('select.level-select').element as HTMLSelectElement).value).toBe('1')
    expect(names(cash)).toEqual(['Retirement', 'House'])
  })

  it('falls back to what exists when the chosen level has gone', async () => {
    const store = setup(GROUPS)
    store.breakdownLevel = 3
    const w = mount(NetWorthChart, stubs)
    await showBreakdown(w)
    expect(names(w)).toEqual(['ISA', 'Flat', 'Cash'])
    expect((w.find('select.level-select').element as HTMLSelectElement).value).toBe('2')
  })

  it('rebuilds the chart when the level changes, so old series do not linger', async () => {
    const store = setup(GROUPS)
    for (const chart of [NetWorthChart, CashPositionChart]) {
      store.breakdownLevel = 0
      const w = mount(chart, stubs)
      await showBreakdown(w)
      const before = w.findComponent(ProjectionChart).vm
      await w.find('select.level-select').setValue('1')
      expect(w.findComponent(ProjectionChart).vm).not.toBe(before)
    }
  })
})

