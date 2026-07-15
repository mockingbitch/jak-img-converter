# PixelForge — 08. Hợp đồng IPC: Frontend (Vue) ⇄ Backend (Rust) qua Tauri 2

> Mã tài liệu: `08-ipc-contract`
> Trạng thái: Draft 1.0 — **Source of Truth** về bề mặt lệnh (command) và sự kiện (event) giữa hai tiến trình.
> Đối tượng đọc: engineer frontend (Vue/TS) và backend (Rust/Tauri), tác giả plugin.
> Phụ thuộc: `00-foundation` (kiểu dữ liệu, ID, error, limits). Khi có mâu thuẫn về **kiểu**, `00-foundation` thắng; tài liệu này chỉ đặc tả **hợp đồng gọi**.

Tham chiếu chéo:

| Doc | Vai trò với tài liệu này |
|-----|--------------------------|
| `00-foundation` | Nguồn của `Rgba8`, `PixelBufferHeader`, `Id<T>`, `CommandRecord`, `ErrorDto`, `PfError`, limits (§4, §5, §6, §8, §9). |
| `01-image-pipeline` | Định nghĩa `ResizeAlgorithm`, `Dithering`, `QuantizeAlgorithm`, thuật toán chạy sau `image_convert_start`. |
| `02-canvas-renderer` | Người tiêu thụ `PixelSnapshot` (ArrayBuffer) và `Viewport`; quyết định khi nào pull snapshot. |
| `03-undo-history` | Chủ sở hữu ngữ nghĩa `edit_apply`/`edit_undo`/`edit_redo` và danh mục `CommandRecord`. |
| `04-palette-system` | Ngữ nghĩa nhóm lệnh `palette_*`. |
| `05-tileset-spritesheet` | Ngữ nghĩa nhóm lệnh `tileset_*` / `spritesheet_*`. |
| `06-export` | Ngữ nghĩa nhóm lệnh `export_*`. |
| `07-plugin-system` | Ngữ nghĩa nhóm lệnh `plugin_*` và `PluginError`. |

---

# 1. Mục đích & phạm vi

Tài liệu định nghĩa **toàn bộ bề mặt IPC** mà frontend dùng để điều khiển engine Rust:

1. Danh mục **đầy đủ** các `#[tauri::command]`, nhóm theo module: `system`, `project`, `image` (import/convert/edit), `palette`, `tileset`, `spritesheet`, `export`, `plugin`.
2. **Mô hình bất đồng bộ** cho tác vụ nặng (convert/quantize/export/AI): trả nhanh `TaskHandle`, phát progress + hỗ trợ hủy.
3. **Chiến lược truyền buffer ảnh lớn** giữa Rust và JS.
4. **Lớp wrapper TS type-safe** bọc quanh `invoke()` và typing cho từng event.
5. **Versioning API**, quy ước đặt tên, và ánh xạ `PfError → ErrorDto` (đồng nhất với `00-foundation` §8).

Phạm vi **không** bao gồm: thuật toán bên trong (xem `01`), thuật toán render (xem `02`). Ở đây chỉ đặc tả **chữ ký lệnh, kiểu request/response, tên & payload event, và vòng đời task**.

Ràng buộc kiến trúc bắt buộc kế thừa (README + `00-foundation` §1):

- **INV-ARCH-1**: Pixel buffer canonical sống ở Rust. Frontend **không** nhận quyền sở hữu ghi được lên pixel qua IPC — chỉ nhận **snapshot chỉ đọc** để blit lên Canvas.
- **INV-ARCH-2**: Canvas là renderer duy nhất; IPC không bao giờ trả DOM/HTML cho pixel.
- **INV-ARCH-3**: Mọi tính năng phải mô hình hóa được như plugin → **mọi mutation đi qua một cửa hẹp** `edit_apply(CommandRecord)` để tự động vào Undo history, kể cả plugin (xem §8.4, §13).

---

# 2. Mô hình IPC tổng quan

```
 ┌───────────────────────────── Webview (Vue 3 + TS + Pinia) ─────────────────────────────┐
 │  Components ──▶ Pinia stores ──▶  api.<module>.<verb>()   (lớp wrapper type-safe, §10)   │
 │                                        │  invoke()             ▲  Channel.onmessage      │
 │  Canvas renderer ◀── ImageData/ImageBitmap ── PixelSnapshot (ArrayBuffer)                │
 └───────────────────────────────────────┼───────────────────────┼───────────────────────┘
                        JSON request/resp │  raw bytes / events   │  scoped Channel<TaskEvent>
 ┌───────────────────────────────────────┼───────────────────────┼───────────────────────┐
 │  #[tauri::command]  (src-tauri/commands/*.rs)                                            │
 │      │ validate (đồng bộ) ──▶ Result<T, PfError>  ──serde──▶  ErrorDto | T               │
 │      │ heavy?  ─── spawn ──▶ rayon/thread pool ──▶ Channel/emit(progress) ──▶ done       │
 │      ▼                                                                                    │
 │  Engine (State<'_, Mutex<Engine>>)                                                       │
 │    Document (00-foundation §5.10) · History (§5.11) · TaskRegistry · AssetStore          │
 └──────────────────────────────────────────────────────────────────────────────────────┘
```

Ba loại tương tác:

| Loại | Cơ chế Tauri | Chiều | Dùng cho |
|------|--------------|-------|----------|
| **Request/Response** | `invoke(cmd, args) -> Promise<T>` | FE→BE, có trả về | Lệnh nhanh, đọc state, mutation nhỏ. |
| **Streaming task** | `Channel<TaskEvent<R>>` truyền như arg của lệnh `*_start` | BE→FE (scoped theo lời gọi) | Progress + kết quả của tác vụ nặng (§5). |
| **App-wide event** | `app.emit(name, payload)` / `listen(name, cb)` | BE→FE (broadcast) | Đồng bộ nhiều cửa sổ, autosave, thông báo (§11.3). |
| **Bulk binary pull** | Lệnh trả `tauri::ipc::Response` (raw bytes) → `ArrayBuffer` | BE→FE | Kéo snapshot pixel để render (§6). |

---

# 3. Quy ước đặt tên & versioning

## 3.1 Đặt tên

| Hạng mục | Quy ước | Ví dụ |
|----------|---------|-------|
| Tên command (Rust fn) | `snake_case`, dạng `<module>_<verb>[_<object>]` | `image_convert_start`, `palette_replace_color` |
| Lệnh nặng bất đồng bộ | Hậu tố `_start`, trả `TaskHandle` | `export_tileset_start` |
| Method wrapper TS | `camelCase`, gom theo `api.<module>.<verb>` | `api.image.convertStart(...)` |
| Tên event (task) | `<domain>:<phase>`, kebab | `convert:progress`, `export:done` |
| Tên event (app) | `<subject>:<change>`, kebab | `document:changed`, `project:autosaved` |
| Field trong payload | `camelCase` (Quy ước S1, `00-foundation` §4) | `taskId`, `layerId` |

INV-NAME-1: một khi command/event đã phát hành trong một `apiVersion` MINOR, **không đổi tên, không đổi kiểu bắt buộc**; chỉ được thêm field optional (Quy ước S4). Đổi/xóa ⇒ bump MAJOR.

## 3.2 Versioning API

```rust
/// SemVer của hợp đồng IPC. Độc lập với version app hiển thị.
pub const API_VERSION: &str = "1.0.0";
pub const API_VERSION_MAJOR: u32 = 1;
```

- **MAJOR**: thay đổi phá vỡ (đổi chữ ký, xóa command/event, đổi ngữ nghĩa `code` lỗi).
- **MINOR**: thêm command/event/field optional (backward-compatible).
- **PATCH**: sửa lỗi không đổi hợp đồng.

Khi khởi động, FE gọi `system_info` (§8.1) và kiểm tra:

```ts
const info = await api.system.info();
if (major(info.apiVersion) !== EXPECTED_API_MAJOR) {
  throw new IncompatibleApiError(info.apiVersion, EXPECTED_API_MAJOR);
}
```

Bề mặt ổn định (stable surface) gồm: **tên command**, **tên field request/response**, **tên event**, **payload event**, và **chuỗi `code` trong `ErrorDto`** (`00-foundation` §8.2). `message` KHÔNG ổn định (chỉ để log/hiển thị).

---

# 4. Kiểu dữ liệu chung của lớp IPC

Các kiểu này thuộc riêng lớp IPC (không persist), bổ sung cho core types ở `00-foundation` §5.

```rust
use serde::{Serialize, Deserialize};
use crate::foundation::{ErrorDto, Rect, PixelBufferHeader, LayerId, FrameId, PaletteId};

/// ID ephemeral của một tác vụ nền. Không persist (khác Id<T> của entity).
/// Dùng String (UUID v4) để tránh giới hạn 2^53 của Number khi số task lớn.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct TaskId(pub String);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TaskKind {
    Convert, Export, PaletteExtract, BackgroundRemove,
    AutoSlice, PluginInvoke, FolderImport, BatchExport,
}

/// Trả về NGAY khi nhận lệnh *_start (sau khi validate đồng bộ).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskHandle {
    pub task_id: TaskId,
    pub kind: TaskKind,
    pub accepted_at: String, // RFC 3339
}

/// Trạng thái tra cứu qua task_status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum TaskState { Queued, Running, Done, Failed, Cancelled }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInfo {
    pub task_id: TaskId,
    pub kind: TaskKind,
    pub state: TaskState,
    pub ratio: f32,          // 0.0..=1.0
    pub phase: TaskPhase,
    pub started_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum TaskPhase {
    Decode, Resize, Quantize, Dither, Compose, Encode, Write, Slice, Infer, Finalize,
}

/// Payload progress đẩy qua Channel/event.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskProgress {
    pub task_id: TaskId,
    pub phase: TaskPhase,
    pub done: u64,           // đơn vị công việc đã xong (vd số dòng pixel)
    pub total: u64,          // tổng (0 nếu không xác định được → indeterminate)
    pub ratio: f32,          // done/total đã clamp 0..1
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// Sự kiện vòng đời task (adjacently tagged, Quy ước S3). R = kiểu kết quả theo domain.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum TaskEvent<R: Serialize> {
    Progress(TaskProgress),
    Done { task_id: TaskId, result: R },
    Failed { task_id: TaskId, error: ErrorDto },
    Cancelled { task_id: TaskId },
}
```

