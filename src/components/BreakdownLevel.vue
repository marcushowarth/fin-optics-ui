<script setup lang="ts">
import { computed } from 'vue'
import { useProjectionStore } from '../stores/projection'

const store = useProjectionStore()
const options = computed(() => [
  { value: 0, label: 'By item' },
  ...Array.from({ length: store.breakdownLevels }, (_, k) => ({ value: k + 1, label: k === 0 ? 'Top level groups' : `Group level ${k + 1}` })),
])
</script>

<template>
  <select
    v-if="store.breakdownLevels > 0" class="level-select" aria-label="Breakdown level"
    :value="store.activeBreakdownLevel" @change="store.breakdownLevel = Number(($event.target as HTMLSelectElement).value)"
  >
    <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
  </select>
</template>

<style scoped>
.level-select { font-size: 0.78rem; padding: 0.2rem 0.4rem; border: 1px solid #ccc; border-radius: 4px; background: #fff; color: #555; margin-top: 0.15rem; }
</style>
