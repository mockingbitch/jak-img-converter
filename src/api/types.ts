// Kiểu dùng chung cho hợp đồng IPC FE <-> Rust (canonical theo docs/02-tauri-api.md,
// core types theo docs/01-foundation-data-models.md). Field camelCase khớp serde ở Rust.
// Sprint 1 chỉ khai báo tập con cần dùng (module image + hạ tầng task).

// ---- Định danh (docs/01) ----
export type TaskId = string
export type LayerId = number
export type PaletteId = number

// ---- Error (docs/01 §8.2) ----
export type ErrorKind =
  | 'io'
  | 'decode'
  | 'invalidArg'
  | 'limit'
  | 'palette'
  | 'notFound'
  | 'internal'
  | 'unavailable'

export interface ErrorDto {
  code: string
  kind: ErrorKind
  message: string
  retryable: boolean
  details?: Record<string, unknown> | null
}

// ---- Pixel buffer (docs/01 §5.4) ----
export type PixelFormat = 'rgba8'
export interface PixelBufferHeader {
  width: number
  height: number
  stride: number
  format: PixelFormat
}

// ---- Task async (docs/02 §5) ----
export type TaskKind =
  | 'convert'
  | 'export'
  | 'palette-extract'
  | 'background-remove'
  | 'auto-slice'
  | 'plugin-invoke'
  | 'folder-import'
  | 'batch-export'
export type TaskPhase =
  | 'decode'
  | 'resize'
  | 'quantize'
  | 'dither'
  | 'compose'
  | 'encode'
  | 'write'
  | 'slice'
  | 'infer'
  | 'finalize'
export interface TaskHandle {
  taskId: TaskId
  kind: TaskKind
  acceptedAt: string
}
export interface TaskProgress {
  taskId: TaskId
  phase: TaskPhase
  done: number
  total: number
  ratio: number
  message?: string | null
}
export type TaskEvent<R> =
  | { type: 'progress'; data: TaskProgress }
  | { type: 'done'; data: { taskId: TaskId; result: R } }
  | { type: 'failed'; data: { taskId: TaskId; error: ErrorDto } }
  | { type: 'cancelled'; data: { taskId: TaskId } }

// ---- Module image (docs/02 §8.3) ----
export type ImportSource = { type: 'path'; data: string } | { type: 'clipboard' }
export interface ImportRequest {
  source: ImportSource
  asNewDocument?: boolean
}
export interface ImportResult {
  sourceId: number
  header: PixelBufferHeader
  thumbnailAsset: string
}

export interface GridSize {
  w: number
  h: number
}
export type ResizeAlgorithm = 'nearest' | 'bilinear' | 'bicubic' | 'lanczos'
export type Dithering = 'none' | 'floyd-steinberg' | 'bayer' | 'atkinson' | 'sierra'
export type PaletteMode =
  | { type: 'auto-detect' }
  | { type: 'custom'; data: { paletteId: PaletteId } }
  | { type: 'import'; data: { path: string } }
  | { type: 'lock'; data: { paletteId: PaletteId } }
export interface ConvertRequest {
  sourceId: number
  targetLayerId?: LayerId | null
  gridSize: GridSize
  resizeAlgorithm: ResizeAlgorithm
  colorCount: number
  paletteMode: PaletteMode
  dithering: Dithering
  pixelSize?: number
}
export interface ConvertResult {
  layerId: LayerId
  paletteId: PaletteId
  header: PixelBufferHeader
  distinctColors: number
}

export interface SnapshotRequest {
  sourceId: number
}

export interface ExportPngRequest {
  path: string
  /** Upscale nearest (pixel size) khi export; mặc định 1. */
  scale?: number
}
export interface ExportResult {
  path: string
  bytes: number
}