Kết quả một số lệnh chỉnh sửa/đọc dùng chung:

```rust
/// Sau mỗi mutation (edit_apply/undo/redo, palette op...), engine trả về đủ
/// thông tin để FE (a) làm mờ/đánh dấu dirty, (b) re-blit đúng vùng, (c) cập nhật nút Undo.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditResult {
    pub revision: u64,                        // tăng đơn điệu mỗi mutation
    pub dirty: bool,                          // document có thay đổi chưa lưu
    #[serde(skip_serializing_if = "Option::is_none")]
    pub affected: Option<AffectedRegion>,     // vùng cần re-blit; None nếu không đụng pixel
    pub history: HistoryState,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AffectedRegion { pub layer_id: LayerId, pub frame_id: FrameId, pub rect: Rect }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryState {
    pub can_undo: bool,
    pub can_redo: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undo_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub redo_label: Option<String>,
    pub depth: u32,
    pub mem_bytes: u64,
}
```

```ts
// ipc/types.ts — mirror TS (mọi field camelCase)
export type TaskId = string & { readonly __brand: 'TaskId' };
export type TaskKind =
  | 'convert' | 'export' | 'palette-extract' | 'background-remove'
  | 'auto-slice' | 'plugin-invoke' | 'folder-import' | 'batch-export';
export type TaskState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
export type TaskPhase =
  | 'decode' | 'resize' | 'quantize' | 'dither' | 'compose'
  | 'encode' | 'write' | 'slice' | 'infer' | 'finalize';

export interface TaskHandle { taskId: TaskId; kind: TaskKind; acceptedAt: string }
export interface TaskInfo {
  taskId: TaskId; kind: TaskKind; state: TaskState;
  ratio: number; phase: TaskPhase; startedAt: string;
}
export interface TaskProgress {
  taskId: TaskId; phase: TaskPhase;
  done: number; total: number; ratio: number; message?: string | null;
}
export type TaskEvent<R> =
  | { type: 'progress'; data: TaskProgress }
  | { type: 'done'; data: { taskId: TaskId; result: R } }
  | { type: 'failed'; data: { taskId: TaskId; error: ErrorDto } }
  | { type: 'cancelled'; data: { taskId: TaskId } };

export interface AffectedRegion { layerId: LayerId; frameId: FrameId; rect: Rect }
export interface HistoryState {
  canUndo: boolean; canRedo: boolean;
  undoLabel?: string | null; redoLabel?: string | null;
  depth: number; memBytes: number;
}
export interface EditResult {
  revision: number; dirty: boolean;
  affected?: AffectedRegion | null; history: HistoryState;
}
```

---

# 5. Chiến lược bất đồng bộ cho tác vụ nặng

## 5.1 Phân loại lệnh

| Lớp | Ngưỡng | Cơ chế | Ví dụ |
|-----|--------|--------|-------|
| **Sync-fast** | < ~16 ms, không I/O đĩa | `invoke() -> T` trả trực tiếp | `edit_apply` (stroke nhỏ), `palette_set_active`, `project_state` |
| **Sync-bounded** | < ~100 ms | `invoke() -> T`, chạy trong command (blocking) nhưng có trần | `edit_undo`, `palette_sort`, `image_crop` |
| **Async-heavy** | ≥ 100 ms hoặc I/O lớn / dùng rayon | `*_start -> TaskHandle` + Channel progress + cancel | `image_convert_start`, `export_*_start`, `palette_extract_start`, `plugin_invoke_start` |

INV-ASYNC-1: mọi lệnh Async-heavy **phải** (a) validate đồng bộ và trả lỗi ngay nếu request sai (không tạo task), (b) trả `TaskHandle` trong < 5 ms, (c) chạy công việc trên thread pool (rayon), **không** chặn thread IPC của Tauri.

## 5.2 Vòng đời task

```
FE                                   BE (command)                 BE (worker rayon)
 │  invoke('image_convert_start',     │                                  │
 │    { req, onEvent: Channel } ) ───▶│ validate(req)  ──err──▶ PfError   │
 │                                    │ ok → taskId = registry.spawn()    │
 │◀──── TaskHandle{taskId} ───────────│───────────────────────────────▶ start
 │                                    │                                  │ loop:
 │◀── Channel: {progress, ratio} ─────┼──────────────────────────────────│  if cancel.load(): break
 │◀── Channel: {progress, ratio} ─────┼──────────────────────────────────│  chunk work; send(progress)
 │  invoke('task_cancel', {taskId}) ─▶│ registry.cancel(taskId)=true      │  cancel.store(true)
 │◀── Channel: {cancelled} ───────────┼──────────────────────────────────│  → gửi Cancelled, dọn dẹp
 │        (hoặc)                       │                                  │
 │◀── Channel: {done, result} ────────┼──────────────────────────────────│  commit vào Document, send(done)
```

Chi tiết ký hiệu lệnh `_start` (dùng Tauri v2 `Channel` truyền như tham số):

```rust
use tauri::{AppHandle, State, ipc::Channel};

#[tauri::command]
pub async fn image_convert_start(
    app: AppHandle,
    engine: State<'_, EngineState>,
    req: ConvertRequest,
    on_event: Channel<TaskEvent<ConvertResult>>,   // scoped tới đúng lời gọi này
) -> PfResult<TaskHandle> {
    validate_convert(&req)?;                        // đồng bộ, lỗi trả ngay
    let (task_id, cancel) = engine.tasks().register(TaskKind::Convert);
    let handle = TaskHandle { task_id: task_id.clone(), kind: TaskKind::Convert,
                              accepted_at: now_rfc3339() };
    let eng = engine.inner().clone();               // Arc
    rayon::spawn(move || {
        let mut emit = |p: TaskProgress| { let _ = on_event.send(TaskEvent::Progress(p)); };
        match run_convert(&eng, &req, &cancel, &mut emit) {
            Ok(_) if cancel.is_set() => { let _ = on_event.send(TaskEvent::Cancelled { task_id: task_id.clone() }); }
            Ok(result)               => { let _ = on_event.send(TaskEvent::Done { task_id: task_id.clone(), result }); }
            Err(e)                   => { let _ = on_event.send(TaskEvent::Failed { task_id: task_id.clone(), error: e.to_dto() }); }
        }
        eng.tasks().finish(&task_id);
        // Tùy chọn: mirror ra event toàn cục cho Task Manager UI (§11.3)
        let _ = app.emit("convert:done", &task_id);
    });
    Ok(handle)                                      // trả NGAY
}
```

Rationale chọn **Channel** làm cơ chế chính thay vì `emit`/`listen` toàn cục:

| Tiêu chí | `Channel<T>` (chọn) | Global `emit` + `listen` |
|----------|---------------------|--------------------------|
| Định tuyến | Gắn đúng lời gọi phát sinh nó → không cần lọc `taskId` thủ công | Broadcast; mọi listener nhận, phải tự lọc |
| Thứ tự | Đảm bảo FIFO trong một channel | Không đảm bảo mạnh khi nhiều nguồn |
| Typing | Generic `TaskEvent<R>` type-safe | Payload `unknown`, phải ép kiểu |
| Dọn dẹp | Tự đóng khi Promise/handler hết vòng đời | Phải `unlisten()` thủ công, dễ rò |
| Throughput | Đường IPC nhanh, hỗ trợ cả bytes | Qua bus event chung |

Global `emit` vẫn dùng cho **thông báo cross-cutting** (nhiều cửa sổ, Task Manager tổng, autosave) — xem §11.3. Với progress của một tác vụ cụ thể, **Channel là chuẩn**.

## 5.3 Throttle progress

INV-ASYNC-2: worker **không** phát progress mỗi pixel. Quy tắc phát:

```
emit khi (now - last_emit) >= PROGRESS_MIN_INTERVAL_MS  HOẶC  (ratio - last_ratio) >= 0.02
PROGRESS_MIN_INTERVAL_MS = 33   // ~30 msg/s, khớp 1 khung hình
```

Điều này tránh làm ngập bus IPC (một convert 16 MPix có thể có hàng nghìn chunk).

## 5.4 Cancellation (hủy)

Hủy là **hợp tác (cooperative)**, không kill thread:

```rust
#[derive(Clone, Default)]
pub struct CancelToken(std::sync::Arc<std::sync::atomic::AtomicBool>);
impl CancelToken {
    pub fn set(&self)      { self.0.store(true, std::sync::atomic::Ordering::Relaxed); }
    pub fn is_set(&self)   -> bool { self.0.load(std::sync::atomic::Ordering::Relaxed) }
}

#[tauri::command]
pub fn task_cancel(engine: State<'_, EngineState>, task_id: TaskId) -> PfResult<bool> {
    Ok(engine.tasks().cancel(&task_id)) // true nếu task tồn tại & đang chạy
}
```

INV-ASYNC-3: worker phải kiểm `cancel.is_set()` ở **ranh giới chunk** (tối đa mỗi ~16 ms công việc). Khi hủy: **không commit** kết quả một phần vào `Document` (giữ atomic), gửi `TaskEvent::Cancelled`, giải phóng buffer tạm. Undo history không ghi gì (INV-CMD-1 giữ nguyên).

INV-ASYNC-4: một `task_id` chỉ nhận đúng **một** sự kiện kết thúc (`done` XOR `failed` XOR `cancelled`).

---

# 6. Truyền buffer ảnh lớn giữa Rust và JS

## 6.1 Vấn đề

Một canvas 16 MPix RGBA8 = 64 MB (`00-foundation` §9). Buffer canonical ở Rust (INV-ARCH-1); Canvas ở FE cần bytes để `putImageData`/`createImageBitmap`. Cần đường truyền **nhanh, ít cấp phát, không phá invariant sở hữu**.

## 6.2 So sánh phương án

