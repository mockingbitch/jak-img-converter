import { defineStore } from 'pinia'
import { ref, shallowRef, markRaw, computed } from 'vue'

const ZOOM_MIN = 0.05
const ZOOM_MAX = 64

/**
 * canvasStore (canonical docs/06 §2.1): sở hữu Viewport (zoom/pan/grid) + `pixelCache`.
 * `pixelCache` là bản chiếu pixel để render — để NGOÀI reactivity (shallowRef + markRaw),
 * chỉ `revision` (đếm thay đổi) là reactive. Ở bản native, buffer canonical sống ở Rust và
 * pixelCache được hydrate từ ArrayBuffer; ở chế độ browser preview, pixelCache là nguồn hiển thị.
 */
export const useCanvasStore = defineStore('canvas', () => {
  const zoom = ref(1)
  const panX = ref(0)
  const panY = ref(0)
  const showGrid = ref(false)
  const revision = ref(0)
  /** Toạ độ pixel dưới con trỏ (null khi ngoài ảnh) — cho status bar. */
  const cursor = ref<{ x: number; y: number } | null>(null)

  const pixelCache = shallowRef<ImageData | null>(null)

  const hasPixels = computed(() => pixelCache.value !== null)

  function setZoom(z: number): void {
    zoom.value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
  }
  function zoomBy(factor: number): void {
    setZoom(zoom.value * factor)
  }
  function panBy(dx: number, dy: number): void {
    panX.value += dx
    panY.value += dy
  }
  function reset(): void {
    zoom.value = 1
    panX.value = 0
    panY.value = 0
  }
  function toggleGrid(): void {
    showGrid.value = !showGrid.value
  }

  function setPixelCache(image: ImageData): void {
    pixelCache.value = markRaw(image)
    revision.value++
  }
  function clearPixels(): void {
    pixelCache.value = null
    revision.value++
  }
  function setCursor(x: number, y: number): void {
    const c = cursor.value
    if (c && c.x === x && c.y === y) return
    cursor.value = { x, y }
  }
  function clearCursor(): void {
    cursor.value = null
  }

  return {
    zoom,
    panX,
    panY,
    showGrid,
    revision,
    cursor,
    pixelCache,
    hasPixels,
    setZoom,
    zoomBy,
    panBy,
    reset,
    toggleGrid,
    setPixelCache,
    clearPixels,
    setCursor,
    clearCursor,
  }
})
