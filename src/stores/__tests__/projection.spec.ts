import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useProjectionStore } from '../projection'
import { fetchProjection } from '../../api/projection'
import { groupDepth } from '../../lib/groups'

// The store touches localStorage at creation (restore) and on change (auto-save).
const storage = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
})

vi.mock('../../api/projection', () => ({
  fetchProjection: vi.fn().mockResolvedValue({
    nominal: { netWorth: {}, cashPosition: {}, itemPositions: {}, itemFlows: {}, warnings: [] },
    realTerms: null,
  }),
}))

const STORAGE_KEY = 'fin-optics:plan'

const income = {
  type: 'income', id: 'x', name: 'Salary', description: '',
  start: '2026-01', monthlyAmount: 4000, annualGrowthRate: 0.03,
} as const

beforeEach(() => {
  storage.clear()
  vi.clearAllMocks()
  setActivePinia(createPinia())
})

describe('startingCash', () => {
  it('defaults to 0', () => {
    const store = useProjectionStore()
    expect(store.startingCash).toBe(0)
  })

  it('round-trips through the plan at version 4', () => {
    const store = useProjectionStore()
    store.startingCash = 5000
    const plan = store.toPlan()
    expect(plan.version).toBe(4)
    expect(plan.startingCash).toBe(5000)

    setActivePinia(createPinia())
    const fresh = useProjectionStore()
    fresh.applyPlan(plan)
    expect(fresh.startingCash).toBe(5000)
  })

  it('is sent on the projection request', async () => {
    const store = useProjectionStore()
    store.items = [{ ...income }]
    store.startingCash = 5000
    await store.runProjection()
    expect(vi.mocked(fetchProjection).mock.calls[0][0]).toMatchObject({ startingCash: 5000 })
  })
})

describe('legacy bank-account migration', () => {
  const v1Plan = {
    version: 1,
    items: [
      { type: 'bank-account', name: 'Monzo', description: '', startBalance: 5000 },
      { type: 'bank-account', name: 'Savings', description: '', startBalance: 2500 },
      { ...income },
    ],
    scenarios: [{ name: 'base', annualRate: 0.035 }],
    from: '2026-01', to: '2055-12', base: '2026-05',
  }

  it('applyPlan folds bank-account startBalances into startingCash and strips the items', () => {
    const store = useProjectionStore()
    store.applyPlan(v1Plan as never)
    expect(store.startingCash).toBe(7500)
    expect(store.items).toHaveLength(1)
    expect(store.items[0].type).toBe('income')
  })

  it('migrates a persisted v1 plan on store creation', () => {
    storage.set(STORAGE_KEY, JSON.stringify(v1Plan))
    const store = useProjectionStore()
    expect(store.startingCash).toBe(7500)
    expect(store.items).toHaveLength(1)
  })

  it('does not overwrite startingCash when a v2 plan has no bank-account items', () => {
    const store = useProjectionStore()
    store.applyPlan({ version: 2, startingCash: 1000, items: [{ ...income }] })
    expect(store.startingCash).toBe(1000)
    expect(store.items).toHaveLength(1)
  })
})

describe('ids and groups', () => {
  const salary = { type: 'income', name: 'Salary', description: '', start: '2026-01', monthlyAmount: 4000, annualGrowthRate: 0.03 } as const

  it('gives an item without an id one when added or loaded from an older plan', () => {
    const store = useProjectionStore()
    store.addItem({ ...salary } as never)
    store.applyPlan({ version: 2, items: [{ ...salary } as never, { ...salary } as never] })
    expect(store.items).toHaveLength(2)
    expect(store.items.every(i => !!i.id)).toBe(true)
    expect(store.items[0].id).not.toBe(store.items[1].id)
    expect(store.groups).toEqual([])
  })

  it('sends the id as the name so two items can share a name, and shows names for ids', async () => {
    const store = useProjectionStore()
    store.addItem({ ...salary, id: 'a' })
    store.addItem({ ...salary, id: 'b' })
    await store.runProjection()
    const sent = vi.mocked(fetchProjection).mock.calls[0][0].items
    expect(sent.map(i => i.name)).toEqual(['a', 'b'])
    expect(store.itemName('a')).toBe('Salary')
    expect(store.itemName('zzz')).toBe('zzz')
  })

  it('creates, renames and nests groups within the depth cap', () => {
    const store = useProjectionStore()
    const a = store.addGroup('Retirement')!
    const b = store.addGroup('ISA', a.id)!
    const c = store.addGroup('Equities', b.id)!
    expect(store.addGroup('Too deep', c.id)).toBeNull()
    store.renameGroup(b.id, 'ISAs')
    expect(store.groups.find(g => g.id === b.id)?.name).toBe('ISAs')
    expect(store.setGroupParent(a.id, c.id)).toBe(false)
    expect(store.setGroupParent(c.id, null)).toBe(true)
    expect(store.groups.find(g => g.id === c.id)?.parentId).toBeUndefined()
  })

  it('puts an item in one group or none, and removing a group moves its contents up', () => {
    const store = useProjectionStore()
    const a = store.addGroup('A')!
    const b = store.addGroup('B', a.id)!
    store.addItem({ ...salary, id: 'i' })
    store.setItemGroup('i', b.id)
    store.setItemGroup('i', 'nope')
    expect(store.items[0].groupId).toBe(b.id)
    store.removeGroup(b.id)
    expect(store.items[0].groupId).toBe(a.id)
    store.setItemGroup('i', null)
    expect(store.items[0].groupId).toBeUndefined()
  })

  it('keeps groups through the plan and drops links to groups that do not exist', () => {
    const store = useProjectionStore()
    store.applyPlan({
      version: 3,
      groups: [{ id: 'g', name: 'G', parentId: 'missing' }],
      items: [{ ...salary, id: 'i', groupId: 'g' }, { ...salary, id: 'j', groupId: 'missing' }] as never,
    })
    expect(store.groups).toEqual([{ id: 'g', name: 'G' }])
    expect(store.items.map(i => i.groupId)).toEqual(['g', undefined])
    expect(store.toPlan().groups).toEqual([{ id: 'g', name: 'G' }])
  })
})