| Phương án | Overhead kích thước | CPU 2 đầu | "Zero-copy"? | Ưu | Nhược | Dùng cho |
|-----------|--------------------|-----------|--------------|-----|-------|----------|
| **base64 trong JSON** | +33% (64→85 MB) | encode (Rust) + decode (JS) + parse JSON | Không (nhiều bản sao) | Đơn giản, đồng nhất | Chậm & ngốn RAM ở buffer lớn; chặn parser | Chỉ payload nhỏ: selection mask, swatch (theo `00-foundation` §4 S5) |
| **Raw bytes → ArrayBuffer** (`tauri::ipc::Response`) | 0% | 1 bản sao vào JS heap | Gần zero-copy (không base64, không JSON cho phần bytes) | Nhanh nhất cho pull đồng bộ; typing rõ | FE phải tự biết `width/height` (đặt trong request) | **Hot path**: kéo snapshot vùng để blit lên Canvas |
| **Channel\<bytes\> (stream)** | 0% | 1 bản sao / chunk | Gần zero-copy | Đẩy tăng dần (tile-by-tile), phối hợp progress | Cần giao thức đóng khung chunk | Convert lớn: stream kết quả theo tile khi xong |
| **Shared temp file (PNG)** | Nén PNG (nhỏ hơn raw) | encode PNG (Rust) + decode (Chromium) | N/A (qua đĩa) | Offload decode sang webview; OS page-cache; xem bằng tool ngoài | Latency đĩa; phải dọn file; đồng bộ hóa | Asset tĩnh lớn, kết quả export, `working/*.png` |
| **Asset protocol** (`convertFileSrc` → `asset://`) | Nén PNG | Chromium decode (off main thread nếu `createImageBitmap`) | N/A | Webview stream + cache + range; không serialize thủ công | Cần file trên đĩa + cấu hình scope; không hợp cập nhật nhỏ liên tục | Ảnh gốc `original/`, `thumbnails/`, preview export |

## 6.3 Quyết định (hai tầng)

**Tầng nóng (đọc để render, tần suất cao, cần độ trễ thấp): dùng RAW BYTES → ArrayBuffer.**
FE gọi snapshot với vùng đã biết kích thước; response là đúng `w*h*4` bytes RGBA8 (không base64, không JSON cho phần pixel):

```rust
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRequest {
    pub layer_id: LayerId,           // NONE_ID (0) = ảnh đã composite toàn document
    pub frame_id: FrameId,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rect: Option<Rect>,          // None = toàn buffer; Some = vùng con (theo stride)
    pub format: PixelFormat,         // hiện tại luôn 'rgba8'
}

/// Trả RAW RGBA8: độ dài = rect.w * rect.h * 4. FE dựng ImageData(rect.w, rect.h).
#[tauri::command]
pub fn image_layer_snapshot(
    engine: State<'_, EngineState>,
    req: SnapshotRequest,
) -> PfResult<tauri::ipc::Response> {
    let bytes = engine.read()?.snapshot_rgba8(&req)?;   // packed, không stride padding
    Ok(tauri::ipc::Response::new(bytes))                // → ArrayBuffer ở JS
}
```

FE biết `w,h` vì chính nó truyền `rect` (hoặc lấy từ `PixelBufferHeader` qua `image_layer_header`), nên **không cần** đóng gói header vào bytes → giữ đường bytes thuần túy.

**Tầng lạnh (asset tĩnh, kết quả lớn, ít đổi): dùng ASSET PROTOCOL + PNG.**
Ảnh gốc, thumbnail, preview export, cel PNG trong bundle được phục vụ qua `convertFileSrc(path)`; webview `createImageBitmap` giải mã PNG **off main thread**, tận dụng cache. Điều này offload việc decode khỏi cả Rust-IPC lẫn main thread JS.

**base64**: chỉ cho payload nhỏ đi kèm JSON (selection `maskBase64`, xem `00-foundation` §5.7). Không dùng cho pixel buffer.

**Streaming Channel\<bytes\>**: dùng khi convert xong buffer lớn và muốn hiển thị dần theo tile (tùy chọn `06-export`/`02-canvas-renderer`), payload đóng khung `{ tileIndex, header, bytes }`.

Ghi chú "zero-copy": qua ranh giới webview IPC **không có** zero-copy tuyệt đối (bytes luôn được sao vào JS heap thành `ArrayBuffer`). "Gần zero-copy" ở đây nghĩa là **loại bỏ base64 và JSON-parse cho phần pixel** — chỉ còn đúng một `memcpy` vào heap. Với buffer cực lớn, đường asset-protocol + `createImageBitmap` giữ pixel **ngoài** JS heap chính (nằm trong ImageBitmap của GPU/worker), là lựa chọn tiết kiệm nhất.

## 6.4 Chiều ghi (FE → BE)

FE **không** đẩy pixel buffer lớn xuống Rust. Nó chỉ gửi **delta** dưới dạng `CommandRecord::DrawPixels(PixelPatch)` (`00-foundation` §5.11) — vốn nhỏ (vài chục–vài trăm `PixelDelta`). Trường hợp cần nạp ảnh (import), FE truyền **đường dẫn file** hoặc để Rust đọc clipboard, không truyền bytes ảnh qua JSON.

```ts
// ipc/binary.ts
export async function fetchSnapshot(req: SnapshotRequest, w: number, h: number): Promise<ImageData> {
  const buf = await invoke<ArrayBuffer>('image_layer_snapshot', { req });
  return new ImageData(new Uint8ClampedArray(buf), w, h); // 1 view, không copy thêm
}
export function assetUrl(relPath: string): string {
  return convertFileSrc(relPath); // asset://... cho <img>/createImageBitmap
}
```

---

# 7. Ánh xạ lỗi Rust → TS

Mọi command trả `PfResult<T> = Result<T, PfError>`. `PfError` serialize thành `ErrorDto` **ổn định** (`00-foundation` §8.2). Lỗi của task async đến qua `TaskEvent::Failed { error: ErrorDto }`.

Bảng ánh xạ nguồn lỗi → `code`/`kind`/`retryable` (trích, đầy đủ ở `00-foundation` §8):

| Tình huống IPC | `PfError` | `kind` | `code` (mẫu) | `retryable` |
|----------------|-----------|--------|--------------|-------------|
| File không mở được | `Io` | `io` | `io` | true |
| Định dạng import lạ | `Decode(UnsupportedFormat)` | `decode` | `decode-unsupported-format` | false |
| Ảnh vượt `MAX_IMPORT_DIM` | `Decode(TooLarge)` | `decode` | `decode-too-large` | false |
| project.json version mới hơn app | `Schema(TooNew)` | `schema` | `schema-too-new` | false |
| Canvas quá lớn | `Limit(CanvasDim)` | `limit` | `limit-canvas-dim` | false |
| Palette > 256 màu | `Palette(TooManyColors)` | `palette` | `palette-too-many-colors` | false |
| Sửa entry bị lock | `Palette(EntryLocked)` | `palette` | `palette-entry-locked` | false |
| Tile ngoài grid | `Tileset(OutOfGrid)` | `tileset` | `tileset-out-of-grid` | false |
| Request sai field | `InvalidArg` | `invalid-arg` | `invalid-arg` | false |
| Plugin chạy lỗi | `Plugin(Failed)` | `plugin` | `plugin-failed` | true |

Hợp đồng phía FE (bất biến): **chỉ** dùng `code`/`kind`/`retryable` để ra quyết định; `message` chỉ để log. Đây là ràng buộc kế thừa `00-foundation` §8.2, áp dụng cho cả lỗi đồng bộ (throw) lẫn lỗi task (event).

```ts
// ipc/errors.ts
import type { ErrorDto } from './types';
export class PfClientError extends Error {
  constructor(public readonly dto: ErrorDto) { super(dto.message); this.name = 'PfClientError'; }
  get code()      { return this.dto.code; }
  get kind()      { return this.dto.kind; }
  get retryable() { return this.dto.retryable; }
}
/** Chuẩn hóa mọi thứ ném ra từ invoke() về PfClientError. */
export function toPfError(raw: unknown): PfClientError {
  if (raw && typeof raw === 'object' && 'code' in raw && 'kind' in raw) {
    return new PfClientError(raw as ErrorDto);
  }
  return new PfClientError({
    code: 'internal', kind: 'internal',
    message: typeof raw === 'string' ? raw : 'Unknown IPC error',
    retryable: false, details: null,
  });
}
```

---

# 8. Danh mục command đầy đủ theo module

Quy ước trình bày: mỗi module có (a) bảng liệt kê command; (b) khai báo Rust/TS cho request/response quan trọng. Kiểu tham chiếu core lấy từ `00-foundation` §5. Cột **Async** = ✓ nghĩa là lệnh `_start` trả `TaskHandle` + Channel.

## 8.1 Module `system`

| Command | TS | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|----------|--------|--------|-----------|
| `system_info` | `system.info()` | Lấy version app + API, OS/arch | — | `SystemInfo` | — |
| `system_capabilities` | `system.capabilities()` | Định dạng import/export & feature flags được bật | — | `Capabilities` | — |
| `task_status` | `system.taskStatus(taskId)` | Truy vấn trạng thái một task | `taskId: TaskId` | `TaskInfo` | `invalid-arg` (không có task) |
| `task_list` | `system.taskList()` | Liệt kê task đang chạy | — | `TaskInfo[]` | — |
| `task_cancel` | `system.taskCancel(taskId)` | Yêu cầu hủy task | `taskId: TaskId` | `bool` | — |

```rust
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub app_version: String,     // "0.1.0"
    pub api_version: String,     // API_VERSION
    pub os: String,              // "macos" | "linux"
    pub arch: String,            // "aarch64" | "x86_64"
    pub schema_version: u32,     // SCHEMA_VERSION của project.json (00-foundation §7)
}
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub import_formats: Vec<String>,   // ["png","jpg","jpeg"] (webp = future)
    pub export_targets: Vec<String>,   // ["png","tileset","godot","unity"]
    pub features: Vec<String>,         // flags động, vd ["dithering","tileset","plugins"]
    pub max_canvas_dim: u32,           // = MAX_CANVAS_DIM
    pub max_palette_colors: u32,       // = MAX_PALETTE_COLORS
}
```

```ts
export interface SystemInfo {
  appVersion: string; apiVersion: string; os: string; arch: string; schemaVersion: number;
}
export interface Capabilities {
  importFormats: string[]; exportTargets: string[]; features: string[];
  maxCanvasDim: number; maxPaletteColors: number;
}
```

## 8.2 Module `project`

