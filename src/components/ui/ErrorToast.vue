<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUiStore } from '@/stores/uiStore'

const ui = useUiStore()
const { t, te } = useI18n()

// Hiển thị lỗi theo ErrorDto.code (map code -> i18n), KHÔNG parse message (docs/10 §5.6).
const text = computed(() => {
  const dto = ui.error
  if (!dto) return ''
  const key = `error.${dto.code}`
  return te(key) ? t(key) : t('error.unknown')
})
</script>

<template>
  <div
    v-if="ui.error"
    class="fixed bottom-10 left-1/2 z-50 -translate-x-1/2"
    role="alert"
    aria-live="assertive"
  >
    <div
      class="flex items-center gap-3 rounded-lg border border-red-500/40 bg-pf-panel px-4 py-2 text-sm shadow-lg"
    >
      <span class="text-red-400">{{ text }}</span>
      <button
        class="rounded px-2 py-0.5 text-xs text-pf-muted hover:bg-pf-panel-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-pf-accent"
        :aria-label="'Dismiss'"
        @click="ui.clearError()"
      >
        ✕
      </button>
    </div>
  </div>
</template>
