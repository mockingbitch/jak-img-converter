<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useDocumentStore } from '@/stores/documentStore'
import { useCanvasStore } from '@/stores/canvasStore'
import { useUiStore } from '@/stores/uiStore'
import { useImport } from '@/composables/useImport'
import { useExport } from '@/composables/useExport'

const doc = useDocumentStore()
const canvas = useCanvasStore()
const ui = useUiStore()
const { openFileDialog } = useImport()
const { exportPng } = useExport()
const { t } = useI18n()

const btn =
  'rounded px-2.5 py-1 text-sm bg-pf-panel-2 hover:bg-pf-border disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-pf-accent'
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-2 border-b border-pf-border bg-pf-panel px-3 py-1.5"
    role="toolbar"
    :aria-label="t('app.title')"
  >
    <!-- File -->
    <button :class="btn" :title="`${t('toolbar.open')} (Ctrl/Cmd+O)`" @click="openFileDialog">
      {{ t('toolbar.open') }}
    </button>
    <button :class="btn" :disabled="!doc.isConverted || ui.busy" @click="exportPng()">
      {{ t('toolbar.export') }}
    </button>

    <span class="mx-1 h-5 w-px bg-pf-border" aria-hidden="true"></span>

    <!-- View -->
    <button :class="btn" :disabled="!canvas.hasPixels" :aria-label="t('toolbar.zoomOut')" @click="canvas.zoomBy(1 / 1.25)">
      −
    </button>
    <span class="w-14 text-center text-sm tabular-nums text-pf-muted" aria-live="off">
      {{ Math.round(canvas.zoom * 100) }}%
    </span>
    <button :class="btn" :disabled="!canvas.hasPixels" :aria-label="t('toolbar.zoomIn')" @click="canvas.zoomBy(1.25)">
      +
    </button>
    <button :class="btn" :disabled="!canvas.hasPixels" @click="canvas.reset()">
      {{ t('toolbar.actualSize') }}
    </button>
    <button
      :class="[btn, canvas.showGrid ? 'ring-1 ring-pf-accent' : '']"
      :disabled="!canvas.hasPixels"
      :aria-pressed="canvas.showGrid"
      @click="canvas.toggleGrid()"
    >
      {{ t('toolbar.grid') }}
    </button>
  </div>
</template>