| Command | TS | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|----------|--------|--------|-----------|
| `project_new` | `project.new(req)` | Tạo Document rỗng | `NewProjectRequest` | `DocumentState` | `limit-canvas-dim`, `limit-total-pixels` |
| `project_open` | `project.open(path)` | Mở bundle `.pixelforge` | `path: String` | `DocumentState` | `io`, `schema-*`, `schema` (dangling ref) |
| `project_save` | `project.save()` | Lưu vào path hiện tại (atomic) | — | `ProjectSaveResult` | `io`, `internal` |
| `project_save_as` | `project.saveAs(path)` | Lưu sang path mới | `path: String` | `ProjectSaveResult` | `io` |
| `project_export_bundle` | `project.exportBundle(path)` | Xuất `.pxf` (zip) để chia sẻ | `path: String` | `ProjectSaveResult` | `io` |
| `project_close` | `project.close()` | Đóng Document trong bộ nhớ | — | `()` | — |
| `project_state` | `project.state()` | Lấy `DocumentState` (metadata, không pixel) | — | `DocumentState` | — |
| `project_set_metadata` | `project.setMetadata(patch)` | Đổi name/author | `MetadataPatch` | `DocumentMetadata` | `invalid-arg` |
| `project_set_viewport` | `project.setViewport(vp)` | Lưu trạng thái xem (session) | `Viewport` | `()` | `invalid-arg` (zoom ngoài dải) |
| `project_recent_list` | `project.recentList()` | Danh sách mở gần đây | — | `RecentEntry[]` | — |

`DocumentState`, `Viewport`, `DocumentMetadata` lấy nguyên từ `00-foundation` §5.10, §5.8. `DocumentState.cels` là metadata (`CelRecord[]`); pixel lấy riêng qua §8.3.

```rust
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct NewProjectRequest {
    pub width: u32, pub height: u32,      // pixel-grid space, ≤ MAX_CANVAS_DIM
    #[serde(default)] pub color_mode: ColorMode,
    #[serde(default)] pub name: Option<String>,
}
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct MetadataPatch {
    #[serde(default)] pub name: Option<String>,
    #[serde(default)] pub author: Option<Option<String>>, // Some(None) = xóa author
}
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ProjectSaveResult { pub path: String, pub bytes_written: u64, pub saved_at: String }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct RecentEntry { pub path: String, pub name: String, pub modified_at: String, pub thumbnail: Option<String> }
```

```ts
export interface NewProjectRequest { width: number; height: number; colorMode?: ColorMode; name?: string | null }
export interface MetadataPatch { name?: string | null; author?: string | null }
export interface ProjectSaveResult { path: string; bytesWritten: number; savedAt: string }
export interface RecentEntry { path: string; name: string; modifiedAt: string; thumbnail?: string | null }
```

Ghi chú: `project_save` tuân `INV-FS-1/2` (`00-foundation` §7.1): ghi assets trước, `project.json` atomic (temp + rename) sau cùng.

## 8.3 Module `image` (import / convert / edit)

### 8.3.1 Import & đọc pixel

| Command | TS | Async | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|:---:|----------|--------|--------|-----------|
| `image_import` | `image.import(req)` | | Decode 1 ảnh (Path/Clipboard), lưu `original/`, tạo thumbnail | `ImportRequest` | `ImportResult` | `io`, `decode-*` |
| `image_import_folder_start` | `image.importFolderStart(req,ch)` | ✓ | Import batch cả thư mục | `FolderImportRequest` | `TaskHandle` | `io`, `decode-*` |
| `image_layer_header` | `image.layerHeader(req)` | | Lấy `PixelBufferHeader` của một cel | `HeaderRequest` | `PixelBufferHeader` | `invalid-arg` (dangling id) |
| `image_layer_snapshot` | `image.snapshot(req,w,h)` | | Kéo RAW RGBA8 để blit (§6) | `SnapshotRequest` | `ArrayBuffer` | `invalid-arg` |
| `image_source_snapshot` | `image.sourceSnapshot(id)` | | Kéo RAW ảnh gốc đã decode | `sourceId: u32` | `ArrayBuffer` | `invalid-arg` |

### 8.3.2 Convert (nặng, async)

| Command | TS | Async | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|:---:|----------|--------|--------|-----------|
| `image_convert_preview` | `image.convertPreview(req)` | | Preview nhanh, độ phân giải thấp (đồng bộ, ≤ ~64² đầu ra) | `ConvertRequest` | `ArrayBuffer` | `invalid-arg`, `limit-*` |
| `image_convert_start` | `image.convertStart(req,ch)` | ✓ | Chạy full pipeline resize→quantize→dither | `ConvertRequest` | `TaskHandle` | `invalid-arg`, `limit-*`, `palette-*` |

### 8.3.3 Chỉnh sửa / History (cửa hẹp cho mọi mutation — cross-ref `03-undo-history`)

| Command | TS | Async | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|:---:|----------|--------|--------|-----------|
| `edit_apply` | `edit.apply(cmd)` | | Áp một `CommandRecord`, push undo stack | `CommandRecord` | `EditResult` | `invalid-arg`, `history`, `palette-entry-locked` |
| `edit_undo` | `edit.undo()` | | Hoàn tác 1 bước | — | `EditResult` | `history` (stack rỗng) |
| `edit_redo` | `edit.redo()` | | Làm lại 1 bước | — | `EditResult` | `history` |
| `edit_history_state` | `edit.historyState()` | | Trạng thái nút Undo/Redo | — | `HistoryState` | — |
| `edit_stroke_begin` | `edit.strokeBegin(req)` | | Mở phiên vẽ live (gộp thành 1 Command) | `StrokeBeginRequest` | `StrokeSession` | `invalid-arg` |
| `edit_stroke_push` | `edit.strokePush(id,deltas)` | | Đẩy delta trong lúc kéo chuột | `StrokePushRequest` | `AffectedRegion` | `history` |
| `edit_stroke_commit` | `edit.strokeCommit(id)` | | Chốt phiên → 1 `CommandRecord::DrawPixels` | `strokeId: String` | `EditResult` | `history` |
| `edit_stroke_cancel` | `edit.strokeCancel(id)` | | Hủy phiên, không vào history | `strokeId: String` | `()` | — |
| `image_crop` | `image.crop(rect)` | | Cắt canvas (tạo Command, undoable) | `Rect` | `EditResult` | `limit-*`, `selection-out-of-bounds` |
| `image_background_remove_start` | `image.backgroundRemoveStart(req,ch)` | ✓ | Xóa nền (v0.2 / plugin AI) | `BackgroundRemoveRequest` | `TaskHandle` | `invalid-arg`, `plugin-*` |

Rationale cửa hẹp: **mọi mutation undoable đi qua `edit_apply(CommandRecord)`** (kể cả layer add/remove/reorder, replace-color — vì `CommandRecord` đã liệt kê chúng ở `00-foundation` §5.11). Điều này (a) thỏa `INV-CMD-1` (round-trip), (b) tự động cho plugin vào history mà không mở rộng bề mặt IPC (`INV-ARCH-3`, §13). Wrapper TS §10 cung cấp helper tiện dụng (`edit.addLayer(...)`) chỉ là factory dựng `CommandRecord` rồi gọi `edit_apply`.

Phiên stroke tồn tại vì lý do hiệu năng: khi kéo Pencil, FE vẽ tạm trên overlay Canvas và đẩy delta theo lô; `commit` tạo **một** Command duy nhất (INV: Undo một lần hủy cả nét) — tránh 1 Command/pixel.

```rust
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ImportRequest { pub source: ImportSource, #[serde(default)] pub as_new_document: bool }
#[derive(Deserialize)] #[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum ImportSource { Path(String), Clipboard }   // bytes ảnh KHÔNG truyền qua JSON

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub source_id: u32,                 // handle ảnh gốc trong original/
    pub header: PixelBufferHeader,      // 00-foundation §5.4
    pub thumbnail_asset: String,        // đường tương đối → convertFileSrc
}

#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ConvertRequest {
    pub source_id: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_layer_id: Option<LayerId>,   // None = tạo layer mới
    pub grid_size: GridSize,                 // 00-foundation §3.2
    pub resize_algorithm: ResizeAlgorithm,   // định nghĩa ở 01-image-pipeline
    pub color_count: u16,                    // 2..=MAX_PALETTE_COLORS
    pub palette_mode: PaletteMode,
    pub dithering: Dithering,
    #[serde(default)] pub pixel_size: u8,    // 2/4/8/16/32: chỉ metadata hiển thị
}
#[derive(Deserialize, Serialize)] #[serde(rename_all = "camelCase")]
pub struct GridSize { pub w: u32, pub h: u32 }

#[derive(Deserialize)] #[serde(rename_all = "kebab-case")]
pub enum ResizeAlgorithm { Nearest, Bilinear, Bicubic, Lanczos }
#[derive(Deserialize)] #[serde(rename_all = "kebab-case")]
pub enum Dithering { None, FloydSteinberg, Bayer, Atkinson, Sierra }

#[derive(Deserialize)] #[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum PaletteMode {
    AutoDetect,                   // trích palette mới từ ảnh
    Custom { palette_id: PaletteId },
    Import { path: String },      // .gpl/.hex/.json
    Lock   { palette_id: PaletteId }, // khớp về palette có sẵn, không tạo màu mới
}

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ConvertResult {
    pub layer_id: LayerId,
    pub palette_id: PaletteId,
    pub header: PixelBufferHeader,
    pub distinct_colors: u16,
}

#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct StrokeBeginRequest { pub layer_id: LayerId, pub frame_id: FrameId, pub label: String }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct StrokeSession { pub stroke_id: String }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct StrokePushRequest { pub stroke_id: String, pub deltas: Vec<PixelDelta> } // §5.11
```

```ts
export type ImportSource = { type: 'path'; data: string } | { type: 'clipboard' };
export interface ImportRequest { source: ImportSource; asNewDocument?: boolean }
export interface ImportResult { sourceId: number; header: PixelBufferHeader; thumbnailAsset: string }

export interface GridSize { w: number; h: number }
export type ResizeAlgorithm = 'nearest' | 'bilinear' | 'bicubic' | 'lanczos';
export type Dithering = 'none' | 'floyd-steinberg' | 'bayer' | 'atkinson' | 'sierra';
export type PaletteMode =
  | { type: 'auto-detect' }
  | { type: 'custom'; data: { paletteId: PaletteId } }
  | { type: 'import'; data: { path: string } }
  | { type: 'lock'; data: { paletteId: PaletteId } };
export interface ConvertRequest {
  sourceId: number; targetLayerId?: LayerId | null;
  gridSize: GridSize; resizeAlgorithm: ResizeAlgorithm;
  colorCount: number; paletteMode: PaletteMode; dithering: Dithering; pixelSize?: number;
}
export interface ConvertResult { layerId: LayerId; paletteId: PaletteId; header: PixelBufferHeader; distinctColors: number }
export interface StrokeSession { strokeId: string }
```

