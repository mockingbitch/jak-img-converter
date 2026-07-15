import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

/**
 * documentStore (canonical docs/06 §2.1): PROJECTION của Document — chỉ giữ METADATA reactive,
 * KHÔNG sở hữu pixel buffer (buffer sống ở Rust; bản chiếu render ở `canvasStore.pixelCache`).
 * Sprint 1 dùng mô hình phẳng (canvas width/height); Layer/Cel/Frame là core từ M1b.
 */
export interface ImportedMeta {
  sourceId: number | null
  sourceName: string
  width: number
  height: number
}

export const useDocumentStore = defineStore('document', () => {
  const sourceId = ref<number | null>(null)
  const sourceName = ref('')
  const width = ref(0)
  const height = ref(0)
  const isConverted = ref(false)
  const isHydrated = ref(false)
  const revision = ref(0)

  const hasDocument = computed(() => isHydrated.value)

  /** Gọi sau khi mở/decode ảnh (native: image_import; browser: decode cục bộ để hiển thị). */
  function setImported(meta: ImportedMeta): void {
    sourceId.value = meta.sourceId
    sourceName.value = meta.sourceName
    width.value = meta.width
    height.value = meta.height
    isConverted.value = false
    isHydrated.value = true
    revision.value++
  }

  /** Gọi sau khi convert xong: cập nhật kích thước đầu ra. */
  function markConverted(w: number, h: number): void {
    width.value = w
    height.value = h
    isConverted.value = true
    revision.value++
  }

  function reset(): void {
    sourceId.value = null
    sourceName.value = ''
    width.value = 0
    height.value = 0
    isConverted.value = false
    isHydrated.value = false
    revision.value++
  }

  return {
    sourceId,
    sourceName,
    width,
    height,
    isConverted,
    isHydrated,
    revision,
    hasDocument,
    setImported,
    markConverted,
    reset,
  }
})
