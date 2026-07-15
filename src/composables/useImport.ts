import { decodeFile } from '@/engine/imageDecode'
import { useDocumentStore } from '@/stores/documentStore'
import { useCanvasStore } from '@/stores/canvasStore'
import { useUiStore } from '@/stores/uiStore'
import { api, isTauri } from '@/api'

/**
 * Mở & hiển thị ảnh.
 * - Native (Tauri): dialog → path → `image_import` (Rust decode + sở hữu buffer, cấp sourceId)
 *   → `image_source_snapshot` hydrate canvas. Convert sau đó dùng sourceId này.
 * - Browser preview: decode cục bộ để hiển thị (display projection), sourceId = null.
 */
export function useImport() {
  const doc = useDocumentStore()
  const canvas = useCanvasStore()
  const ui = useUiStore()

  function basename(path: string): string {
    return path.split(/[\\/]/).pop() ?? path
  }

  /** Native: nạp qua Rust (registry) để convert hoạt động end-to-end. */
  async function importPath(path: string): Promise<void> {
    ui.setBusy(true)
    ui.clearError()
    try {
      const res = await api.image.import({ source: { type: 'path', data: path }, asNewDocument: true })
      const { width, height } = res.header
      const buf = await api.image.sourceSnapshot({ sourceId: res.sourceId })
      const data = new ImageData(new Uint8ClampedArray(buf), width, height)
      canvas.setPixelCache(data)
      doc.setImported({ sourceId: res.sourceId, sourceName: basename(path), width, height })
      ui.setStatus('status.opened', { name: basename(path), w: width, h: height })
    } catch (err) {
      ui.reportError(err)
    } finally {
      ui.setBusy(false)
    }
  }

  /** Browser: decode cục bộ chỉ để hiển thị (không có backend Rust). */
  async function importFile(file: File): Promise<void> {
    const okType = file.type.startsWith('image/') || /\.(png|jpe?g)$/i.test(file.name)
    if (!okType) {
      ui.reportError({
        code: 'unsupported-format',
        kind: 'invalidArg',
        message: 'unsupported image format',
        retryable: false,
      })
      return
    }
    ui.setBusy(true)
    ui.clearError()
    try {
      const { imageData } = await decodeFile(file)
      canvas.setPixelCache(imageData)
      doc.setImported({
        sourceId: null,
        sourceName: file.name,
        width: imageData.width,
        height: imageData.height,
      })
      ui.setStatus('status.opened', { name: file.name, w: imageData.width, h: imageData.height })
    } catch (err) {
      ui.reportError(err)
    } finally {
      ui.setBusy(false)
    }
  }

  /** Nút "Mở ảnh" / Ctrl+O: native dùng dialog (đi qua Rust), browser dùng input tạm. */
  async function openFileDialog(): Promise<void> {
    if (isTauri()) {
      try {
        const path = await api.dialog.openImagePath()
        if (path) await importPath(path)
      } catch (err) {
        ui.reportError(err)
      }
      return
    }
    await new Promise<void>((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/png,image/jpeg'
      input.onchange = () => {
        const file = input.files?.[0]
        if (file) void importFile(file).finally(resolve)
        else resolve()
      }
      input.click()
    })
  }

  return { importFile, importPath, openFileDialog }
}