## 8.4 Module `palette` (cross-ref `04-palette-system`)

| Command | TS | Async | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|:---:|----------|--------|--------|-----------|
| `palette_list` | `palette.list()` | | Liệt kê palette của Document | — | `Palette[]` | — |
| `palette_create` | `palette.create(req)` | | Tạo palette rỗng/từ màu cho trước | `CreatePaletteRequest` | `Palette` | `palette-too-many-colors`, `limit` |
| `palette_delete` | `palette.delete(id)` | | Xóa palette | `id: PaletteId` | `()` | `invalid-arg` |
| `palette_set_active` | `palette.setActive(id)` | | Đặt activePalette | `id: PaletteId` | `()` | `invalid-arg` |
| `palette_extract_start` | `palette.extractStart(req,ch)` | ✓ | Trích palette từ ảnh (median-cut/k-means, OKLab) | `ExtractRequest` | `TaskHandle` | `invalid-arg`, `palette-too-many-colors` |
| `palette_add_entry` | `palette.addEntry(req)` | | Thêm ô màu | `AddEntryRequest` | `EditResult` | `palette-too-many-colors` |
| `palette_remove_entry` | `palette.removeEntry(req)` | | Xóa ô màu (remap index) | `EntryRef` | `EditResult` | `palette-entry-not-found`, `palette-entry-locked` |
| `palette_set_entry` | `palette.setEntry(req)` | | Đổi màu/tên/lock 1 ô | `SetEntryRequest` | `EditResult` | `palette-entry-locked` |
| `palette_merge_similar` | `palette.mergeSimilar(req)` | | Gộp màu gần nhau (ΔE_OK) | `MergeSimilarRequest` | `EditResult` | `palette-entry-locked` |
| `palette_replace_color` | `palette.replaceColor(req)` | | Thay 1 màu trên toàn buffer | `ReplaceColorRequest` | `EditResult` | `palette-entry-not-found` |
| `palette_sort` | `palette.sort(req)` | | Sắp xếp (hue/lum/…) + remap index | `SortRequest` | `EditResult` | — |
| `palette_import` | `palette.import(req)` | | Nạp GPL/HEX/JSON | `ImportPaletteRequest` | `Palette` | `io`, `palette-unsupported-format` |
| `palette_export` | `palette.export(req)` | | Xuất GPL/HEX/JSON | `ExportPaletteRequest` | `ProjectSaveResult` | `io`, `palette-unsupported-format` |

Các lệnh **đụng pixel** (`merge_similar`, `replace_color`, `sort` remap, `remove_entry`) tạo `CommandRecord` nội bộ và trả `EditResult` (vào history — `INV-PAL-2`, `00-foundation` §5.3). Lệnh thuần metadata (`create`, `set_active`, `import`, `export`) không vào history.

```rust
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ExtractRequest { pub source_id: u32, pub color_count: u16, pub algorithm: QuantizeAlgorithm }
#[derive(Deserialize)] #[serde(rename_all = "kebab-case")]
pub enum QuantizeAlgorithm { MedianCut, KMeans, Octree } // chi tiết 01-image-pipeline
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ExtractResult { pub palette_id: PaletteId, pub color_count: u16 }

#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct MergeSimilarRequest { pub palette_id: PaletteId, pub threshold: f32 } // ΔE_OK
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ReplaceColorRequest { pub layer_id: LayerId, pub from: Rgba8, pub to: Rgba8, #[serde(default)] pub tolerance: f32 }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct SortRequest { pub palette_id: PaletteId, pub key: SortKey }
#[derive(Deserialize)] #[serde(rename_all = "kebab-case")]
pub enum SortKey { Hue, Luminance, Saturation, Popularity }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ImportPaletteRequest { pub path: String, pub format: PaletteFormat }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ExportPaletteRequest { pub palette_id: PaletteId, pub path: String, pub format: PaletteFormat }
#[derive(Deserialize, Serialize)] #[serde(rename_all = "kebab-case")]
pub enum PaletteFormat { Gpl, Hex, Json }
```

```ts
export type QuantizeAlgorithm = 'median-cut' | 'k-means' | 'octree';
export type SortKey = 'hue' | 'luminance' | 'saturation' | 'popularity';
export type PaletteFormat = 'gpl' | 'hex' | 'json';
export interface ExtractRequest { sourceId: number; colorCount: number; algorithm: QuantizeAlgorithm }
export interface ExtractResult { paletteId: PaletteId; colorCount: number }
export interface MergeSimilarRequest { paletteId: PaletteId; threshold: number }
export interface ReplaceColorRequest { layerId: LayerId; from: Rgba8; to: Rgba8; tolerance?: number }
export interface SortRequest { paletteId: PaletteId; key: SortKey }
```

## 8.5 Module `tileset` (cross-ref `05-tileset-spritesheet`)

| Command | TS | Async | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|:---:|----------|--------|--------|-----------|
| `tileset_list` | `tileset.list()` | | Liệt kê tileset | — | `Tileset[]` | — |
| `tileset_create` | `tileset.create(req)` | | Tạo tileset từ layer nguồn + kích thước tile | `CreateTilesetRequest` | `Tileset` | `tileset-non-divisible`, `tileset-source-missing` |
| `tileset_delete` | `tileset.delete(id)` | | Xóa tileset | `id: TilesetId` | `()` | `invalid-arg` |
| `tileset_set_grid` | `tileset.setGrid(req)` | | Đổi tileWidth/Height, tính lại columns/rows | `SetGridRequest` | `Tileset` | `tileset-non-divisible` |
| `tile_duplicate` | `tileset.tileDuplicate(req)` | | Nhân bản tile | `TileRef` | `EditResult` | `tileset-out-of-grid` |
| `tile_delete` | `tileset.tileDelete(req)` | | Xóa tile | `TileRef` | `EditResult` | `invalid-arg` |
| `tile_rename` | `tileset.tileRename(req)` | | Đổi tên tile | `TileRenameRequest` | `EditResult` | `invalid-arg` |
| `tile_set_transform` | `tileset.tileSetTransform(req)` | | Đặt flip/rotate (không bake pixel) | `TileTransformRequest` | `EditResult` | `invalid-arg` |
| `tile_move` | `tileset.tileMove(req)` | | Di chuyển tile trong grid | `TileMoveRequest` | `EditResult` | `tileset-out-of-grid` |
| `tileset_seamless_preview` | `tileset.seamlessPreview(req)` | | Render vùng N×N tile lặp để kiểm tra nối liền | `SeamlessPreviewRequest` | `ArrayBuffer` | `invalid-arg` |

`Tile`, `Tileset`, `TileTransform`, `Rotation` lấy nguyên từ `00-foundation` §5.9. Tile **tham chiếu** vùng source (không copy) → `tile_duplicate`/`tile_move` rẻ; `INV-TILE-1/2` được enforce khi `tileset_set_grid`/`tileset_create`.

```rust
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct CreateTilesetRequest {
    pub name: String, pub source_layer_id: LayerId,
    pub tile_width: u32, pub tile_height: u32,   // 16/32/64 (README), cho phép >0
}
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct SetGridRequest { pub tileset_id: TilesetId, pub tile_width: u32, pub tile_height: u32 }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct TileRef { pub tileset_id: TilesetId, pub tile_id: TileId }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct TileTransformRequest { pub tileset_id: TilesetId, pub tile_id: TileId, pub transform: TileTransform }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct SeamlessPreviewRequest { pub tileset_id: TilesetId, pub tile_id: TileId, pub repeat: u32 } // vd 3 → lưới 3×3
```

```ts
export interface CreateTilesetRequest { name: string; sourceLayerId: LayerId; tileWidth: number; tileHeight: number }
export interface SetGridRequest { tilesetId: TilesetId; tileWidth: number; tileHeight: number }
export interface TileRef { tilesetId: TilesetId; tileId: TileId }
export interface TileTransformRequest { tilesetId: TilesetId; tileId: TileId; transform: TileTransform }
export interface SeamlessPreviewRequest { tilesetId: TilesetId; tileId: TileId; repeat: number }
```

## 8.6 Module `spritesheet` (cross-ref `05-tileset-spritesheet`)

| Command | TS | Async | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|:---:|----------|--------|--------|-----------|
| `spritesheet_auto_slice_start` | `spritesheet.autoSliceStart(req,ch)` | ✓ | Tự dò lưới/vùng để cắt sprite | `AutoSliceRequest` | `TaskHandle` | `invalid-arg` |
| `spritesheet_manual_slice` | `spritesheet.manualSlice(req)` | | Cắt theo lưới cố định do người dùng nhập | `ManualSliceRequest` | `SliceResult` | `invalid-arg` |
| `spritesheet_detect_transparent` | `spritesheet.detectTransparent(req)` | | Trả các vùng trong suốt | `DetectRequest` | `Rect[]` | — |
| `spritesheet_detect_bounding_box` | `spritesheet.detectBoundingBox(req)` | | Bounding box của nội dung không trong suốt | `DetectRequest` | `Rect` | `selection-empty` |

```rust
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct AutoSliceRequest { pub layer_id: LayerId, pub alpha_threshold: u8, #[serde(default)] pub min_area: u32 }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ManualSliceRequest { pub layer_id: LayerId, pub cell_w: u32, pub cell_h: u32, #[serde(default)] pub margin: u32, #[serde(default)] pub spacing: u32 }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct DetectRequest { pub layer_id: LayerId, pub alpha_threshold: u8 }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct SliceResult { pub regions: Vec<Rect>, pub count: u32 }
```

```ts
export interface AutoSliceRequest { layerId: LayerId; alphaThreshold: number; minArea?: number }
export interface ManualSliceRequest { layerId: LayerId; cellW: number; cellH: number; margin?: number; spacing?: number }
export interface DetectRequest { layerId: LayerId; alphaThreshold: number }
export interface SliceResult { regions: Rect[]; count: number }
```

## 8.7 Module `export` (cross-ref `06-export`) — tất cả async

