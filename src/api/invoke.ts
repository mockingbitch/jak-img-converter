// Cổng IPC DUY NHẤT: mọi lời gọi Tauri đi qua đây (INV-6). Không import '@tauri-apps/api/core'
// ở nơi khác — ESLint chặn (eslint.config.js). Xem docs/02-tauri-api.md §9.
import { invoke, Channel } from '@tauri-apps/api/core'
import type { ErrorDto, TaskEvent, TaskHandle, TaskId } from './types'

/** True khi chạy trong webview Tauri (có backend Rust). */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** Lỗi khi gọi lệnh native trong lúc chạy preview trên trình duyệt (chưa có Rust). */
export class NativeUnavailableError extends Error {
  readonly dto: ErrorDto
  constructor(command: string) {
    const message =
      `Lệnh "${command}" cần bản build native (Tauri + Rust). ` +
      `Đang chạy chế độ preview trên trình duyệt nên bước xử lý ảnh (ở Rust) chưa khả dụng.`
    super(message)
    this.name = 'NativeUnavailableError'
    this.dto = { code: 'native-unavailable', kind: 'unavailable', message, retryable: false }
  }
}

/** Chuẩn hoá lỗi bất kỳ về ErrorDto ổn định. */
export function toPfError(raw: unknown): ErrorDto {
  if (raw instanceof NativeUnavailableError) return raw.dto
  if (raw && typeof raw === 'object' && 'kind' in raw && 'message' in raw) {
    return raw as ErrorDto
  }
  return {
    code: 'internal',
    kind: 'internal',
    message: raw instanceof Error ? raw.message : String(raw),
    retryable: false,
  }
}

/** invoke() an toàn: chặn ở chế độ browser, chuẩn hoá lỗi về ErrorDto. */
export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new NativeUnavailableError(cmd)
  try {
    return await invoke<T>(cmd, args)
  } catch (raw) {
    throw toPfError(raw)
  }
}

export interface TaskHandlers<R> {
  onProgress?(ev: Extract<TaskEvent<R>, { type: 'progress' }>): void
  onDone(result: R): void
  onFailed?(err: ErrorDto): void
  onCancelled?(): void
}

export interface TaskController {
  readonly taskId: TaskId
  cancel(): Promise<boolean>
}

/** Khởi động một lệnh *_start: tự tạo Channel, định tuyến TaskEvent, trả controller để hủy. */
export async function startTask<Req, R>(
  cmd: string,
  req: Req,
  handlers: TaskHandlers<R>,
): Promise<TaskController> {
  if (!isTauri()) throw new NativeUnavailableError(cmd)
  const channel = new Channel<TaskEvent<R>>()
  channel.onmessage = (ev) => {
    switch (ev.type) {
      case 'progress':
        handlers.onProgress?.(ev)
        break
      case 'done':
        handlers.onDone(ev.data.result)
        break
      case 'failed':
        handlers.onFailed?.(ev.data.error)
        break
      case 'cancelled':
        handlers.onCancelled?.()
        break
    }
  }
  const handle = await call<TaskHandle>(cmd, { req, onEvent: channel })
  return {
    taskId: handle.taskId,
    cancel: () => call<boolean>('task_cancel', { taskId: handle.taskId }),
  }
}
