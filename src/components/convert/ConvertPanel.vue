<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDocumentStore } from '@/stores/documentStore'
import { useCanvasStore } from '@/stores/canvasStore'
import { useUiStore } from '@/stores/uiStore'
import { api, type ConvertRequest, type Dithering, type ResizeAlgorithm } from '@/api'

const doc = useDocumentStore()
const canvas = useCanvasStore()
const ui = useUiStore()
const { t } = useI18n()

// Options là state cục bộ component (docs/06: không convertStore). Engine hỗ trợ đủ 4 resize + 5 dither.
const RESIZE_ALGOS: ResizeAlgorithm[] = ['nearest', 'bilinear', 'bicubic', 'lanczos']
const DITHER_OPTS: Dithering[] = ['none', 'floyd-steinberg', 'bayer', 'atkinson', 'sierra']
const COLOR_COUNTS = [2, 4, 8, 16, 32, 64, 128, 256]

const targetW = ref(128)
const targetH = ref(72)
const resize = ref<ResizeAlgorithm>('nearest')
const colorCount = ref(32)
const dither = ref<Dithering>('none')

// Gợi ý độ phân giải đích theo tỉ lệ ảnh gốc (giữ chiều rộng ≤ 256).
watch(
  () => doc.revision,
  () => {
    if (!doc.hasDocument) return
    targetW.value = Math.min(256, doc.width)
    targetH.value = Math.max(1, Math.round((targetW.value * doc.height) / doc.width))
  },
)

async function onConvert(): Promise<void> {
  if (!doc.hasDocument) return
  ui.setBusy(true)
  ui.clearError()
  try {
    const req: ConvertRequest = {
      sourceId: doc.sourceId ?? 0,
      gridSize: { w: targetW.value, h: targetH.value },
      resizeAlgorithm: resize.value,
      colorCount: colorCount.value,
      paletteMode: { type: 'auto-detect' },
      dithering: dither.value,
    }
    const buf = await api.image.convertPreview(req)
    const data = new ImageData(new Uint8ClampedArray(buf), req.gridSize.w, req.gridSize.h)
    canvas.setPixelCache(data)
    doc.markConverted(req.gridSize.w, req.gridSize.h)
    ui.setStatus('status.converted', { w: req.gridSize.w, h: req.gridSize.h })
  } catch (err) {
    ui.reportError(err)
  } finally {
    ui.setBusy(false)
  }
}

const field = 'w-full rounded bg-pf-panel-2 px-1.5 py-1'
const lbl = 'mb-1 block text-xs text-pf-muted'
</script>

<template>
  <section class="border-b border-pf-border p-3 text-sm">
    <h2 class="mb-2 text-xs font-semibold uppercase tracking-wider text-pf-muted">
      {{ t('convert.title') }}
    </h2>
    <div class="space-y-2">
      <div>
        <label :for="'cvt-w'" :class="lbl">{{ t('convert.target') }}</label>
        <div class="flex items-center gap-1">
          <input id="cvt-w" v-model.number="targetW" type="number" min="1" max="1024" :class="field" />
          <span class="text-pf-muted" aria-hidden="true">×</span>
          <input
            v-model.number="targetH"
            :aria-label="t('convert.target')"
            type="number"
            min="1"
            max="1024"
            :class="field"
          />
        </div>
      </div>

      <div>
        <label for="cvt-resize" :class="lbl">{{ t('convert.resize') }}</label>
        <select id="cvt-resize" v-model="resize" :class="field">
          <option v-for="a in RESIZE_ALGOS" :key="a" :value="a">{{ t(`resizeAlgo.${a}`) }}</option>
        </select>
      </div>

      <div>
        <label for="cvt-colors" :class="lbl">{{ t('convert.colorCount') }}</label>
        <select id="cvt-colors" v-model.number="colorCount" :class="field">
          <option v-for="c in COLOR_COUNTS" :key="c" :value="c">{{ c }}</option>
        </select>
      </div>

      <div>
        <label for="cvt-dither" :class="lbl">{{ t('convert.dither') }}</label>
        <select id="cvt-dither" v-model="dither" :class="field">
          <option v-for="d in DITHER_OPTS" :key="d" :value="d">{{ t(`ditherOpt.${d}`) }}</option>
        </select>
      </div>

      <button
        class="w-full rounded bg-pf-accent/80 px-2.5 py-1.5 hover:bg-pf-accent disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-pf-accent"
        :disabled="!doc.hasDocument || ui.busy"
        @click="onConvert"
      >
        {{ t('convert.run') }}
      </button>
    </div>
  </section>
</template>