| Command | TS | Async | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|:---:|----------|--------|--------|-----------|
| `export_png_start` | `export.pngStart(req,ch)` | ✓ | Xuất 1 PNG (document/layer/selection) | `ExportPngRequest` | `TaskHandle` | `io`, `encode-*`, `limit-*` |
| `export_tileset_start` | `export.tilesetStart(req,ch)` | ✓ | Xuất tileset PNG + metadata | `ExportTilesetRequest` | `TaskHandle` | `io`, `encode-*` |
| `export_godot_start` | `export.godotStart(req,ch)` | ✓ | Xuất `tileset.png` + `tileset.json` (Godot) | `ExportGodotRequest` | `TaskHandle` | `io`, `encode-*` |
| `export_unity_start` | `export.unityStart(req,ch)` | ✓ | Xuất `tileset.png` + `tileset.json` (Unity) | `ExportUnityRequest` | `TaskHandle` | `io`, `encode-*` |
| `export_batch_start` | `export.batchStart(req,ch)` | ✓ | Batch export nhiều target/nhiều nguồn | `BatchExportRequest` | `TaskHandle` | `io`, `encode-*` |

```rust
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ExportPngRequest {
    pub target: RenderTarget,
    pub path: String,
    #[serde(default = "one")] pub scale: u8,      // nhân điểm ảnh (nearest) khi xuất
    #[serde(default)] pub transparent_bg: bool,
}
#[derive(Deserialize)] #[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum RenderTarget {
    Document,                        // composite toàn bộ layer
    Layer { layer_id: LayerId },
    Selection,                       // dùng selection hiện tại
    Tileset { tileset_id: TilesetId },
}
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ExportTilesetRequest {
    pub tileset_id: TilesetId, pub path: String,
    #[serde(default)] pub columns: Option<u32>,   // None = tự chọn
    #[serde(default)] pub spacing: u32, #[serde(default)] pub margin: u32,
    pub metadata_format: MetadataFormat,
}
#[derive(Deserialize)] #[serde(rename_all = "kebab-case")]
pub enum MetadataFormat { Json, GodotJson, UnityJson }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ExportResult { pub files: Vec<String>, pub bytes_written: u64 }
```

```ts
export type RenderTarget =
  | { type: 'document' } | { type: 'layer'; data: { layerId: LayerId } }
  | { type: 'selection' } | { type: 'tileset'; data: { tilesetId: TilesetId } };
export interface ExportPngRequest { target: RenderTarget; path: string; scale?: number; transparentBg?: boolean }
export type MetadataFormat = 'json' | 'godot-json' | 'unity-json';
export interface ExportTilesetRequest {
  tilesetId: TilesetId; path: string; columns?: number | null;
  spacing?: number; margin?: number; metadataFormat: MetadataFormat;
}
export interface ExportResult { files: string[]; bytesWritten: number }
```

Ghi chú: việc lật trục y cho engine đích (nếu cần) chỉ xảy ra **trong** các lệnh export này, **không** rò rỉ vào core types (`INV-COORD-1`, `00-foundation` §3.1).

## 8.8 Module `plugin` (cross-ref `07-plugin-system`)

| Command | TS | Async | Mục đích | Params | Trả về | Lỗi chính |
|---------|-----|:---:|----------|--------|--------|-----------|
| `plugin_list` | `plugin.list()` | | Liệt kê plugin đã cài | — | `PluginInfo[]` | — |
| `plugin_manifest` | `plugin.manifest(id)` | | Lấy manifest 1 plugin | `pluginId: String` | `PluginManifest` | `plugin-not-found` |
| `plugin_enable` | `plugin.enable(id)` | | Bật plugin | `pluginId: String` | `()` | `plugin-not-found`, `plugin-incompatible-api` |
| `plugin_disable` | `plugin.disable(id)` | | Tắt plugin | `pluginId: String` | `()` | `plugin-not-found` |
| `plugin_invoke_start` | `plugin.invokeStart(req,ch)` | ✓ | Chạy 1 hành động plugin (AI Upscale, Terrain…) | `PluginInvokeRequest` | `TaskHandle` | `plugin-*`, `invalid-arg` |

```rust
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct PluginInfo { pub id: String, pub name: String, pub version: String, pub enabled: bool, pub api_version: String }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct PluginInvokeRequest {
    pub plugin_id: String,
    pub action: String,             // action id trong manifest
    pub params: serde_json::Value,  // schema riêng của plugin (namespaced), core không diễn giải
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_layer_id: Option<LayerId>,
}
/// Kết quả plugin quy về CommandRecord để vào history (INV-ARCH-3, §13).
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct PluginInvokeResult { pub applied: bool, pub edit: Option<EditResult> }
```

```ts
export interface PluginInfo { id: string; name: string; version: string; enabled: boolean; apiVersion: string }
export interface PluginInvokeRequest {
  pluginId: string; action: string;
  params: Record<string, unknown>; targetLayerId?: LayerId | null;
}
export interface PluginInvokeResult { applied: boolean; edit?: EditResult | null }
```

---

# 9. Bảng tổng hợp TẤT CẢ command

| # | Command (Rust) | Module | Async | Args | Returns | `code` lỗi tiêu biểu | Since |
|---|----------------|--------|:---:|------|---------|----------------------|-------|
| 1 | `system_info` | system | | — | `SystemInfo` | — | 1.0 |
| 2 | `system_capabilities` | system | | — | `Capabilities` | — | 1.0 |
| 3 | `task_status` | system | | `TaskId` | `TaskInfo` | `invalid-arg` | 1.0 |
| 4 | `task_list` | system | | — | `TaskInfo[]` | — | 1.0 |
| 5 | `task_cancel` | system | | `TaskId` | `bool` | — | 1.0 |
| 6 | `project_new` | project | | `NewProjectRequest` | `DocumentState` | `limit-canvas-dim` | 1.0 |
| 7 | `project_open` | project | | `String` | `DocumentState` | `schema-too-new`,`io` | 1.0 |
| 8 | `project_save` | project | | — | `ProjectSaveResult` | `io` | 1.0 |
| 9 | `project_save_as` | project | | `String` | `ProjectSaveResult` | `io` | 1.0 |
| 10 | `project_export_bundle` | project | | `String` | `ProjectSaveResult` | `io` | 1.0 |
| 11 | `project_close` | project | | — | `()` | — | 1.0 |
| 12 | `project_state` | project | | — | `DocumentState` | — | 1.0 |
| 13 | `project_set_metadata` | project | | `MetadataPatch` | `DocumentMetadata` | `invalid-arg` | 1.0 |
| 14 | `project_set_viewport` | project | | `Viewport` | `()` | `invalid-arg` | 1.0 |
| 15 | `project_recent_list` | project | | — | `RecentEntry[]` | — | 1.0 |
| 16 | `image_import` | image | | `ImportRequest` | `ImportResult` | `decode-*`,`io` | 1.0 |
| 17 | `image_import_folder_start` | image | ✓ | `FolderImportRequest` | `TaskHandle` | `io`,`decode-*` | 1.0 |
| 18 | `image_layer_header` | image | | `HeaderRequest` | `PixelBufferHeader` | `invalid-arg` | 1.0 |
| 19 | `image_layer_snapshot` | image | | `SnapshotRequest` | `ArrayBuffer` | `invalid-arg` | 1.0 |
| 20 | `image_source_snapshot` | image | | `u32` | `ArrayBuffer` | `invalid-arg` | 1.0 |
| 21 | `image_convert_preview` | image | | `ConvertRequest` | `ArrayBuffer` | `invalid-arg`,`limit-*` | 1.0 |
| 22 | `image_convert_start` | image | ✓ | `ConvertRequest` | `TaskHandle` | `invalid-arg`,`palette-*` | 1.0 |
| 23 | `edit_apply` | image | | `CommandRecord` | `EditResult` | `history`,`palette-entry-locked` | 1.0 |
| 24 | `edit_undo` | image | | — | `EditResult` | `history` | 1.0 |
| 25 | `edit_redo` | image | | — | `EditResult` | `history` | 1.0 |
| 26 | `edit_history_state` | image | | — | `HistoryState` | — | 1.0 |
| 27 | `edit_stroke_begin` | image | | `StrokeBeginRequest` | `StrokeSession` | `invalid-arg` | 1.0 |
| 28 | `edit_stroke_push` | image | | `StrokePushRequest` | `AffectedRegion` | `history` | 1.0 |
| 29 | `edit_stroke_commit` | image | | `String` | `EditResult` | `history` | 1.0 |
| 30 | `edit_stroke_cancel` | image | | `String` | `()` | — | 1.0 |
| 31 | `image_crop` | image | | `Rect` | `EditResult` | `limit-*`,`selection-out-of-bounds` | 1.0 |
| 32 | `image_background_remove_start` | image | ✓ | `BackgroundRemoveRequest` | `TaskHandle` | `plugin-*` | 1.0 |
| 33 | `palette_list` | palette | | — | `Palette[]` | — | 1.0 |
| 34 | `palette_create` | palette | | `CreatePaletteRequest` | `Palette` | `palette-too-many-colors` | 1.0 |
| 35 | `palette_delete` | palette | | `PaletteId` | `()` | `invalid-arg` | 1.0 |
| 36 | `palette_set_active` | palette | | `PaletteId` | `()` | `invalid-arg` | 1.0 |
| 37 | `palette_extract_start` | palette | ✓ | `ExtractRequest` | `TaskHandle` | `palette-too-many-colors` | 1.0 |
| 38 | `palette_add_entry` | palette | | `AddEntryRequest` | `EditResult` | `palette-too-many-colors` | 1.0 |
| 39 | `palette_remove_entry` | palette | | `EntryRef` | `EditResult` | `palette-entry-locked` | 1.0 |
| 40 | `palette_set_entry` | palette | | `SetEntryRequest` | `EditResult` | `palette-entry-locked` | 1.0 |
| 41 | `palette_merge_similar` | palette | | `MergeSimilarRequest` | `EditResult` | `palette-entry-locked` | 1.0 |
| 42 | `palette_replace_color` | palette | | `ReplaceColorRequest` | `EditResult` | `palette-entry-not-found` | 1.0 |
| 43 | `palette_sort` | palette | | `SortRequest` | `EditResult` | — | 1.0 |
| 44 | `palette_import` | palette | | `ImportPaletteRequest` | `Palette` | `palette-unsupported-format` | 1.0 |
| 45 | `palette_export` | palette | | `ExportPaletteRequest` | `ProjectSaveResult` | `palette-unsupported-format` | 1.0 |
| 46 | `tileset_list` | tileset | | — | `Tileset[]` | — | 1.0 |
| 47 | `tileset_create` | tileset | | `CreateTilesetRequest` | `Tileset` | `tileset-non-divisible` | 1.0 |
| 48 | `tileset_delete` | tileset | | `TilesetId` | `()` | `invalid-arg` | 1.0 |
| 49 | `tileset_set_grid` | tileset | | `SetGridRequest` | `Tileset` | `tileset-non-divisible` | 1.0 |
| 50 | `tile_duplicate` | tileset | | `TileRef` | `EditResult` | `tileset-out-of-grid` | 1.0 |
| 51 | `tile_delete` | tileset | | `TileRef` | `EditResult` | `invalid-arg` | 1.0 |
| 52 | `tile_rename` | tileset | | `TileRenameRequest` | `EditResult` | `invalid-arg` | 1.0 |
| 53 | `tile_set_transform` | tileset | | `TileTransformRequest` | `EditResult` | `invalid-arg` | 1.0 |
| 54 | `tile_move` | tileset | | `TileMoveRequest` | `EditResult` | `tileset-out-of-grid` | 1.0 |
| 55 | `tileset_seamless_preview` | tileset | | `SeamlessPreviewRequest` | `ArrayBuffer` | `invalid-arg` | 1.0 |
| 56 | `spritesheet_auto_slice_start` | spritesheet | ✓ | `AutoSliceRequest` | `TaskHandle` | `invalid-arg` | 1.0 |
| 57 | `spritesheet_manual_slice` | spritesheet | | `ManualSliceRequest` | `SliceResult` | `invalid-arg` | 1.0 |
| 58 | `spritesheet_detect_transparent` | spritesheet | | `DetectRequest` | `Rect[]` | — | 1.0 |
| 59 | `spritesheet_detect_bounding_box` | spritesheet | | `DetectRequest` | `Rect` | `selection-empty` | 1.0 |
| 60 | `export_png_start` | export | ✓ | `ExportPngRequest` | `TaskHandle` | `encode-*`,`io` | 1.0 |
| 61 | `export_tileset_start` | export | ✓ | `ExportTilesetRequest` | `TaskHandle` | `encode-*`,`io` | 1.0 |
| 62 | `export_godot_start` | export | ✓ | `ExportGodotRequest` | `TaskHandle` | `encode-*`,`io` | 1.0 |
| 63 | `export_unity_start` | export | ✓ | `ExportUnityRequest` | `TaskHandle` | `encode-*`,`io` | 1.0 |
| 64 | `export_batch_start` | export | ✓ | `BatchExportRequest` | `TaskHandle` | `encode-*`,`io` | 1.0 |
| 65 | `plugin_list` | plugin | | — | `PluginInfo[]` | — | 1.0 |
| 66 | `plugin_manifest` | plugin | | `String` | `PluginManifest` | `plugin-not-found` | 1.0 |
| 67 | `plugin_enable` | plugin | | `String` | `()` | `plugin-incompatible-api` | 1.0 |
| 68 | `plugin_disable` | plugin | | `String` | `()` | `plugin-not-found` | 1.0 |
| 69 | `plugin_invoke_start` | plugin | ✓ | `PluginInvokeRequest` | `TaskHandle` | `plugin-failed` | 1.0 |

