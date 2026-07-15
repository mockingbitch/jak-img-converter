import { onMounted, onBeforeUnmount } from 'vue'
import { api, isTauri } from '@/api'
import { useImport } from '@/composables/useImport'

/**
 * Kéo-thả file trong app NATIVE: đi qua Tauri drag-drop event → path → importPath (qua Rust registry),
 * để Convert/Export hoạt động. Browser dùng HTML drop trong CanvasView (decode cục bộ).
 */
export function useNativeFileDrop(): void {
  if (!isTauri()) return

  const { importPath } = useImport()
  let unlisten: (() => void) | null = null

  onMounted(async () => {
    unlisten = await api.dnd.onFileDrop((paths) => {
      const first = paths.find((p) => /\.(png|jpe?g)$/i.test(p))
      if (first) void importPath(first)
    })
  })

  onBeforeUnmount(() => {
    unlisten?.()
    unlisten = null
  })
}
