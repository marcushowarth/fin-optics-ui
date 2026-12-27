<script setup lang="ts">
import { ref, computed, onUnmounted } from 'vue'
import { useProjectionStore } from '../stores/projection'
import type { ItemType, FinancialItem } from '../types'
import { itemDetails, type DetailRow } from '../lib/itemDetails'
import { AMOUNT_STEP } from '../lib/amountStep'
import { MAX_GROUP_DEPTH, buildTree, canSetParent, firstMonthValue, flattenRows, groupTotals } from '../lib/groups'
import { formatCurrency } from '../format'

const store = useProjectionStore()

const TYPE_LABELS: Record<ItemType, string> = {
  'asset':        'Asset',
  'investment':   'Investment',
  'income':       'Income',
  'expenditure':  'Expenditure',
  'liability':    'Liability',
  'event':        'One-off',
}

// Which underlying property the shared Amount/Value column maps to, per type.
// Start, End and Rate are edited in the full item modal, not this grid.
const AMOUNT_FIELD: Record<ItemType, string | null> = {
  'asset': 'startValue', 'investment': 'startValue',
  'income': 'monthlyAmount', 'expenditure': 'monthlyAmount', 'liability': 'balance', 'event': 'amount',
}

function field(item: FinancialItem, name: string | null): unknown {
  return name ? (item as unknown as Record<string, unknown>)[name] : undefined
}

// Reuse the store update path: clone, set (or clear) one field, replace.
function setField(i: number, name: string | null, value: unknown) {
  if (!name) return
  const updated = { ...store.items[i] } as Record<string, unknown>
  if (value === undefined || value === '') delete updated[name]
  else updated[name] = value
  store.updateItem(i, updated as unknown as FinancialItem)
}

function onName(i: number, e: Event) {
  setField(i, 'name', (e.target as HTMLInputElement).value)
}
function onNumber(i: number, name: string | null, e: Event) {
  const raw = (e.target as HTMLInputElement).value
  if (raw === '') return
  setField(i, name, Number(raw))
}

// --- Groups: rows are a flattened tree (group header, its items, subgroups) ---
const rows = computed(() => flattenRows(buildTree(store.groups, store.items), store.collapsedGroups))

// Roll-up on each group header: what the group and everything beneath it is
// worth, and its net monthly flow, both in the first projected month.
const totals = computed(() => {
  const n = store.result?.nominal
  const t = groupTotals(store.groups, store.items, n?.itemPositions, n?.itemFlows)
  return Object.fromEntries(store.groups.map(g => [g.id, {
    value: firstMonthValue(t[g.id].positions),
    flow: firstMonthValue(t[g.id].flows),
  }]))
})
const indexOfItem = (item: FinancialItem) => store.items.findIndex(x => x.id === item.id)
const indent = (depth: number) => ({ paddingLeft: `${depth * 1.1}rem` })

function addTopGroup() {
  store.addGroup('New group')
}
function addSubgroup(id: string) {
  if (store.addGroup('New group', id) && store.collapsedGroups.has(id)) store.toggleGroupCollapsed(id)
}
function onGroupName(id: string, e: Event) {
  const name = (e.target as HTMLInputElement).value.trim()
  if (name) store.renameGroup(id, name)
}
const confirmingGroup = ref<string | null>(null)
function onRemoveGroup(id: string) {
  if (confirmingGroup.value === id) {
    confirmingGroup.value = null
    store.removeGroup(id)
  } else {
    confirmingGroup.value = id
    setTimeout(() => { if (confirmingGroup.value === id) confirmingGroup.value = null }, 3000)
  }
}

// Remove requires a second click on the same row within 3s, else it lapses.
const confirmingIndex = ref<number | null>(null)
let confirmTimeout: ReturnType<typeof setTimeout> | undefined

function onRemoveClick(i: number) {
  if (confirmingIndex.value === i) {
    clearTimeout(confirmTimeout)
    confirmingIndex.value = null
    store.removeItem(i)
    return
  }
  clearTimeout(confirmTimeout)
  confirmingIndex.value = i
  confirmTimeout = setTimeout(() => { confirmingIndex.value = null }, 3000)
}

// --- Drag-and-drop reordering (native HTML5, via the row handle) ---
const dragIndex = ref<number | null>(null)
const dragOverIndex = ref<number | null>(null)

