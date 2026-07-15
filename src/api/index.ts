// Bề mặt API public, gom theo module (canonical docs/02 §9). Component/store chỉ dùng `api`,
// không gọi invoke() trực tiếp.
import { open, save } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { call, startTask, isTauri, NativeUnavailableError, toPfError } from './invoke'
import type { TaskController, TaskHandlers } from './invoke'
import type {
  ConvertRequest,
  ConvertResult,
  ExportPngRequest,
  ExportResult,
  ImportRequest,
  ImportResult,
  SnapshotRequest,
  TaskId,
} from './types'

export const api = {
  image: {
    /** Decode + lưu 1 ảnh ở Rust, trả header + thumbnail (INV: Rust sở hữu buffer gốc). */
    import(req: ImportRequest): Promise<ImportResult> {
      return call<ImportResult>('image_import', { req })
    },
    /** RGBA8 thô của ảnh nguồn (để hydrate canvas sau import). Caller biết w,h từ ImportResult.header. */
    sourceSnapshot(req: SnapshotRequest): Promise<ArrayBuffer> {
      return call<ArrayBuffer>('image_source_snapshot', { req })
    },
    /** Preview convert nhanh (đồng bộ). Trả ArrayBuffer RGBA; caller biết w,h từ req.gridSize. */
    convertPreview(req: ConvertRequest): Promise<ArrayBuffer> {
      return call<ArrayBuffer>('image_convert_preview', { req })
    },
    /** Full pipeline convert (async task + progress + cancel). */
    convertStart(req: ConvertRequest, handlers: TaskHandlers<ConvertResult>): Promise<TaskController> {
      return startTask<ConvertRequest, ConvertResult>('image_convert_start', req, handlers)
    },
  },
  export: {
    /** Export ảnh working ra PNG tại `path`. */
    png(req: ExportPngRequest): Promise<ExportResult> {
      return call<ExportResult>('export_png', { req })
    },
  },
  dialog: {
    /** Mở hộp thoại chọn ảnh (native). Trả path đã chọn hoặc null. Chỉ khả dụng trong Tauri. */
    async openImagePath(): Promise<string | null> {
      if (!isTauri()) throw new NativeUnavailableError('dialog.open')
      const res = await open({
        multiple: false,
        directory: false,
        filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg'] }],
      })
      return typeof res === 'string' ? res : null
    },
    /** Hộp thoại lưu file PNG (native). Trả path đích hoặc null. */
    async savePath(defaultName: string): Promise<string | null> {
      if (!isTauri()) throw new NativeUnavailableError('dialog.save')
      const res = await save({
        defaultPath: defaultName,
        filters: [{ name: 'PNG', extensions: ['png'] }],
      })
      return typeof res === 'string' ? res : null
    },
  },
  dnd: {
    /**
     * Lắng nghe kéo-thả FILE của OS vào cửa sổ (native). Gọi `cb(paths)` khi thả.
     * Trả về hàm unlisten. Chỉ khả dụng trong Tauri (browser dùng HTML drop trong CanvasView).
     */
    async onFileDrop(cb: (paths: string[]) => void): Promise<() => void> {
      if (!isTauri()) throw new NativeUnavailableError('dnd.onFileDrop')
      return getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === 'drop') cb(event.payload.paths)
      })
    },
  },
  system: {
    taskCancel(taskId: TaskId): Promise<boolean> {
      return call<boolean>('task_cancel', { taskId })
    },
  },
}

export { isTauri, NativeUnavailableError, toPfError }
export type { TaskController, TaskHandlers } from './invoke'
export type * from './types'
