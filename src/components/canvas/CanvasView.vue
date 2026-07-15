<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CanvasRenderer, type RenderState } from '@/engine/renderer/CanvasRenderer'
import { screenToPixel, panForZoomAt } from '@/engine/renderer/viewport'
import { useCanvasStore } from '@/stores/canvasStore'
import { useImport } from '@/composables/useImport'

const canvasStore = useCanvasStore()
const { importFile } = useImport()
const { t } = useI18n()

const container = ref<HTMLDivElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const dragging = ref(false)
const dragOver = ref(false)

let renderer: CanvasRenderer | null = null
let ro: ResizeObserver | null = null
let lastX = 0
let lastY = 0

function state(): RenderState {
  return {
    image: canvasStore.pixelCache,
    version: canvasStore.revision,
    zoom: canvasStore.zoom,
    panX: canvasStore.panX,
    panY: canvasStore.panY,
    showGrid: canvasStore.showGrid,
  }
}

function fitToView(): void {
  const el = container.value
  const img = canvasStore.pixelCache
  if (!el || !img) return
  const cw = el.clientWidth
  const ch = el.clientHeight
  canvasStore.setZoom(Math.min(cw / img.width, ch / img.height) * 0.9)
  canvasStore.panX = (cw - img.width * canvasStore.zoom) / 2
  canvasStore.panY = (ch - img.height * canvasStore.zoom) / 2
  renderer?.markDirty()
}

function camera() {
  return { zoom: canvasStore.zoom, panX: canvasStore.panX, panY: canvasStore.panY }
}

function onWheel(e: WheelEvent): void {
  e.preventDefault()
  const el = container.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const mx = e.clientX - rect.left
  const my = e.clientY - rect.top
  const before = camera()
  canvasStore.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)
  const pan = panForZoomAt(before, mx, my, canvasStore.zoom)
  canvasStore.panX = pan.x
  canvasStore.panY = pan.y
  renderer?.markDirty()
}

function updateCursor(e: PointerEvent): void {
  const el = container.value
  const img = canvasStore.pixelCache
  if (!el || !img) {
    canvasStore.clearCursor()
    return
  }
  const rect = el.getBoundingClientRect()
  const px = screenToPixel(camera(), e.clientX - rect.left, e.clientY - rect.top, img.width, img.height)
  if (px) canvasStore.setCursor(px.x, px.y)
  else canvasStore.clearCursor()
}

function onPointerDown(e: PointerEvent): void {
  dragging.value = true
  lastX = e.clientX
  lastY = e.clientY
  ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
}
function onPointerMove(e: PointerEvent): void {
  if (dragging.value) {
    canvasStore.panBy(e.clientX - lastX, e.clientY - lastY)
    lastX = e.clientX
    lastY = e.clientY
    renderer?.markDirty()
  }
  updateCursor(e)
}
function onPointerUp(e: PointerEvent): void {
  dragging.value = false
  ;(e.target as HTMLElement).releasePointerCapture?.(e.pointerId)
}

function onDrop(e: DragEvent): void {
  e.preventDefault()
  dragOver.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) void importFile(file)
}

onMounted(() => {
  if (!canvasEl.value || !container.value) return
  renderer = new CanvasRenderer(canvasEl.value, state)
  renderer.resize(container.value.clientWidth, container.value.clientHeight)
  renderer.start()
  ro = new ResizeObserver(() => {
    if (container.value) renderer?.resize(container.value.clientWidth, container.value.clientHeight)
  })
  ro.observe(container.value)
  watch(() => canvasStore.revision, () => fitToView())
  watch(
    () => [canvasStore.zoom, canvasStore.panX, canvasStore.panY, canvasStore.showGrid],
    () => renderer?.markDirty(),
  )
  if (canvasStore.hasPixels) fitToView()
})

onBeforeUnmount(() => {
  renderer?.stop()
  ro?.disconnect()
})
</script>

<template>
  <div
    ref="container"
    class="relative h-full w-full overflow-hidden"
    role="region"
    :aria-label="t('app.title')"
    :class="dragOver ? 'ring-2 ring-inset ring-pf-accent' : ''"
    @wheel="onWheel"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointerleave="canvasStore.clearCursor()"
    @dragover.prevent="dragOver = true"
    @dragleave="dragOver = false"
    @drop="onDrop"
  >
    <canvas
      ref="canvasEl"
      class="block touch-none select-none"
      :class="dragging ? 'cursor-grabbing' : 'cursor-grab'"
    ></canvas>
    <div
      v-if="!canvasStore.hasPixels"
      class="pointer-events-none absolute inset-0 flex items-center justify-center text-pf-muted"
    >
      <div class="text-center">
        <div class="text-lg">{{ t('canvas.emptyTitle') }}</div>
        <div class="mt-1 text-sm">{{ t('canvas.emptyHint') }}</div>
      </div>
    </div>
  </div>
</template>
