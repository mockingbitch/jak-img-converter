<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useDocumentStore } from '@/stores/documentStore'

const doc = useDocumentStore()
const { t } = useI18n()
</script>

<template>
  <div class="flex flex-col gap-4 p-3 text-sm">
    <section>
      <h2 class="mb-2 text-xs font-semibold uppercase tracking-wider text-pf-muted">
        {{ t('panel.imageInfo') }}
      </h2>
      <dl v-if="doc.hasDocument" class="space-y-1">
        <div class="flex justify-between gap-2">
          <dt class="text-pf-muted">{{ t('panel.name') }}</dt>
          <dd class="truncate" :title="doc.sourceName">{{ doc.sourceName }}</dd>
        </div>
        <div class="flex justify-between">
          <dt class="text-pf-muted">{{ t('panel.size') }}</dt>
          <dd class="tabular-nums">{{ doc.width }} × {{ doc.height }}</dd>
        </div>
        <div class="flex justify-between">
          <dt class="text-pf-muted">{{ t('panel.statusLabel') }}</dt>
          <dd>{{ doc.isConverted ? t('panel.converted') : t('panel.original') }}</dd>
        </div>
      </dl>
      <p v-else class="text-pf-muted">{{ t('panel.empty') }}</p>
    </section>

    <section>
      <h2 class="mb-2 text-xs font-semibold uppercase tracking-wider text-pf-muted">
        {{ t('panel.palette') }}
      </h2>
      <p class="text-pf-muted">{{ t('panel.paletteSoon') }}</p>
    </section>

    <section class="rounded bg-pf-panel-2 p-2 text-xs text-pf-muted">
      <p class="font-medium text-pf-text">{{ t('panel.sprintNoteTitle') }}</p>
      <p class="mt-1">{{ t('panel.sprintNote') }}</p>
    </section>
  </div>
</template>
