<script setup lang="ts">
import { computed, ref } from 'vue'
import { useProjectionStore } from '../stores/projection'
import HoldingsImportWizard from './HoldingsImportWizard.vue'
import { holdingsToCsv } from '../lib/holdingsImport'

const store = useProjectionStore()
const fileInput = ref<HTMLInputElement | null>(null)
const importError = ref<string | null>(null)
const wizardOpen = ref(false)

const wrappers = computed(() => [...new Set(
  store.items.flatMap(i => (i.type === 'investment' && i.wrapper && i.holdings?.length ? [i.wrapper] : [])),
)])

function exportHoldings() {
  const stamp = new Date().toISOString().slice(0, 10)
  for (const wrapper of wrappers.value) {
    const url = URL.createObjectURL(new Blob([holdingsToCsv(store.items, wrapper)], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `fin-optics-holdings-${wrapper.replace(/[^\w-]+/g, '_')}-${stamp}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }
}

function exportPlan() {
  const blob = new Blob([store.exportPlan()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  const stamp = new Date().toISOString().slice(0, 10)
  a.href = url
  a.download = `fin-optics-plan-${stamp}.json`
  a.click()
  URL.revokeObjectURL(url)
}

function triggerImport() {
  importError.value = null
  fileInput.value?.click()
}

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    store.importPlan(await file.text())
  } catch {
    importError.value = 'Could not read that file — expected a FIN OPTICS plan JSON.'
  } finally {
    input.value = '' // reset so the same file can be re-imported
  }
}
</script>

<template>
  <div class="plan-toolbar">
    <button class="plan-btn" :disabled="store.items.length === 0" @click="exportPlan">Export Plan</button>
    <button class="plan-btn" @click="triggerImport">Import Plan</button>
    <button class="plan-btn" @click="wizardOpen = true">Import Holdings</button>
    <button class="plan-btn" :disabled="wrappers.length === 0" @click="exportHoldings">Export Holdings</button>
    <input
      ref="fileInput"
      type="file"
      accept="application/json,.json"
      class="hidden-input"
      @change="onFileChange"
    />
    <span v-if="importError" class="import-error">{{ importError }}</span>
    <Teleport v-if="wizardOpen" to="body">
      <div class="modal-backdrop" @click.self="wizardOpen = false">
        <HoldingsImportWizard @close="wizardOpen = false" />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.plan-toolbar { display: flex; gap: 0.5rem; align-items: center; }
.plan-btn {
  padding: 0.4rem 1rem;
  background: #fff;
  color: #1a5c3a;
  border: 1px solid #1a5c3a;
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.9rem;
}
.plan-btn:disabled { color: #999; border-color: #ccc; cursor: not-allowed; }
.hidden-input { display: none; }
.import-error { color: #c00; font-size: 0.85rem; }
</style>