Tổng: **69 command**, trong đó **13 async** (`_start`). Nhóm sync-fast luôn trả trực tiếp; nhóm async luôn kèm `Channel<TaskEvent<R>>`.

---

# 10. Lớp wrapper TS type-safe

Mục tiêu: gọi `api.image.convertStart(req, handlers)` thay vì `invoke('image_convert_start', …)` với string thô — bắt lỗi kiểu tại compile-time, chuẩn hóa error, và ẩn cơ chế Channel.

```ts
// ipc/client.ts
import { invoke, Channel } from '@tauri-apps/api/core';
import { toPfError } from './errors';
import type { TaskEvent, TaskHandle, TaskId } from './types';

/** invoke() an toàn: chuẩn hóa lỗi về PfClientError. */
export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try { return await invoke<T>(cmd, args); }
  catch (raw) { throw toPfError(raw); }
}

/** Handler cho một task async. */
export interface TaskHandlers<R> {
  onProgress?(p: TaskEvent<R> & { type: 'progress' }): void;
  onDone(result: R): void;
  onFailed?(err: import('./errors').PfClientError): void;
  onCancelled?(): void;
}

/** Điều khiển task đã khởi động: cho phép hủy. */
export interface TaskController { readonly taskId: TaskId; cancel(): Promise<boolean> }

/** Khởi động một lệnh *_start, tự tạo Channel và định tuyến sự kiện. */
export async function startTask<Req, R>(
  cmd: string, req: Req, handlers: TaskHandlers<R>,
): Promise<TaskController> {
  const channel = new Channel<TaskEvent<R>>();
  channel.onmessage = (ev) => {
    switch (ev.type) {
      case 'progress':  handlers.onProgress?.(ev); break;
      case 'done':      handlers.onDone(ev.data.result); break;
      case 'failed':    handlers.onFailed?.(toPfError(ev.data.error)); break;
      case 'cancelled': handlers.onCancelled?.(); break;
    }
  };
  const handle = await call<TaskHandle>(cmd, { req, onEvent: channel });
  return {
    taskId: handle.taskId,
    cancel: () => call<boolean>('task_cancel', { taskId: handle.taskId }),
  };
}
```

```ts
// ipc/api.ts — bề mặt public, gom theo module
import { call, startTask, type TaskController, type TaskHandlers } from './client';
import type * as T from './types';

export const api = {
  system: {
    info:          () => call<T.SystemInfo>('system_info'),
    capabilities:  () => call<T.Capabilities>('system_capabilities'),
    taskStatus:    (taskId: T.TaskId) => call<T.TaskInfo>('task_status', { taskId }),
    taskList:      () => call<T.TaskInfo[]>('task_list'),
    taskCancel:    (taskId: T.TaskId) => call<boolean>('task_cancel', { taskId }),
  },
  project: {
    new:        (req: T.NewProjectRequest) => call<T.DocumentState>('project_new', { req }),
    open:       (path: string) => call<T.DocumentState>('project_open', { path }),
    save:       () => call<T.ProjectSaveResult>('project_save'),
    saveAs:     (path: string) => call<T.ProjectSaveResult>('project_save_as', { path }),
    close:      () => call<void>('project_close'),
    state:      () => call<T.DocumentState>('project_state'),
    setMetadata:(patch: T.MetadataPatch) => call<T.DocumentMetadata>('project_set_metadata', { patch }),
    setViewport:(vp: T.Viewport) => call<void>('project_set_viewport', { vp }),
    recentList: () => call<T.RecentEntry[]>('project_recent_list'),
  },
  image: {
    import:       (req: T.ImportRequest) => call<T.ImportResult>('image_import', { req }),
    layerHeader:  (req: T.HeaderRequest) => call<T.PixelBufferHeader>('image_layer_header', { req }),
    // Trả ArrayBuffer thô (§6). Caller đã biết w,h từ request/header.
    snapshot:     (req: T.SnapshotRequest) => call<ArrayBuffer>('image_layer_snapshot', { req }),
    convertPreview:(req: T.ConvertRequest) => call<ArrayBuffer>('image_convert_preview', { req }),
    convertStart: (req: T.ConvertRequest, h: TaskHandlers<T.ConvertResult>): Promise<TaskController> =>
                    startTask('image_convert_start', req, h),
    crop:         (rect: T.Rect) => call<T.EditResult>('image_crop', { rect }),
  },
  edit: {
    apply:        (command: T.CommandRecord) => call<T.EditResult>('edit_apply', { command }),
    undo:         () => call<T.EditResult>('edit_undo'),
    redo:         () => call<T.EditResult>('edit_redo'),
    historyState: () => call<T.HistoryState>('edit_history_state'),
    strokeBegin:  (req: T.StrokeBeginRequest) => call<T.StrokeSession>('edit_stroke_begin', { req }),
    strokePush:   (req: T.StrokePushRequest) => call<T.AffectedRegion>('edit_stroke_push', { req }),
    strokeCommit: (strokeId: string) => call<T.EditResult>('edit_stroke_commit', { strokeId }),
    strokeCancel: (strokeId: string) => call<void>('edit_stroke_cancel', { strokeId }),
    // Helper tiện dụng: dựng CommandRecord rồi đi qua cùng cửa hẹp edit_apply.
    addLayer:     (layer: T.Layer, at: number) =>
                    call<T.EditResult>('edit_apply', { command: { type: 'add-layer', data: { layer, at } } }),
  },
  palette: {
    list:         () => call<T.Palette[]>('palette_list'),
    create:       (req: T.CreatePaletteRequest) => call<T.Palette>('palette_create', { req }),
    delete:       (id: T.PaletteId) => call<void>('palette_delete', { id }),
    setActive:    (id: T.PaletteId) => call<void>('palette_set_active', { id }),
    extractStart: (req: T.ExtractRequest, h: TaskHandlers<T.ExtractResult>) =>
                    startTask('palette_extract_start', req, h),
    mergeSimilar: (req: T.MergeSimilarRequest) => call<T.EditResult>('palette_merge_similar', { req }),
    replaceColor: (req: T.ReplaceColorRequest) => call<T.EditResult>('palette_replace_color', { req }),
    sort:         (req: T.SortRequest) => call<T.EditResult>('palette_sort', { req }),
    import:       (req: T.ImportPaletteRequest) => call<T.Palette>('palette_import', { req }),
    export:       (req: T.ExportPaletteRequest) => call<T.ProjectSaveResult>('palette_export', { req }),
  },
  tileset: {
    list:            () => call<T.Tileset[]>('tileset_list'),
    create:          (req: T.CreateTilesetRequest) => call<T.Tileset>('tileset_create', { req }),
    delete:          (id: T.TilesetId) => call<void>('tileset_delete', { id }),
    setGrid:         (req: T.SetGridRequest) => call<T.Tileset>('tileset_set_grid', { req }),
    tileDuplicate:   (ref: T.TileRef) => call<T.EditResult>('tile_duplicate', { ref }),
    tileDelete:      (ref: T.TileRef) => call<T.EditResult>('tile_delete', { ref }),
    tileSetTransform:(req: T.TileTransformRequest) => call<T.EditResult>('tile_set_transform', { req }),
    seamlessPreview: (req: T.SeamlessPreviewRequest) => call<ArrayBuffer>('tileset_seamless_preview', { req }),
  },
  spritesheet: {
    autoSliceStart:      (req: T.AutoSliceRequest, h: TaskHandlers<T.SliceResult>) =>
                           startTask('spritesheet_auto_slice_start', req, h),
    manualSlice:         (req: T.ManualSliceRequest) => call<T.SliceResult>('spritesheet_manual_slice', { req }),
    detectTransparent:   (req: T.DetectRequest) => call<T.Rect[]>('spritesheet_detect_transparent', { req }),
    detectBoundingBox:   (req: T.DetectRequest) => call<T.Rect>('spritesheet_detect_bounding_box', { req }),
  },
  export: {
    pngStart:     (req: T.ExportPngRequest, h: TaskHandlers<T.ExportResult>) => startTask('export_png_start', req, h),
    tilesetStart: (req: T.ExportTilesetRequest, h: TaskHandlers<T.ExportResult>) => startTask('export_tileset_start', req, h),
    godotStart:   (req: T.ExportGodotRequest, h: TaskHandlers<T.ExportResult>) => startTask('export_godot_start', req, h),
    unityStart:   (req: T.ExportUnityRequest, h: TaskHandlers<T.ExportResult>) => startTask('export_unity_start', req, h),
    batchStart:   (req: T.BatchExportRequest, h: TaskHandlers<T.ExportResult>) => startTask('export_batch_start', req, h),
  },
  plugin: {
    list:        () => call<T.PluginInfo[]>('plugin_list'),
    manifest:    (id: string) => call<T.PluginManifest>('plugin_manifest', { pluginId: id }),
    enable:      (id: string) => call<void>('plugin_enable', { pluginId: id }),
    disable:     (id: string) => call<void>('plugin_disable', { pluginId: id }),
    invokeStart: (req: T.PluginInvokeRequest, h: TaskHandlers<T.PluginInvokeResult>) =>
                   startTask('plugin_invoke_start', req, h),
  },
} as const;
```

