import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { fetchProjection } from '../api/projection'
import type { FinancialItem, ItemGroup, ProjectionResponse, ScenarioDefinition } from '../types'
import { migrateWrappers } from '../lib/holdingsImport'
import { breakdownLevels as breakdownLevelsOf } from '../lib/breakdown'
import { cleanChanges, clearTarget } from '../lib/changes'
import { canSetParent, createGroup, newId, removeGroup as removeGroupFrom, repairGroups } from '../lib/groups'

const STORAGE_KEY = 'fin-optics:plan'
const PLAN_VERSION = 4

// The portable shape of a plan — items + assumptions. Shared by localStorage
// auto-save and JSON file import/export, so a saved file and a refresh restore
// the same state. Transient state (results, loading, edit cursor) is excluded.
export interface Plan {
  version: number
  items: FinancialItem[]
  groups: ItemGroup[]
  scenarios: ScenarioDefinition[]
  from: string
  to: string
  base: string
  startingCash: number
  dateOfBirth: string
  showAge: boolean
}

export const useProjectionStore = defineStore('projection', () => {
  const items = ref<FinancialItem[]>([])
  const groups = ref<ItemGroup[]>([])
  // Which groups are folded in the list and timeline. View state: not in the plan.
  // Which level the chart breakdowns group by (0 = items). View state, not in the plan.
  const breakdownLevel = ref(0)
  const breakdownLevels = computed(() => breakdownLevelsOf(groups.value, items.value))
  // The chosen level, held to what exists now (groups may have been removed).
  const activeBreakdownLevel = computed(() => Math.min(breakdownLevel.value, breakdownLevels.value))
  const collapsedGroups = ref(new Set<string>())
  const scenarios = ref<ScenarioDefinition[]>([
    { name: 'low',  annualRate: 0.02 },
    { name: 'base', annualRate: 0.035 },
    { name: 'high', annualRate: 0.06 },
  ])
  const from = ref('2026-01')
  const to   = ref('2055-12')
  const base = ref('2026-05')
  const startingCash = ref(0)
  const dateOfBirth = ref('')
  const showAge = ref(false)

  const result = ref<ProjectionResponse | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  // A short message about something the store did on its own (shown until dismissed).
  const notice = ref<string | null>(null)
  const editingIndex = ref<number | null>(null)
  const adding = ref(false)

  const hasWarnings = computed(() => (result.value?.nominal.warnings.length ?? 0) > 0)
  const formOpen = computed(() => editingIndex.value !== null || adding.value)

  async function runProjection() {
    if (items.value.length === 0) return
    loading.value = true
    error.value = null
    try {
      result.value = await fetchProjection({
        from: from.value,
        to: to.value,
        base: base.value,
        startingCash: startingCash.value,
        // The API only calculates: it keys results by the item's name, so send the
        // id as the name and read results back by id. Names may then repeat.
        items: items.value.map(i => ({ ...i, name: i.id })),
        scenarios: scenarios.value,
      })
    } catch (e) {
      error.value = apiMessage(e) ?? (e instanceof Error ? e.message : 'Projection failed')
    } finally {
      loading.value = false
    }
  }

  // The API explains a rejected plan in `error`, in terms of item names, which are our ids.
  function apiMessage(e: unknown): string | null {
    const text = (e as { response?: { data?: { error?: unknown } } })?.response?.data?.error
    if (typeof text !== 'string') return null
    return items.value.reduce((msg, i) => msg.split(i.id).join(i.name), text)
  }

  function dismissNotice() {
    notice.value = null
  }

  // Name to show for an id in results (falls back to the id itself).
  function itemName(id: string): string {
    return items.value.find(i => i.id === id)?.name ?? id
  }

  function addItem(item: FinancialItem) {
    items.value.push(item.id ? item : { ...item, id: newId() })
  }

  // ---- Groups ----

  function addGroup(name: string, parentId: string | null = null): ItemGroup | null {
    const made = createGroup(groups.value, name, parentId)
    if (made) groups.value.push(made)
    return made
  }

  function toggleGroupCollapsed(id: string) {
    const next = new Set(collapsedGroups.value)
    if (!next.delete(id)) next.add(id)
    collapsedGroups.value = next
  }

  function renameGroup(id: string, name: string) {
    const g = groups.value.find(x => x.id === id)
    if (g) g.name = name
  }

  function removeGroup(id: string) {
    const out = removeGroupFrom(groups.value, items.value, id)
    groups.value = out.groups
    items.value = out.items
  }

  // Returns false (and changes nothing) if the move would loop or pass the depth cap.
  function setGroupParent(id: string, parentId: string | null): boolean {
    if (!canSetParent(groups.value, id, parentId)) return false
    const g = groups.value.find(x => x.id === id)
    if (!g) return false
    if (parentId === null) delete g.parentId
    else g.parentId = parentId
    return true
  }

  type DropTarget = { kind: 'item'; index: number } | { kind: 'group'; id: string } | { kind: 'none' }

  // Dropping an item: on another item it takes that item's place and group; on a
  // group header it joins the group; on the no-group target it leaves its group.
  function dropItem(fromIndex: number, target: DropTarget) {
    const moved = items.value[fromIndex]
    if (!moved) return
    if (target.kind === 'item') {
      const groupId = items.value[target.index]?.groupId
      moveItem(fromIndex, target.index)
      setItemGroup(moved.id, groupId ?? null)
    } else if (target.kind === 'group') {
      setItemGroup(moved.id, target.id)
    } else {
      setItemGroup(moved.id, null)
    }
  }

  function dropGroup(id: string, parentId: string | null): boolean {
    return setGroupParent(id, parentId)
  }

  function setItemGroup(itemId: string, groupId: string | null) {
    const i = items.value.find(x => x.id === itemId)
    if (!i) return
    if (groupId === null) delete i.groupId
    else if (groups.value.some(x => x.id === groupId)) i.groupId = groupId
  }

  function updateItem(index: number, item: FinancialItem) {
    items.value[index] = item
  }

  function removeItem(index: number) {
    const [removed] = items.value.splice(index, 1)
    notice.value = null
    if (removed) {
      const { items: updated, cleared } = clearTarget(items.value, removed.id)
      if (cleared > 0) {
        items.value = updated
        notice.value = `${cleared} sale${cleared === 1 ? '' : 's'} that went into "${removed.name}" now go to cash`
      }
    }
    if (editingIndex.value === index) editingIndex.value = null
    else if (editingIndex.value !== null && editingIndex.value > index) editingIndex.value--
  }

  // Reorder an item; the array order is the plan order, so it persists and
  // exports automatically. Keep the edit cursor pointed at the same item.
  function moveItem(from: number, to: number) {
    if (to < 0 || to >= items.value.length || from === to) return
    const [moved] = items.value.splice(from, 1)
    items.value.splice(to, 0, moved)
    const e = editingIndex.value
    if (e !== null) {
      if (e === from) editingIndex.value = to
      else {
        const afterRemoval = e > from ? e - 1 : e
        editingIndex.value = afterRemoval >= to ? afterRemoval + 1 : afterRemoval
      }
    }
  }

  function startEdit(index: number) {
    editingIndex.value = index
  }

  function startAdd() {
    adding.value = true
  }

  // Closes whichever form is open — edit or add.
  function cancelEdit() {
    editingIndex.value = null
    adding.value = false
  }

  // ---- Plan serialization (used by persistence + import/export) ----

  function toPlan(): Plan {
    return {
      version: PLAN_VERSION,
      items: items.value,
      groups: groups.value,
      scenarios: scenarios.value,
      from: from.value,
      to: to.value,
      base: base.value,
      startingCash: startingCash.value,
      dateOfBirth: dateOfBirth.value,
      showAge: showAge.value,
    }
  }

  // Apply a (possibly partial / untrusted) plan, field by field — a malformed
  // or older file replaces only the fields it validly carries.
  // v1 plans modelled liquidity as bank-account items; fold their balances
  // into startingCash and drop them (the API no longer accepts the type).
  function applyPlan(plan: Partial<Plan> | null | undefined) {
    if (Array.isArray(plan?.items)) {
      const legacy = plan.items.filter(
        (i): i is FinancialItem & { startBalance?: number } =>
          (i as { type?: string })?.type === 'bank-account',
      )
      if (legacy.length > 0) {
        items.value = plan.items.filter(i => !legacy.includes(i))
        startingCash.value = legacy.reduce((sum, b) => sum + (Number(b.startBalance) || 0), 0)
      } else {
        items.value = plan.items
      }
      // Plans from before ids existed: give every item one.
      const used = new Set<string>()
      items.value = items.value.map(i => {
        const out = i.id && !used.has(i.id) ? i : { ...i, id: newId() }
        used.add(out.id)
        return out
      })
    }
    if (Array.isArray(plan?.groups)) {
      groups.value = plan.groups.filter(g => g && typeof g.id === 'string' && typeof g.name === 'string')
    } else if (Array.isArray(plan?.items)) {
      groups.value = []
    }
    items.value = cleanChanges(items.value)
    // Plans imported before groups existed tagged items with a wrapper; make those groups.
    const migrated = migrateWrappers(items.value, groups.value)
    items.value = migrated.items
    groups.value = migrated.groups
    // Drop links to groups that don't exist.
    const known = new Set(groups.value.map(g => g.id))
    items.value = items.value.map(i => {
      if (!i.groupId || known.has(i.groupId)) return i
      const { groupId: _gone, ...rest } = i
      return rest as FinancialItem
    })
    groups.value = repairGroups(groups.value)
    if (Array.isArray(plan?.scenarios)) scenarios.value = plan.scenarios
    if (typeof plan?.from === 'string') from.value = plan.from
    if (typeof plan?.to === 'string') to.value = plan.to
    if (typeof plan?.base === 'string') base.value = plan.base
    if (typeof plan?.startingCash === 'number') startingCash.value = plan.startingCash
    if (typeof plan?.dateOfBirth === 'string') dateOfBirth.value = plan.dateOfBirth
    if (typeof plan?.showAge === 'boolean') showAge.value = plan.showAge
    editingIndex.value = null
  }

  function exportPlan(): string {
    return JSON.stringify(toPlan(), null, 2)
  }

  function importPlan(json: string) {
    applyPlan(JSON.parse(json))
  }

  // ---- localStorage persistence ----
  // Restore on load, then auto-save the plan on any change so a refresh keeps it.

  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) applyPlan(JSON.parse(raw))
  } catch {
    // corrupt or unavailable storage — start fresh, non-fatal
  }

  watch([items, groups, scenarios, from, to, base, startingCash, dateOfBirth, showAge], () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toPlan()))
    } catch {
      // storage full or unavailable — non-fatal
    }
  }, { deep: true })

  return { notice, dismissNotice, items, groups, collapsedGroups, breakdownLevel, breakdownLevels, activeBreakdownLevel, toggleGroupCollapsed, itemName, addGroup, renameGroup, removeGroup, setGroupParent, setItemGroup, dropItem, dropGroup, scenarios, from, to, base, startingCash, dateOfBirth, showAge, result, loading, error, editingIndex, adding, formOpen, hasWarnings, runProjection, addItem, updateItem, removeItem, moveItem, startEdit, startAdd, cancelEdit, toPlan, applyPlan, exportPlan, importPlan }
})
