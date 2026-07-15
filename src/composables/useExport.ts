import { useUiStore } from '@/stores/uiStore'
import { api } from '@/api'

/**
 * Export ảnh working (kết quả convert gần nhất, giữ ở Rust) ra PNG.
 * Mở save-dialog lấy path rồi gọi export_png. Chỉ chạy ở native (browser → NativeUnavailable).
 */
export function useExport() {
  const ui = useUiStore()

  function basename(path: string): string {
    return path.split(/[\\/]/).pop() ?? path
  }

  async function exportPng(scale = 1): Promise<void> {
    ui.setBusy(true)
    ui.clearError()
    try {
      const path = await api.dialog.savePath('pixelforge.png')
      if (!path) return
      const res = await api.export.png({ path, scale })
      ui.setStatus('status.exported', { name: basename(res.path) })
    } catch (err) {
      ui.reportError(err)
    } finally {
      ui.setBusy(false)
    }
  }

  return { exportPng }
}