describe('loading a plan with a broken group tree', () => {
  const load = (groups: unknown[]) => {
    const store = useProjectionStore()
    store.applyPlan({ version: 3, groups: groups as never, items: [] })
    return store
  }

  it('repairs a parent loop instead of hanging', () => {
    const store = load([{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }])
    expect(store.groups.map(g => g.id).sort()).toEqual(['a', 'b'])
    expect(store.groups.some(g => !g.parentId)).toBe(true)
  })

  it('cuts a chain deeper than three levels back to the cap', () => {
    const store = load([
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B', parentId: 'a' },
      { id: 'c', name: 'C', parentId: 'b' },
      { id: 'd', name: 'D', parentId: 'c' },
    ])
    expect(store.groups.map(g => groupDepth(store.groups, g.id))).toEqual([1, 2, 3, 1])
  })

  it('gives a repeated group or item id a fresh one, keeping the first', () => {
    const store = useProjectionStore()
    const item = { type: 'expenditure', name: 'x', description: '', start: '2026-01', monthlyAmount: 1, annualGrowthRate: 0 }
    store.applyPlan({
      version: 3,
      groups: [{ id: 'g', name: 'First' }, { id: 'g', name: 'Second' }],
      items: [{ ...item, id: 'i', groupId: 'g' }, { ...item, id: 'i' }] as never,
    })
    expect(new Set(store.groups.map(g => g.id)).size).toBe(2)
    expect(store.groups[0].id).toBe('g')
    expect(new Set(store.items.map(i => i.id)).size).toBe(2)
    expect(store.items[0].id).toBe('i')
    expect(store.items[0].groupId).toBe('g')
  })
})

describe('collapsed groups', () => {
  it('are view state: toggled in the store, not saved in the plan', () => {
    const store = useProjectionStore()
    store.applyPlan({ version: 3, groups: [{ id: 'g', name: 'G' }], items: [] })
    store.toggleGroupCollapsed('g')
    expect(store.collapsedGroups.has('g')).toBe(true)
    expect(JSON.stringify(store.toPlan())).not.toMatch(/collapsed/i)
    store.toggleGroupCollapsed('g')
    expect(store.collapsedGroups.has('g')).toBe(false)
  })
})

describe('dropping onto groups', () => {
  const mk = (id: string, groupId?: string) => ({
    type: 'expenditure', id, name: id, description: '', start: '2026-01', monthlyAmount: 1, annualGrowthRate: 0,
    ...(groupId ? { groupId } : {}),
  }) as never

  function setup() {
    const store = useProjectionStore()
    store.applyPlan({
      version: 3,
      groups: [{ id: 'g1', name: 'G1' }, { id: 'g2', name: 'G2' }],
      items: [mk('a', 'g1'), mk('b', 'g2'), mk('c')],
    })
    return store
  }

  it('dropping on another item reorders and joins that item\'s group', () => {
    const store = setup()
    store.dropItem(0, { kind: 'item', index: 1 })
    expect(store.items.map(i => i.id)).toEqual(['b', 'a', 'c'])
    expect(store.items.find(i => i.id === 'a')?.groupId).toBe('g2')
  })

  it('dropping on an ungrouped item takes the item out of its group', () => {
    const store = setup()
    store.dropItem(0, { kind: 'item', index: 2 })
    expect(store.items.find(i => i.id === 'a')?.groupId).toBeUndefined()
  })

  it('dropping on a group header joins that group without reordering', () => {
    const store = setup()
    store.dropItem(2, { kind: 'group', id: 'g1' })
    expect(store.items.map(i => i.id)).toEqual(['a', 'b', 'c'])
    expect(store.items[2].groupId).toBe('g1')
  })

  it('dropping on the no-group target clears the group', () => {
    const store = setup()
    store.dropItem(0, { kind: 'none' })
    expect(store.items[0].groupId).toBeUndefined()
  })

  it('dropping a group on a group nests it, unless that would loop or pass the cap', () => {
    const store = setup()
    expect(store.dropGroup('g2', 'g1')).toBe(true)
    expect(store.groups.find(g => g.id === 'g2')?.parentId).toBe('g1')
    expect(store.dropGroup('g1', 'g2')).toBe(false)
    expect(store.dropGroup('g2', null)).toBe(true)
    expect(store.groups.find(g => g.id === 'g2')?.parentId).toBeUndefined()
  })
})

