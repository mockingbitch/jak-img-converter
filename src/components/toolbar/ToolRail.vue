<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useToolStore, TOOLS } from '@/stores/toolStore'

const tool = useToolStore()
const { t } = useI18n()
</script>

<template>
  <nav
    class="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-pf-border bg-pf-panel py-2"
    role="toolbar"
    aria-orientation="vertical"
    :aria-label="t('tools.label')"
  >
    <button
      v-for="td in TOOLS"
      :key="td.id"
      class="flex h-9 w-9 items-center justify-center rounded text-lg hover:bg-pf-panel-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-pf-accent"
      :class="tool.activeTool === td.id ? 'bg-pf-panel-2 ring-1 ring-pf-accent' : ''"
      :aria-pressed="tool.activeTool === td.id"
      :aria-label="`${t(td.labelKey)} (${td.shortcut})`"
      :title="`${t(td.labelKey)} (${td.shortcut})`"
      @click="tool.setActiveTool(td.id)"
    >
      <span aria-hidden="true">{{ td.icon }}</span>
    </button>
  </nav>
</template>