Ví dụ dùng (convert có progress + hủy):

```ts
const controller = await api.image.convertStart(req, {
  onProgress: (e) => (store.progress = e.data.ratio),
  onDone:     (r) => store.attachLayer(r.layerId, r.header),
  onFailed:   (err) => (err.retryable ? retry() : toast.error(err.code)),
  onCancelled:() => toast.info('convert-cancelled'),
});
// Người dùng bấm hủy:
await controller.cancel();
```

---

# 11. Danh mục event & typing

## 11.1 Sự kiện task (qua Channel — chuẩn)

Mọi task đẩy `TaskEvent<R>` qua Channel truyền vào lệnh `_start`. `R` theo domain:

| Lệnh `_start` | `R` (kiểu `result`) | Phase tiêu biểu |
|---------------|----------------------|-----------------|
| `image_convert_start` | `ConvertResult` | decode → resize → quantize → dither → finalize |
| `palette_extract_start` | `ExtractResult` | decode → quantize → finalize |
| `export_*_start` | `ExportResult` | compose → encode → write |
| `spritesheet_auto_slice_start` | `SliceResult` | decode → slice → finalize |
| `image_background_remove_start` | `EditResult` | infer → compose → finalize |
| `plugin_invoke_start` | `PluginInvokeResult` | infer → finalize |
| `image_import_folder_start` | `FolderImportResult` | decode → write |
| `export_batch_start` | `ExportResult` | compose → encode → write |

## 11.2 Sự kiện task (mirror toàn cục — tùy chọn)

Để một **Task Manager UI** toàn cục theo dõi mọi task mà không giữ Channel, engine mirror sự kiện dưới tên `<domain>:<phase>` (payload đồng nhất kèm `taskId`, `kind`):

| Event | Payload | Khi phát |
|-------|---------|----------|
| `convert:progress` | `TaskProgress` | throttled (§5.3) trong convert |
| `convert:done` | `{ taskId, kind }` | convert xong |
| `convert:failed` | `{ taskId, error: ErrorDto }` | convert lỗi |
| `convert:cancelled` | `{ taskId }` | convert bị hủy |
| `export:progress` / `export:done` / `export:failed` / `export:cancelled` | như trên | export |
| `palette-extract:*`, `auto-slice:*`, `plugin-invoke:*`, `folder-import:*`, `batch-export:*` | như trên | tương ứng |

FE có thể chọn **một** trong hai kênh (Channel cho lời gọi cụ thể, hoặc listen event toàn cục cho dashboard) — không bắt buộc dùng cả hai.

```ts
// ipc/events.ts
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { TaskProgress, ErrorDto, TaskId } from './types';

export type AppEventMap = {
  'convert:progress': TaskProgress;
  'convert:done':      { taskId: TaskId; kind: 'convert' };
  'convert:failed':    { taskId: TaskId; error: ErrorDto };
  'export:progress':   TaskProgress;
  'export:done':       { taskId: TaskId; kind: 'export' };
  // ... các domain khác
  'document:changed':  { revision: number; dirty: boolean };
  'history:changed':   { canUndo: boolean; canRedo: boolean; depth: number };
  'project:autosaved': { path: string; savedAt: string };
  'project:dirty-changed': { dirty: boolean };
  'plugin:registered': { pluginId: string };
};

export function on<K extends keyof AppEventMap>(
  name: K, cb: (payload: AppEventMap[K]) => void,
): Promise<UnlistenFn> {
  return listen<AppEventMap[K]>(name, (e) => cb(e.payload));
}
```

## 11.3 Sự kiện cấp ứng dụng (không thuộc task)

| Event | Payload | Ý nghĩa / khi phát |
|-------|---------|--------------------|
| `document:changed` | `{ revision, dirty }` | Sau mỗi `edit_apply`/`undo`/`redo`/palette-op — báo các cửa sổ khác re-pull snapshot vùng liên quan. |
| `history:changed` | `HistoryState` rút gọn | Undo/redo stack đổi → cập nhật nút. |
| `project:autosaved` | `{ path, savedAt }` | Autosave (v1.0) hoàn tất. |
| `project:dirty-changed` | `{ dirty }` | Trạng thái "chưa lưu" đổi (đổi tiêu đề cửa sổ). |
| `plugin:registered` | `{ pluginId }` | Plugin được nạp runtime. |

INV-EVENT-1: payload event **luôn** camelCase và có `schemaVersion` ngầm định theo `API_VERSION` (không nhúng version vào từng event; version toàn cục qua `system_info`). Đổi payload = bump MINOR (thêm field) hoặc MAJOR (đổi/xóa field).

---

# 12. Invariants & limits của lớp IPC

| ID | Invariant | Enforce ở |
|----|-----------|-----------|
| INV-ARCH-1 (kế thừa) | FE chỉ nhận snapshot chỉ đọc; không sở hữu pixel ghi được | mọi lệnh snapshot |
| INV-NAME-1 | Không đổi tên/kiểu bắt buộc trong cùng MINOR | review hợp đồng |
| INV-ASYNC-1 | `_start` validate đồng bộ, trả `TaskHandle` < 5 ms, chạy trên rayon | command wrapper |
| INV-ASYNC-2 | Progress throttle theo `PROGRESS_MIN_INTERVAL_MS`/Δratio | worker |
| INV-ASYNC-3 | Hủy hợp tác; không commit kết quả một phần | worker |
| INV-ASYNC-4 | Mỗi task đúng 1 sự kiện kết thúc (done⊕failed⊕cancelled) | TaskRegistry |
| INV-IPC-1 | Pixel buffer lớn KHÔNG đi qua JSON/base64; dùng raw bytes/asset (§6) | snapshot/export |
| INV-IPC-2 | Mọi mutation undoable đi qua `edit_apply(CommandRecord)` | edit/palette/tileset |
| INV-IPC-3 | Mọi lỗi (sync throw & task event) mang `ErrorDto` với `code` ổn định | serialize `PfError` |
| INV-EVENT-1 | Payload event camelCase, version theo `API_VERSION` | emit |

Hằng số của lớp IPC (bổ sung `00-foundation` §9):

```rust
pub const PROGRESS_MIN_INTERVAL_MS: u64 = 33;    // ~30 msg/s cho progress
pub const MAX_CONCURRENT_TASKS: usize   = 8;     // trần task nền đồng thời
pub const SNAPSHOT_MAX_BYTES: usize     = (MAX_TOTAL_PIXELS * 4) as usize; // 64 MB
pub const IPC_JSON_SOFT_CAP: usize      = 4 * 1024 * 1024; // payload JSON > 4MB ⇒ chuyển sang bytes/asset
```

Nếu một response JSON dự kiến vượt `IPC_JSON_SOFT_CAP` (vd trả cả list pixel), thiết kế **sai** — phải chuyển sang raw bytes (§6) hoặc phân trang.

---

# 13. Phụ lục: quan hệ với hệ thống plugin

Thỏa `INV-ARCH-3` ("mọi thứ là plugin được") ở tầng IPC:

1. Plugin **không** thêm command mới vào bảng §9 tại compile-time của core; chúng chạy qua **một** cửa `plugin_invoke_start` với `action` + `params` (namespaced JSON). Core không diễn giải `params` — chỉ chuyển cho plugin (`07-plugin-system`).
2. Kết quả plugin quy về `CommandRecord` và đi qua cùng đường `edit_apply` → tự vào Undo history (AI Upscale, AI Cleanup, Terrain Generator... đều undoable mà **không** mở rộng bề mặt IPC).
3. Lỗi plugin dùng `PfError::Plugin(PluginError)` → `ErrorDto{ kind:'plugin' }` (`00-foundation` §8), giữ `code` ổn định (`plugin-failed`, `plugin-not-found`, `plugin-incompatible-api`).
4. ID mà plugin cần cấp phải xin qua engine (`IdAllocator`, `00-foundation` §6) — plugin **không** tự sinh ID, giữ `INV-ID-1`.

**Tương lai (SQLite, `00-foundation` §10)**: khi storage đổi sang SQLite, bề mặt command §9 **không đổi** — chỉ tầng persistence phía sau `project_open`/`project_save` thay. `API_VERSION` chỉ bump khi chữ ký/hành vi quan sát được từ FE thay đổi.
