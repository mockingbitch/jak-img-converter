<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppToolbar from '@/components/toolbar/AppToolbar.vue'
import ToolRail from '@/components/toolbar/ToolRail.vue'
import CanvasView from '@/components/canvas/CanvasView.vue'
import ConvertPanel from '@/components/convert/ConvertPanel.vue'
import PalettePanel from '@/components/palette/PalettePanel.vue'
import ErrorToast from '@/components/ui/ErrorToast.vue'
import { useUiStore, THEMES, type Theme } from '@/stores/uiStore'
import { useCanvasStore } from '@/stores/canvasStore'
import { setLocale, SUPPORTED_LOCALES, type AppLocale } from '@/i18n'
import { useShortcuts } from '@/composables/useShortcuts'
import { useNativeFileDrop } from '@/composables/useNativeFileDrop'

const ui = useUiStore()
const canvas = useCanvasStore()
const { t, locale } = useI18n()
useShortcuts()
useNativeFileDrop()

const statusText = computed(() => t(ui.status.key, ui.status.params ?? {}))

function onTheme(e: Event): void {
  ui.setTheme((e.target as HTMLSelectElement).value as Theme)
}
function onLang(e: Event): void {
  setLocale((e.target as HTMLSelectElement).value as AppLocale)
}
</script>

<template>
  <div class="flex h-full w-full flex-col bg-pf-bg text-pf-text">
    <header
      class="flex items-center gap-2 border-b border-pf-border bg-pf-panel px-3 py-2"
      role="banner"
    >
      <span class="text-sm font-semibold tracking-wide">{{ t('app.title') }}</span>
      <span class="rounded bg-pf-panel-2 px-1.5 py-0.5 text-[10px] text-pf-muted">
        {{ t('app.badge') }}
      </span>
      <div class="ml-auto flex items-center gap-2">
        <label class="sr-only" for="lang-select">{{ t('lang.label') }}</label>
        <select
          id="lang-select"
          :value="locale"
          class="rounded bg-pf-panel-2 px-1.5 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-pf-accent"
          @change="onLang"
        >
          <option v-for="l in SUPPORTED_LOCALES" :key="l" :value="l">{{ l.toUpperCase() }}</option>
        </select>
        <label class="sr-only" for="theme-select">{{ t('theme.label') }}</label>
        <select
          id="theme-select"
          :value="ui.theme"
          class="rounded bg-pf-panel-2 px-1.5 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-pf-accent"
          @change="onTheme"
        >
          <option v-for="th in THEMES" :key="th" :value="th">{{ t(`theme.${th}`) }}</option>
        </select>
      </div>
    </header>

    <AppToolbar />

    <div class="flex min-h-0 flex-1">
      <ToolRail />
      <main class="min-w-0 flex-1">
        <CanvasView />
      </main>
      <aside
        class="flex w-64 shrink-0 flex-col overflow-y-auto border-l border-pf-border bg-pf-panel"
        aria-label="Panel"
      >
        <ConvertPanel />
        <PalettePanel />
      </aside>
    </div>

    <footer
      class="flex items-center justify-between border-t border-pf-border bg-pf-panel px-3 py-1 text-xs"
    >
      <!-- Chỉ status message vào live region; toạ độ con trỏ là hỗ trợ thị giác (aria-hidden)
           để screen reader không bị dội mỗi pointermove. -->
      <span class="text-pf-muted" role="status" aria-live="polite">{{ statusText }}</span>
      <span class="flex items-center gap-3 text-pf-muted" aria-hidden="true">
        <span v-if="canvas.cursor" class="tabular-nums">{{ canvas.cursor.x }}, {{ canvas.cursor.y }}</span>
        <span v-if="ui.busy">{{ t('status.busy') }}</span>
      </span>
    </footer>

    <ErrorToast />
  </div>
</template>