describe('wrapper tags from before groups', () => {
  it('become groups when a plan is loaded', () => {
    const store = useProjectionStore()
    const inv = (id: string, wrapper: string) => ({
      type: 'investment', id, name: id, description: '', start: '2026-01', startValue: 1, annualGrowthRate: 0, wrapper, tranche: 'T',
    }) as never
    store.applyPlan({ version: 2, items: [inv('a', 'ISA'), inv('b', 'ISA'), inv('c', 'SIPP')] })
    expect(store.groups.map(g => g.name)).toEqual(['ISA', 'SIPP'])
    expect(store.items.map(i => i.groupId)).toEqual([store.groups[0].id, store.groups[0].id, store.groups[1].id])
    expect(store.items.every(i => !('wrapper' in i))).toBe(true)
  })
})

describe('dated changes to an investment', () => {
  const isa = {
    type: 'investment', id: 'isa', name: 'ISA', description: '',
    start: '2026-01', startValue: 10000, annualGrowthRate: 0.05,
  } as const
  const cash = { ...isa, id: 'cash', name: 'ISA cash', startValue: 0, annualGrowthRate: 0 }
  const sale = { kind: 'sale', date: '2027-06', percent: 25, target: 'cash' } as const
  const stepDown = { kind: 'drawdown', date: '2030-01', monthlyDrawdown: 800 } as const

  function loaded(...items: object[]) {
    const store = useProjectionStore()
    store.applyPlan({ items: items as never })
    return store
  }

  it('saves and loads the changes with the plan', () => {
    const store = loaded({ ...isa, changes: [sale, stepDown] }, cash)
    const plan = store.toPlan()

    setActivePinia(createPinia())
    const fresh = useProjectionStore()
    fresh.applyPlan(JSON.parse(JSON.stringify(plan)))
    expect(fresh.items.find(i => i.id === 'isa')).toMatchObject({ changes: [sale, stepDown] })
  })

  it('loads an older plan with no changes', () => {
    const store = loaded(isa)
    expect(store.items[0]).not.toHaveProperty('changes')
  })

  it('drops a change of an unknown kind and keeps the rest', () => {
    const store = loaded({ ...isa, changes: [{ kind: 'gift', date: '2027-01' }, stepDown] }, cash)
    expect((store.items[0] as { changes: unknown[] }).changes).toEqual([stepDown])
  })

  it('sends a sale to cash when its target is missing, itself, or not an investment', () => {
    const store = loaded({
      ...isa,
      changes: [
        { ...sale, target: 'nowhere' },
        { ...sale, target: 'isa' },
        { ...sale, target: 'pay' },
      ],
    }, { ...income, id: 'pay' })
    const changes = (store.items[0] as { changes: { target?: string }[] }).changes
    expect(changes.map(c => c.target)).toEqual([undefined, undefined, undefined])
  })

  it('keeps a sale that points at another investment', () => {
    const store = loaded({ ...isa, changes: [sale] }, cash)
    expect((store.items[0] as { changes: { target?: string }[] }).changes[0].target).toBe('cash')
  })

  it('removing a sale target moves its sales to cash and says so', () => {
    const store = loaded({ ...isa, changes: [sale, { ...sale, date: '2028-06' }] }, cash)
    store.removeItem(1)
    expect((store.items[0] as { changes: { target?: string }[] }).changes.map(c => c.target))
      .toEqual([undefined, undefined])
    expect(store.notice).toContain('ISA cash')
    expect(store.notice).toContain('2')
  })

  it('removing an item no sale points at gives no notice', () => {
    const store = loaded({ ...isa, changes: [sale] }, cash, { ...income, id: 'pay' })
    store.removeItem(2)
    expect(store.notice).toBeNull()
  })

  it('sends the changes to the API, with the target as the item id', async () => {
    const store = loaded({ ...isa, changes: [sale, stepDown] }, cash)
    await store.runProjection()
    const sent = vi.mocked(fetchProjection).mock.calls[0][0].items
    expect(sent[0]).toMatchObject({ name: 'isa', changes: [sale, stepDown] })
  })

  it('shows names, not ids, when the API rejects a loop', async () => {
    vi.mocked(fetchProjection).mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { error: "Sales form a loop: isa -> cash -> isa" } },
    })
    const store = loaded({ ...isa, changes: [sale] }, cash)
    await store.runProjection()
    expect(store.error).toBe('Sales form a loop: ISA -> ISA cash -> ISA')
  })
})