function onDragStart(i: number, e: DragEvent) {
  dragIndex.value = i
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(i))
    // drag the whole row, not just the handle
    const row = (e.target as HTMLElement).closest('tr')
    if (row) e.dataTransfer.setDragImage(row, 0, 0)
  }
}
function onDragOver(i: number, e: DragEvent) {
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dragOverIndex.value = i
}
// An item row is a target for items (take its place and group) and for groups
// (nest into that item's group).
function onDrop(i: number) {
  if (dragIndex.value !== null && dragIndex.value !== i) store.dropItem(dragIndex.value, { kind: 'item', index: i })
  else if (dragGroupId.value !== null) store.dropGroup(dragGroupId.value, store.items[i]?.groupId ?? null)
  onDragEnd()
}
function onDragEnd() {
  dragIndex.value = null
  dragOverIndex.value = null
  dragGroupId.value = null
  dragOverGroupId.value = null
  dragOverNone.value = false
}

// Groups are dragged by their own handle. Dropping an item on a group header
// puts it in the group; dropping a group on one nests it, unless that would
// loop or pass the depth cap (then the header just doesn't accept the drop).
const dragGroupId = ref<string | null>(null)
const dragOverGroupId = ref<string | null>(null)
const dragOverNone = ref(false)

function onGroupDragStart(id: string, e: DragEvent) {
  dragGroupId.value = id
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
    const row = (e.target as HTMLElement).closest('tr')
    if (row) e.dataTransfer.setDragImage(row, 0, 0)
  }
}
function acceptsOnGroup(id: string): boolean {
  if (dragIndex.value !== null) return true
  return dragGroupId.value !== null && canSetParent(store.groups, dragGroupId.value, id)
}
function onGroupDragOver(id: string, e: DragEvent) {
  if (!acceptsOnGroup(id)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dragOverGroupId.value = id
}
function onGroupDrop(id: string) {
  if (!acceptsOnGroup(id)) return
  if (dragIndex.value !== null) store.dropItem(dragIndex.value, { kind: 'group', id })
  else if (dragGroupId.value !== null) store.dropGroup(dragGroupId.value, id)
  onDragEnd()
}
function onNoneDragOver(e: DragEvent) {
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dragOverNone.value = true
}
function onNoneDrop() {
  if (dragIndex.value !== null) store.dropItem(dragIndex.value, { kind: 'none' })
  else if (dragGroupId.value !== null) store.dropGroup(dragGroupId.value, null)
  onDragEnd()
}

// --- Full-detail hover tooltip -----------------------------------------------
// The Grid only surfaces Type/Name/Amount inline (Start, End, Rate etc. are
// edited in the full item modal — see AMOUNT_FIELD above). Marcus wants the
// rest visible on hover without opening that modal. Attached at row level:
// mouseenter/mouseleave don't bubble, so moving the cursor between cells
// (including the Name/Amount inputs) doesn't retrigger or cancel the hover —
// and the tooltip itself is a fixed, pointer-events:none overlay, so it can
// never intercept clicks/focus meant for those inputs.
const HOVER_DELAY_MS = 350
let hoverTimer: ReturnType<typeof setTimeout> | undefined
const hoveredIndex = ref<number | null>(null)
const tooltipPos = ref<{ x: number; y: number } | null>(null)
const tooltipRows = ref<DetailRow[]>([])

function onRowEnter(i: number, e: MouseEvent) {
  clearTimeout(hoverTimer)
  const x = e.clientX
  const y = e.clientY
  hoverTimer = setTimeout(() => {
    hoveredIndex.value = i
    tooltipPos.value = { x, y }
    tooltipRows.value = itemDetails(store.items[i])
  }, HOVER_DELAY_MS)
}
function onRowLeave() {
  clearTimeout(hoverTimer)
  hoveredIndex.value = null
  tooltipPos.value = null
}
onUnmounted(() => clearTimeout(hoverTimer))
</script>

<template>
  <details class="plan-grid" open>
    <summary>Items ({{ store.items.length }})</summary>
    <div class="grid-actions"><button class="add-group" @click="addTopGroup">+ Group</button></div>
    <p v-if="store.items.length === 0 && store.groups.length === 0" class="empty">No items yet.</p>
    <table v-else>
      <thead>
        <tr>
          <th></th>
          <th>Type</th>
          <th>Name</th>
          <th class="num">Amount / Value (£)</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        <template v-for="row in rows" :key="row.kind === 'group' ? `g-${row.group.id}` : `i-${row.item.id}`">
          <tr
            v-if="row.kind === 'group'" class="group-row"
            :class="{ dragging: dragGroupId === row.group.id, 'drop-into': dragOverGroupId === row.group.id && acceptsOnGroup(row.group.id) }"
            @dragover="onGroupDragOver(row.group.id, $event)" @dragleave="dragOverGroupId = null"
            @drop="onGroupDrop(row.group.id)" @dragend="onDragEnd"
          >
            <td class="handle-cell">
              <span class="handle" draggable="true" @dragstart="onGroupDragStart(row.group.id, $event)" aria-label="Drag group to nest it">⠿</span>
            </td>
            <td>
              <button class="toggle" :aria-label="row.collapsed ? 'Expand group' : 'Collapse group'" @click="store.toggleGroupCollapsed(row.group.id)">
                {{ row.collapsed ? '▸' : '▾' }}
              </button>
            </td>
            <td :style="indent(row.depth)">
              <input class="cell name group-name" type="text" :value="row.group.name" @change="onGroupName(row.group.id, $event)" />
            </td>
            <td class="num group-count">
              <span v-if="totals[row.group.id]?.value" class="group-value" :title="`In ${totals[row.group.id].value!.month}`">{{ formatCurrency(totals[row.group.id].value!.value, 0) }}</span>
              <span v-if="totals[row.group.id]?.flow" class="group-flow" :title="`In ${totals[row.group.id].flow!.month}`">{{ formatCurrency(totals[row.group.id].flow!.value, 0) }} a month</span>
              <span class="group-items">{{ row.itemCount }} item{{ row.itemCount === 1 ? '' : 's' }}</span>
            </td>
            <td class="actions">
              <template v-if="confirmingGroup === row.group.id">
                <span class="confirm-text">Remove group?</span>
                <button class="confirm-yes" aria-label="Confirm remove group" @click="onRemoveGroup(row.group.id)">✓</button>
                <button class="confirm-no" aria-label="Cancel remove group" @click="confirmingGroup = null">✕</button>
              </template>
              <template v-else>
                <button
                  class="edit" aria-label="Add subgroup" :disabled="row.depth + 2 > MAX_GROUP_DEPTH"
                  :title="row.depth + 2 > MAX_GROUP_DEPTH ? `Groups nest ${MAX_GROUP_DEPTH} levels at most` : 'Add subgroup'"
                  @click="addSubgroup(row.group.id)"
                >+</button>
                <button class="remove" aria-label="Remove group" title="Items and subgroups move up a level" @click="onRemoveGroup(row.group.id)">✕</button>
              </template>
            </td>
          </tr>
          <tr
            v-else
            :class="{ editing: store.editingIndex === indexOfItem(row.item), dragging: dragIndex === indexOfItem(row.item), 'drag-over': dragOverIndex === indexOfItem(row.item) && dragIndex !== indexOfItem(row.item) }"
            @dragover="onDragOver(indexOfItem(row.item), $event)" @drop="onDrop(indexOfItem(row.item))" @dragend="onDragEnd"
            @mouseenter="onRowEnter(indexOfItem(row.item), $event)" @mouseleave="onRowLeave"
          >
            <td class="handle-cell">
              <span class="handle" draggable="true" @dragstart="onDragStart(indexOfItem(row.item), $event)" aria-label="Drag to reorder">⠿</span>
            </td>
            <td><span class="type-badge">{{ TYPE_LABELS[row.item.type] }}</span></td>
            <td :style="indent(row.depth)">
              <input class="cell name" type="text" :value="row.item.name" @change="onName(indexOfItem(row.item), $event)" />
            </td>
            <td class="num">
              <input
                v-if="AMOUNT_FIELD[row.item.type]" class="cell num" type="number" :step="AMOUNT_STEP[row.item.type]"
                :value="field(row.item, AMOUNT_FIELD[row.item.type])"
                @change="onNumber(indexOfItem(row.item), AMOUNT_FIELD[row.item.type], $event)"
              />
            </td>
            <td class="actions">
              <template v-if="confirmingIndex === indexOfItem(row.item)">
                <span class="confirm-text">Remove?</span>
                <button class="confirm-yes" aria-label="Confirm remove" @click="onRemoveClick(indexOfItem(row.item))">✓</button>
                <button class="confirm-no" aria-label="Cancel remove" @click="confirmingIndex = null">✕</button>
              </template>
              <template v-else>
                <button class="edit" aria-label="Edit full item" @click="store.startEdit(indexOfItem(row.item))">✎</button>
                <button class="remove" aria-label="Remove" @click="onRemoveClick(indexOfItem(row.item))">✕</button>
              </template>
            </td>
          </tr>
        </template>
        <tr
          v-if="dragIndex !== null || dragGroupId !== null" class="no-group-row" :class="{ 'drop-into': dragOverNone }"
          @dragover="onNoneDragOver" @dragleave="dragOverNone = false" @drop="onNoneDrop"
        >
          <td colspan="5">Drop here for no group</td>
        </tr>
      </tbody>
    </table>

    <div
      v-if="hoveredIndex !== null && tooltipPos" class="item-tooltip"
      :style="{ left: `${tooltipPos.x + 14}px`, top: `${tooltipPos.y + 14}px` }"
    >
      <div v-for="row in tooltipRows" :key="row.label" class="tooltip-row">
        <span class="tooltip-label">{{ row.label }}:</span>
        <span class="tooltip-value">{{ row.value }}</span>
      </div>
    </div>
  </details>
</template>

<style scoped>
.plan-grid {
  background: #fff;
  border: 1px solid #ddd;
  border-radius: 6px;
  padding: 0.5rem 1rem;
  font-size: 0.9rem;
  overflow-x: auto;
}
summary { cursor: pointer; font-weight: 600; color: #555; padding: 0.3rem 0; list-style: revert; }
.empty { color: #999; font-size: 0.9rem; }
table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
th, td { padding: 0.3rem 0.4rem; border-bottom: 1px solid #f0f0f0; text-align: left; }
th { color: #777; font-weight: 600; font-size: 0.75rem; white-space: nowrap; }
th.num, td.num { text-align: right; }
tr.editing { background: #eef6f0; }
.grid-actions { margin: 0.3rem 0; }
.add-group { background: none; border: 1px solid #1a5c3a; color: #1a5c3a; border-radius: 4px; cursor: pointer; font-size: 0.8rem; padding: 0.15rem 0.6rem; }
.group-row { background: #f7f7f7; }
.group-row.dragging { opacity: 0.4; }
.group-row.drop-into, .no-group-row.drop-into { outline: 2px solid #1a5c3a; outline-offset: -2px; background: #eef6f0; }
.no-group-row td { color: #888; font-size: 0.8rem; text-align: center; padding: 0.6rem; border-bottom: none; }
.group-row .cell.group-name { font-weight: 600; }
.group-count { color: #888; font-size: 0.8rem; }
.group-count span { display: block; }
.group-count .group-value { color: #222; font-size: 0.95rem; font-weight: 600; }
.toggle { background: none; border: none; cursor: pointer; color: #666; padding: 0 0.3rem; }
.actions button:disabled { color: #ddd; cursor: not-allowed; }
tr.dragging { opacity: 0.4; }
tr.drag-over td { border-top: 2px solid #1a5c3a; }
.handle-cell { width: 1.1rem; text-align: center; padding-right: 0; }
.handle { cursor: grab; color: #ccc; user-select: none; font-size: 0.9rem; }
.handle:hover { color: #888; }
.handle:active { cursor: grabbing; }
.type-badge {
  background: #eee;
  border-radius: 3px;
  padding: 0.1rem 0.4rem;
  font-size: 0.7rem;
  color: #555;
  white-space: nowrap;
}
.cell {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: 3px;
  padding: 0.2rem 0.3rem;
  font: inherit;
  background: transparent;
}
.cell:hover { border-color: #ddd; }
.cell:focus { border-color: #1a5c3a; outline: none; background: #fff; }
/* auto-size numeric cells to their content (longer digits fit) */
.cell.num { width: auto; field-sizing: content; min-width: 4.5rem; max-width: 10rem; text-align: right; }
.cell.name { min-width: 7rem; }
.actions { white-space: nowrap; text-align: right; }
.actions button {
  background: none;
  border: none;
  color: #999;
  cursor: pointer;
  font-size: 0.85rem;
  padding: 0.1rem 0.3rem;
}
.edit:hover { color: #1a5c3a; }
.remove:hover { color: #c00; }
.confirm-text { color: #c00; font-size: 0.75rem; margin-right: 0.2rem; }
.confirm-yes:hover { color: #1a5c3a; }
.confirm-no:hover { color: #c00; }

/* Full-detail hover tooltip — same dark/light palette as PlanTimeline.vue's
   .resize-tooltip, extended to lay out multiple label:value rows. */
.item-tooltip {
  position: fixed;
  pointer-events: none;
  background: #222;
  color: #fff;
  padding: 6px 9px;
  border-radius: 4px;
  font-size: 0.75rem;
  z-index: 200;
  white-space: nowrap;
  line-height: 1.6;
}
.tooltip-label { color: #bbb; margin-right: 0.4rem; }
.tooltip-value { font-weight: 600; }
</style>
