# PixelForge — 03: Undo/History System (Command Pattern)

> Mã tài liệu: `03-undo-history`
> Trạng thái: Draft 1.0 — đặc tả BỔ SUNG, **owner** của command catalog & undo/redo engine
> Đối tượng đọc: engineer backend (Rust) sở hữu `engine/history`, engineer frontend (Vue/TS) sở hữu `stores` + tool dispatch, tác giả plugin.

Tài liệu này đặc tả **Undo System** theo Command Pattern như README §14 yêu cầu: "Không lưu toàn bộ ảnh sau mỗi thao tác. Chỉ lưu Pixel thay đổi", với **Undo Stack** + **Redo Stack**.

Tài liệu này **kế thừa và không được mâu thuẫn** với `00-foundation`. Mọi kiểu dữ liệu cơ bản (`Rgba8`, `Rect`, `Id<T>`, `PixelBuffer`, `Layer`, `PfError`, `CommandRecord`, `PixelDelta`, `PixelPatch`, các hằng số `HISTORY_*`) lấy nguyên từ đó; ở đây chỉ **hoàn thiện** phần foundation cố ý để mở ("`... mở rộng khi thêm tool; xem 03-undo-history`" — foundation §5.11).

Phụ thuộc trực tiếp vào foundation:

| Phần foundation | Dùng ở đây cho |
|-----------------|----------------|
| §5.11 Command / `PixelDelta` / `PixelPatch` / `History` | §4, §5, §7 — hoàn thiện trait & catalog |
| §4 Serialization (S1..S7) | §5, §11 — encode delta & journal |
| §5.2 `Rgba8`, §5.4 `PixelBuffer`, §5.7 `Rect`/mask | §5 — delta encoding |
| §6 ID strategy | §7, §11 — command trỏ ID; replay giữ `nextId` |
| §8 `PfError` / `ErrorDto` | mọi chữ ký `-> PfResult<T>` |
| §9 Limits (`HISTORY_MAX_STEPS=500`, `HISTORY_MEM_BUDGET=256MB`) | §8 — eviction |

Tham chiếu chéo ngang:

| Doc | Liên quan |
|-----|-----------|
| `01-image-pipeline` | rasterize tool (Bresenham/flood-fill/circle) chạy ở Rust; convert tạo command khởi tạo canvas |
| `02-canvas-renderer` | blit `DirtyRegion` sau undo/redo/stroke; overlay preview khi đang vẽ |
| `04-palette-system` | Replace/Merge/Sort ⇒ command + remap index (INV-PAL-2) |
| `05-tileset-spritesheet` | Tile tools ⇒ `TilesetEdit*` command |
| `07-plugin-system` | plugin edit đi qua cùng `Command` để tự vào history |
| `08-ipc-contract` | chữ ký Tauri command `history_*`, `stroke_*` |

---

# 1. Mục đích & phạm vi

Tài liệu chốt các quyết định sau, ở mức **triển khai được**:

1. **Hợp đồng `Command`** đầy đủ (Rust canonical + TS mirror): `apply`/`undo`/`label`/`merge`/`record` + các method bổ sung (`mem_size`, `dirty_regions`, `coalesce_key`).
2. **Delta encoding**: so sánh sparse-list / RLE / dirty-rect snapshot; chọn **adaptive** theo mật độ thay đổi, kèm công thức quyết định và pseudocode.
3. **Gom nhóm**: một stroke (`pointerdown → pointerup`) = **một** command; transaction cho thao tác phức hợp; coalescing các command liên tiếp cùng loại.
4. **Quản lý bộ nhớ**: ngân sách theo bytes + số bước, eviction FIFO, nén 2 tầng hot/cold.
5. **Redo invalidation** + **command catalog** cho từng tool.
6. **Vị trí state** (Rust canonical, FE chỉ giữ view) + đồng bộ + serialize cho autosave/crash recovery.

Ngoài phạm vi: thuật toán rasterize từng tool (thuộc `01-image-pipeline` / engine tool layer), thuật toán blit dirty region (`02-canvas-renderer`). Ở đây chỉ đặc tả **cách một thao tác trở thành command nghịch đảo được và được lưu trữ**.

---

# 2. Nguyên tắc thiết kế & invariants cục bộ

Hệ quả trực tiếp từ `00-foundation`:

- **INV-ARCH-1** (foundation): pixel buffer canonical sống ở Rust ⇒ **Undo Stack / Redo Stack cũng sống ở Rust**, vì delta chứa pixel `before/after`. FE **không** giữ bản sao ghi được của history ngoài `HistoryView` (metadata read-only). Ngoại lệ duy nhất: pixel của **một stroke đang diễn ra** (preview overlay).
- **INV-ARCH-3** (foundation): mọi tính năng là plugin ⇒ command là **enum đóng có version** (`CommandRecord`); plugin không thêm biến thể core, dùng `CommandRecord::PluginOp` namespaced (§7.4).

Invariants riêng của domain này (đánh số, kiểm chứng được):

| ID | Invariant | Nơi enforce |
|----|-----------|-------------|
| INV-HIST-1 | `apply` rồi `undo` (và ngược lại `undo` rồi `apply`) khôi phục Document **bit-perfect** — round-trip (= foundation INV-CMD-1) | mọi `impl Command`, test property-based |
| INV-HIST-2 | Một stroke = đúng **một** command trên undo stack (không phải mỗi pixel/mỗi pointermove một command) | `StrokeSession::commit` |
| INV-HIST-3 | Push command mới ⇒ **xoá sạch redo stack** (redo invalidation) | `History::push_*` |
| INV-HIST-4 | Undo/redo là hoán vị: `undo` chuyển 1 entry undo→redo, `redo` chuyển 1 entry redo→undo, thứ tự LIFO | `History::undo/redo` |
| INV-HIST-5 | Tổng `mem_size()` của cả hai stack ≤ `HISTORY_MEM_BUDGET`; `undo_stack.len() ≤ HISTORY_MAX_STEPS` | `evict_if_needed` |
| INV-HIST-6 | Command chỉ mang **delta**, không snapshot toàn buffer (README §14). Kích thước command ≤ `f(vùng thay đổi)`, không ≤ `f(kích thước canvas)` | encoder §5 |
| INV-HIST-7 | Command **tự đủ** (self-contained): sau khi capture, `undo`/`apply` không cần đọc state ngoài Document tại thời điểm gọi và không phụ thuộc thứ tự áp dụng ngoài LIFO | thiết kế patch |
| INV-HIST-8 | Command tham chiếu entity bằng `Id<T>` monotonic (foundation §6); ID đã xoá **không** tái sử dụng ⇒ redo cũ không "trúng" entity mới (foundation §6.2) | IdAllocator |
| INV-HIST-9 | Coalesce/merge phải bảo toàn round-trip: command sau merge undo về đúng state **trước command đầu tiên** của chuỗi | `Command::merge` |
| INV-HIST-10 | Autosave-serialized history + replay journal phục hồi đúng state **và** khả năng undo/redo sau restart (best-effort, có fallback an toàn §11.4) | persistence |

---

# 3. Vị trí state & mô hình đồng bộ

## 3.1 Ai giữ cái gì

```
┌─────────────────────────── FRONTEND (Vue + Pinia) ───────────────────────────┐
│  historyStore (read-only mirror):                                             │
│    - view: HistoryView   { entries: HistoryEntryView[], cursor, canUndo/Redo }│
│    - KHÔNG giữ PixelDelta / before-after bytes                                │
│  toolStore: state của stroke ĐANG diễn ra (preview overlay, transient)        │
└──────────────────────────────────────┬────────────────────────────────────────┘
                     invoke() + Channel  │  (Tauri IPC, 08-ipc-contract)
┌──────────────────────────────────────▼────────────────────────────────────────┐
│                              BACKEND (Rust engine/history)                      │
│  Document.history: History  (CANONICAL)                                         │
│    - undo_stack: Vec<Box<dyn Command>>   ← chứa delta thật (pixel before/after) │
│    - redo_stack: Vec<Box<dyn Command>>                                          │
│    - total_bytes, hot window, coalesce state                                    │
│  Document.cels[..].buffer: PixelBuffer   (CANONICAL pixel data)                 │
└─────────────────────────────────────────────────────────────────────────────┘
```

**Rationale**: đặt history ở Rust là hệ quả bắt buộc của INV-ARCH-1. Nếu FE giữ delta, ta vi phạm "FE không giữ bản sao ghi được của pixel data" và phải chuyển hàng MB pixel qua JSON mỗi thao tác. Rust vốn đã có canonical buffer ⇒ nó là nơi rẻ nhất để đọc `before` và ghi `after`.

**FE giữ gì**: một `HistoryView` nhẹ để render menu Edit ▸ Undo/Redo, history panel, và bật/tắt nút. Sau mỗi lệnh mutating, Rust trả `HistoryView` mới (hoặc emit event `history:changed`).

## 3.2 Stroke session — "in-progress draw" ngoại lệ hợp lệ

Vấn đề: vẽ tương tác cần phản hồi tức thì (mỗi `pointermove`), nhưng round-trip từng pixel qua IPC thì trễ, còn để FE rasterize canonical thì vi phạm "mọi xử lý ảnh ở Rust".

Giải pháp: **stroke session** — rasterization vẫn ở Rust; Rust duy trì **scratch buffer** + tập dirty đang tích luỹ, stream về FE các dirty tile qua **Channel** (foundation §8.3) để blit lên overlay preview. Khi `pointerup`, Rust "đông kết" toàn stroke thành **một** command (INV-HIST-2).

```
BeginStroke(tool, layerId, frameId, params)         → tạo StrokeSession, cache before của cell chạm tới (lazy)
PushStrokePoints([grid points])   (throttle ~60Hz)  → rasterize vào working buffer, ghi nhận dirty + before
   ← Channel<DirtyTile{ bounds, bytes }>            → FE blit lên canvas ngay (không qua JSON lớn)
CommitStroke()                                      → build EditPatch (chọn encoding §5) → push 1 command
CancelStroke()  (Esc / mất focus)                   → rollback working buffer về before-cache, không tạo command
```

**Ghi chú về preview độ trễ thấp (tuỳ chọn)**: với tool đơn giản, xác định (Pencil, Line, Rectangle, Circle) FE **được phép** rasterize một preview *throwaway* cục bộ trên overlay để loại bỏ hoàn toàn độ trễ vòng, rồi vẫn `CommitStroke` để Rust tính kết quả canonical. Preview là mất được (không canonical); nếu lệch, kết quả Rust ghi đè khi commit. Bucket/Move/Flip/Rotate **không** preview cục bộ (kết quả phụ thuộc pixel canonical) — dùng đúng vòng session.

## 3.3 Sequence — commit một stroke

```
FE                                             Rust (History)
 │ pointerup                                     │
 │ invoke("stroke_commit") ─────────────────────▶│ patch = session.build_patch()   (§5.2)
 │                                               │ cmd  = box(DrawPixelsCommand|DrawRegionCommand)
 │                                               │ if history.try_coalesce(&cmd): merge into top
 │                                               │ else: undo_stack.push(cmd)
 │                                               │ redo_stack.clear()          ← INV-HIST-3
 │                                               │ evict_if_needed()           ← INV-HIST-5
 │ ◀──────── HistoryView + Vec<DirtyRegion> ─────│ return
 │ historyStore.set(view); renderer.invalidate(dirty)
```

---

# 4. Command contract

## 4.1 Rust trait (hoàn thiện từ foundation §5.11)

Foundation cung cấp *khung* trait; đây là bản đầy đủ mà `engine/history` implement. Các method **thêm mới** được đánh dấu.

```rust
use crate::foundation::{Document, PfResult, Rect, LayerId, FrameId, CommandRecord};

pub trait Command: Send {
    /// Áp dụng thay đổi lên Document (dùng cho execute lần đầu programmatic & cho redo).
    /// Ghi trạng thái `after`. Phải idempotent nếu gọi lại trên cùng state nguồn.
    fn apply(&self, doc: &mut Document) -> PfResult<()>;

    /// Đảo ngược: ghi trạng thái `before`. round-trip bit-perfect (INV-HIST-1).
    fn undo(&self, doc: &mut Document) -> PfResult<()>;

    /// Nhãn hiển thị, ví dụ "Pencil", "Bucket Fill", "Flip Horizontal".
    fn label(&self) -> &'static str;

    /// Gộp command kế tiếp cùng loại vào chính mình (coalescing §6.3).
    /// Trả true nếu đã nuốt `next` (khi đó `next` bị bỏ, KHÔNG push).
    /// Mặc định: không gộp.
    fn merge(&mut self, next: &dyn Command) -> bool { let _ = next; false }

    /// Snapshot serialize-được để persist/autosave (foundation §5.11, §11).
    fn record(&self) -> CommandRecord;

    // ───────── THÊM MỚI trong 03-undo-history ─────────

    /// Chi phí bộ nhớ hiện tại (bytes) để tính ngân sách eviction (INV-HIST-5).
    /// Dùng kích thước ĐANG lưu (nếu payload cold/đã nén thì trả kích thước nén).
    fn mem_size(&self) -> usize;                                            // NEW

    /// Vùng cần re-render sau apply/undo (pixel-grid space, document). Rỗng nếu
    /// chỉ đổi metadata không ảnh hưởng pixel (nhưng vẫn có thể đổi panel khác).
    fn dirty_regions(&self) -> Vec<DirtyRegion> { Vec::new() }              // NEW

    /// Khoá coalesce: hai command chỉ được xét merge khi cùng key & khác None.
    fn coalesce_key(&self) -> CoalesceKey { CoalesceKey::None }             // NEW

    /// Chuyển payload nặng sang dạng nén khi command "nguội" (rời hot window §8.3).
    /// No-op mặc định. Trả về số bytes tiết kiệm được.
    fn compact(&mut self) -> usize { 0 }                                    // NEW

    /// Giải nén payload khi command "nóng" trở lại (sắp undo/redo).
    fn thaw(&mut self) {}                                                   // NEW
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirtyRegion {
    pub layer_id: LayerId,
    pub frame_id: FrameId,
    pub bounds: Rect,      // pixel-grid space (document), giao với canvas trước khi blit
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoalesceKey {
    None,                          // không bao giờ coalesce (mọi pixel edit rời rạc)
    LayerProps(LayerId),           // kéo slider opacity → gộp
    PaletteColor(PaletteEntryId),  // color-picker drag trên 1 entry
    TileTransform(TileId),         // xoay/lật liên tiếp cùng 1 tile
    ViewportPersist,               // (không undoable; xem §7.3)
}
```

**Vì sao `apply(&self)` bất biến (`&self` không `&mut`)**: command tự đủ (INV-HIST-7) — mọi dữ liệu `before/after` đã capture lúc tạo. `apply` chỉ *ghi* vào Document. `&mut self` chỉ cần cho `merge`/`compact`/`thaw`. Điều này cho phép `History` lưu `Box<dyn Command>` và gọi undo/redo mà không cần mượn mutable command.

## 4.2 History runtime (Rust)

```rust
use std::time::Instant;

pub struct History {
    undo_stack: Vec<Box<dyn Command>>,
    redo_stack: Vec<Box<dyn Command>>,
    total_bytes: usize,                 // Σ mem_size của cả hai stack
    // Trạng thái coalesce
    last_key: CoalesceKey,
    last_commit_at: Option<Instant>,    // runtime-only, KHÔNG serialize
}

impl History {
    pub fn new() -> Self {
        Self { undo_stack: Vec::new(), redo_stack: Vec::new(),
               total_bytes: 0, last_key: CoalesceKey::None, last_commit_at: None }
    }

    /// Dùng cho command PROGRAMMATIC (menu: AddLayer, Flip, ReplaceColor...):
    /// apply ngay rồi ghi nhận.
    pub fn execute(&mut self, doc: &mut Document, cmd: Box<dyn Command>) -> PfResult<()> {
        cmd.apply(doc)?;
        self.record_committed(cmd);
        Ok(())
    }

    /// Dùng cho STROKE: pixel đã được áp dụng LIVE trong session, chỉ cần ghi nhận.
    pub fn push_applied(&mut self, cmd: Box<dyn Command>) {
        self.record_committed(cmd);
    }

    fn record_committed(&mut self, cmd: Box<dyn Command>) {
        // 1) Thử coalesce với top của undo stack
        let now = Instant::now();
        let key = cmd.coalesce_key();
        let can_coalesce = key != CoalesceKey::None
            && self.last_key == key
            && self.last_commit_at.map_or(false, |t| now.duration_since(t).as_millis() <= COALESCE_WINDOW_MS as u128);

        if can_coalesce {
            if let Some(top) = self.undo_stack.last_mut() {
                let before = top.mem_size();
                if top.merge(&*cmd) {                       // INV-HIST-9
                    self.total_bytes = self.total_bytes - before + top.mem_size();
                    self.last_commit_at = Some(now);
                    self.redo_stack_clear();                // INV-HIST-3 (an toàn: coalesce cũng là edit mới)
                    return;
                }
            }
        }
        // 2) Không coalesce → push mới
        self.total_bytes += cmd.mem_size();
        self.last_key = key;
        self.last_commit_at = Some(now);
        self.undo_stack.push(cmd);
        self.redo_stack_clear();                            // INV-HIST-3
        self.compact_cold();                                // §8.3
        self.evict_if_needed();                             // §8.2
    }

    fn redo_stack_clear(&mut self) {
        for c in self.redo_stack.drain(..) { self.total_bytes -= c.mem_size(); }
    }

    pub fn undo(&mut self, doc: &mut Document) -> PfResult<Vec<DirtyRegion>> {
        let Some(mut cmd) = self.undo_stack.pop() else { return Ok(vec![]) };
        cmd.thaw();                                         // đảm bảo payload sẵn sàng
        cmd.undo(doc)?;                                     // INV-HIST-1
        let dirty = cmd.dirty_regions();
        self.redo_stack.push(cmd);                          // INV-HIST-4
        self.last_key = CoalesceKey::None;                  // chặn coalesce vắt qua undo
        Ok(dirty)
    }

    pub fn redo(&mut self, doc: &mut Document) -> PfResult<Vec<DirtyRegion>> {
        let Some(mut cmd) = self.redo_stack.pop() else { return Ok(vec![]) };
        cmd.thaw();
        cmd.apply(doc)?;
        let dirty = cmd.dirty_regions();
        self.undo_stack.push(cmd);                          // INV-HIST-4
        self.last_key = CoalesceKey::None;
        Ok(dirty)
    }

    pub fn can_undo(&self) -> bool { !self.undo_stack.is_empty() }
    pub fn can_redo(&self) -> bool { !self.redo_stack.is_empty() }
    pub fn clear(&mut self) { self.undo_stack.clear(); self.redo_stack.clear(); self.total_bytes = 0; }

    pub fn view(&self) -> HistoryView { /* §4.4 */ todo!() }
}
```

> **Lưu ý coalesce + redo**: một coalesce (kéo slider) **vẫn là chỉnh sửa mới** nên `redo_stack_clear()` được gọi (đúng ngữ nghĩa: user vừa thay đổi state so với thời điểm undo). `last_key` bị reset về `None` sau mỗi undo/redo để không coalesce nhầm hai chuỗi cách nhau bởi một lần undo.

## 4.3 TypeScript — contract, intent & view

FE **không** thực thi command canonical; nó (a) mô tả *intent* để gửi sang Rust, (b) render *view*. Interface `Command` bên dưới là **hợp đồng khái niệm** (mirror trait) — hữu ích cho plugin FE làm preview và cho type-safety của dispatcher.

```ts
import type { CommandRecord, DirtyRegion, LayerId, PaletteEntryId, TileId } from '@/foundation';

/** Mirror khái niệm của Rust trait — canonical thực thi ở Rust. */
export interface Command {
  readonly label: string;
  apply(doc: DocumentDraft): void;   // chỉ dùng cho preview cục bộ (throwaway), KHÔNG canonical
  undo(doc: DocumentDraft): void;
  merge?(next: Command): boolean;
  record(): CommandRecord;
  memSize(): number;
  coalesceKey(): CoalesceKey;
}

export type CoalesceKey =
  | { t: 'none' }
  | { t: 'layer-props'; id: LayerId }
  | { t: 'palette-color'; id: PaletteEntryId }
  | { t: 'tile-transform'; id: TileId };

/** View read-only cho Pinia store — thứ FE thực sự giữ. */
export interface HistoryEntryView {
  index: number;        // 0 = cũ nhất
  label: string;        // "Pencil", "Bucket Fill"...
  bytes: number;        // để hiển thị "history size"
  kind: string;         // discriminant của CommandRecord.type (vd 'draw-pixels')
}
export interface HistoryView {
  entries: HistoryEntryView[];  // chỉ undo stack (đã diễn ra), theo thứ tự thời gian
  cursor: number;               // = entries.length; redo nằm "sau" cursor (đếm riêng)
  redoDepth: number;            // số bước redo khả dụng
  canUndo: boolean;
  canRedo: boolean;
  totalBytes: number;
  nextUndoLabel: string | null; // để render "Undo Pencil"
  nextRedoLabel: string | null;
}
```

Dispatcher FE gọi Rust và nhận view mới + dirty regions:

```ts
import { invokeSafe } from '@/ipc';   // foundation §8.2 wrapper

export async function undo(): Promise<void> {
  const { view, dirty } = await invokeSafe<{ view: HistoryView; dirty: DirtyRegion[] }>('history_undo');
  historyStore.set(view);
  renderer.invalidateRegions(dirty);  // 02-canvas-renderer
}
export async function redo(): Promise<void> {
  const { view, dirty } = await invokeSafe<{ view: HistoryView; dirty: DirtyRegion[] }>('history_redo');
  historyStore.set(view);
  renderer.invalidateRegions(dirty);
}
```

## 4.4 `HistoryView` (Rust builder)

```rust
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntryView { pub index: usize, pub label: String, pub bytes: usize, pub kind: &'static str }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryView {
    pub entries: Vec<HistoryEntryView>,
    pub cursor: usize,
    pub redo_depth: usize,
    pub can_undo: bool,
    pub can_redo: bool,
    pub total_bytes: usize,
    pub next_undo_label: Option<String>,
    pub next_redo_label: Option<String>,
}
```

---

# 5. Delta encoding

## 5.1 So sánh ba cách lưu

Ký hiệu: `n` = số pixel thực sự thay đổi; `A` = diện tích bounding-box thay đổi (px); mỗi pixel RGBA8 = 4 byte.

| Cách | Cấu trúc | Bytes ≈ | Mạnh khi | Yếu khi | Undo cost |
|------|----------|---------|----------|---------|-----------|
| **Sparse list** `{x,y,before,after}` | `Vec<PixelDelta>` (foundation §5.11) | `n × 16` (x:4,y:4,before:4,after:4) | thay đổi **thưa, rải rác** (Pencil, Eraser, Line 1px) | dày (fill lớn) → phình theo `n` | scatter `set()` n lần |
| **RLE (run-length)** theo scanline | `Vec<{len, before, after}>` per row | phụ thuộc số "run"; tốt nếu ít biên | fill có **dải đồng màu dài** (Rectangle fill, Bucket vùng phẳng) | ảnh nhiễu/dither → nhiều run ngắn, tệ hơn sparse | duyệt run |
| **Dirty-rect snapshot** (region) | `bounds: Rect` + `before[]` + `after[]` packed | `A × 8` (before+after) | thay đổi **dày** trong 1 chữ nhật (rotate/flip vùng, big fill, effect) | thưa nhưng bbox rộng → lãng phí ô không đổi | `copy_from_slice` theo row (nhanh, cache-friendly) |

## 5.2 Quyết định: **adaptive theo mật độ** (Sparse ↔ Region), RLE thay bằng deflate ở tầng nén

Chọn **hai** biểu diễn chính và tự động chọn theo mật độ; **không** tự hiện thực RLE.

**Mô hình chi phí** (dùng kích thước *persisted*, vì đó là thứ tính vào `HISTORY_MEM_BUDGET` và journal):

```
cost_sparse(n)   = n × SPARSE_DELTA_BYTES          // SPARSE_DELTA_BYTES = 16
cost_region(A)   = A × REGION_BYTES_PER_PX         // REGION_BYTES_PER_PX = 8  (before+after)

Chọn Sparse  ⇔  cost_sparse(n) <  cost_region(A)
             ⇔  16·n < 8·A
             ⇔  n < A/2
             ⇔  density = n/A < 0.5
Chọn Region  ⇔  ngược lại
```

Ngưỡng **density = 0.5** rơi ra tự nhiên từ tỉ lệ byte, không phải hằng số ad-hoc. Trực giác: nếu quá nửa số ô trong bbox đổi thì lưu cả khối rẻ hơn lưu toạ độ từng ô.

**Vì sao bỏ RLE tự viết**: RLE chỉ thắng ở dải đồng màu dài, nhưng **deflate** (đã có sẵn qua crate `png`/`flate2`) làm tốt hơn cho *mọi* mẫu (LZ77 + Huffman gộp cả entropy coding). Ta áp deflate ở **tầng nén cold** (§5.4) cho region patch ⇒ vừa đơn giản (một cơ chế nén duy nhất), vừa mạnh hơn RLE thủ công. RLE giữ vai trò khái niệm để giải thích, không đi vào code.

**Trường hợp đặc biệt tool-specific thắng cả hai** (xem §5.3): Replace Color chỉ cần **mask 1 bit/px + 2 màu** (`A/8 + 8` byte) — rẻ hơn cả sparse lẫn region ở mật độ cao. Flip/Rotate toàn cel chỉ cần **op** (≈16 byte, không lưu pixel). Đây là lý do trait để mở nhiều biến thể `CommandRecord` thay vì ép mọi thứ về `DrawPixels`.

Pseudocode encoder (chạy trong `StrokeSession::build_patch` và trong command programmatic):

```rust
/// Kết quả build từ tập ô đã đổi trong 1 cel.
pub enum EditPatch {
    Sparse(PixelPatch),   // foundation type (x,y,before,after)
    Region(RegionPatch),  // §5.3
}

/// changes: iterator (x,y,before,after) đã lọc before != after.
/// bbox: bounding box khít của các change (đã tính khi tích luỹ).
pub fn build_patch(layer_id: LayerId, frame_id: FrameId,
                   changes: &[PixelDelta], bbox: Rect) -> EditPatch {
    let n = changes.len();
    let area = (bbox.w as usize) * (bbox.h as usize);
    let sparse_cost = n * SPARSE_DELTA_BYTES;
    let region_cost = area * REGION_BYTES_PER_PX;

    if n == 0 { /* stroke rỗng → caller huỷ, không tạo command */ }

    if sparse_cost < region_cost {
        EditPatch::Sparse(PixelPatch { layer_id, frame_id, deltas: changes.to_vec() })
    } else {
        // Materialize before/after theo bbox từ scratch + before-cache.
        let before = pack_region(&before_cache, bbox);   // A*4 bytes
        let after  = pack_region(&working_buffer, bbox);  // A*4 bytes
        EditPatch::Region(RegionPatch { layer_id, frame_id, bounds: bbox,
                                        before: Payload::hot(before), after: Payload::hot(after) })
    }
}
```

## 5.3 Kiểu delta

Sparse tái dùng nguyên `PixelDelta` / `PixelPatch` của foundation §5.11 (không định nghĩa lại). Ba kiểu **mới** của doc này:

```rust
use crate::foundation::{LayerId, FrameId, Rect, Rgba8, TileTransform, Rotation};

/// Dirty-rect snapshot: before/after của toàn bbox, RGBA8 packed row-major.
/// Bất biến: before.len() == after.len() == bounds.w*bounds.h*4.
#[derive(Debug, Clone, PartialEq)]
pub struct RegionPatch {
    pub layer_id: LayerId,
    pub frame_id: FrameId,
    pub bounds: Rect,
    pub before: Payload,   // §5.4 (hot=raw / cold=deflate)
    pub after:  Payload,
}

/// Replace Color: cực gọn — chỉ mask các pixel TỪNG bằng `from` + hai màu.
/// undo: masked → from; redo: masked → to. (04-palette-system dùng.)
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceColorPatch {
    pub layer_id: LayerId,
    pub frame_id: FrameId,
    pub bounds: Rect,
    pub mask_base64: String,   // 1 bit/px trong bounds (foundation S5)
    pub from: Rgba8,
    pub to:   Rgba8,
}

/// Biến đổi hình học nghịch đảo được, KHÔNG lưu pixel (self-inverse hoặc inverse xác định).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GeomOp { FlipH, FlipV, Rotate90, Rotate180, Rotate270 }

impl GeomOp {
    /// Inverse dùng cho undo. FlipH/FlipV/Rotate180 tự nghịch đảo.
    pub fn inverse(self) -> GeomOp {
        match self {
            GeomOp::FlipH => GeomOp::FlipH,
            GeomOp::FlipV => GeomOp::FlipV,
            GeomOp::Rotate90 => GeomOp::Rotate270,
            GeomOp::Rotate180 => GeomOp::Rotate180,
            GeomOp::Rotate270 => GeomOp::Rotate90,
        }
    }
}
```

**Quan trọng — điều kiện dùng `GeomOp` không-lưu-pixel**: chỉ áp dụng khi biến đổi **lossless và đảo được theo hình dạng**:
- Flip toàn cel: luôn OK.
- Rotate90/270 **đổi kích thước** buffer (w↔h). OK khi biến đổi **toàn cel** (buffer đổi dims theo, cel.offset điều chỉnh xác định). Undo = apply inverse.
- Rotate/Flip **trong một selection chữ nhật không vuông** với rotate 90/270 (dims đổi nhưng phải nhét lại vào vùng) → **không** đảo được thuần bằng op ⇒ **fallback `RegionPatch`** trên union bbox.

Bảng ánh xạ `Payload` cho ReplaceColor: mask 16 MPix = 2 MB (so với region 128 MB) ⇒ luôn dùng ReplaceColorPatch cho Replace Color bất kể mật độ.

## 5.4 `Payload` — nén 2 tầng cho region

```rust
/// Bọc bytes nặng của patch, cho phép nén khi command "nguội".
#[derive(Debug, Clone, PartialEq)]
pub enum Payload {
    Hot(Vec<u8>),                        // raw, sẵn sàng blit/undo
    Cold { deflated: Vec<u8>, raw_len: usize },   // đã deflate; giải nén khi cần
}

impl Payload {
    pub fn hot(bytes: Vec<u8>) -> Self { Payload::Hot(bytes) }

    pub fn mem_size(&self) -> usize {
        match self { Payload::Hot(v) => v.len(), Payload::Cold { deflated, .. } => deflated.len() }
    }
    /// Nén (gọi khi rời hot window). Trả bytes tiết kiệm.
    pub fn compact(&mut self) -> usize {
        if let Payload::Hot(raw) = self {
            let raw_len = raw.len();
            let deflated = deflate(raw);                 // crate flate2, level nhanh
            if deflated.len() < raw_len {
                let saved = raw_len - deflated.len();
                *self = Payload::Cold { deflated, raw_len };
                return saved;
            }
        }
        0
    }
    /// Giải nén tại chỗ (gọi trước undo/redo).
    pub fn thaw(&mut self) {
        if let Payload::Cold { deflated, raw_len } = self {
            let raw = inflate(deflated, *raw_len);
            *self = Payload::Hot(raw);
        }
    }
    pub fn as_slice(&self) -> std::borrow::Cow<'_, [u8]> {
        match self {
            Payload::Hot(v) => std::borrow::Cow::Borrowed(v),
            Payload::Cold { deflated, raw_len } => std::borrow::Cow::Owned(inflate(deflated, *raw_len)),
        }
    }
}
```

**Trade-off nén**: pixel art nén cực tốt (ít màu, vùng phẳng) ⇒ deflate region patch thường giảm 5–20×. Chi phí CPU chỉ trả **một lần** khi command rời hot window (§8.3), và giải nén một lần khi undo tới nó. `HISTORY_HOT_STEPS` command trên đỉnh giữ Hot để undo liên tiếp không phải giải nén lặp.

---

# 6. Gom nhóm (grouping)

## 6.1 Một stroke = một command (INV-HIST-2)

`StrokeSession` tích luỹ mọi ô chạm bởi mọi `pointermove` từ `pointerdown` tới `pointerup` vào **một** `EditPatch`. Không có chuyện mỗi pixel hay mỗi điểm là một command.

```rust
pub struct StrokeSession {
    layer_id: LayerId,
    frame_id: FrameId,
    kind: StrokeKind,               // Pencil | Eraser | Line | Rect | Circle
    /// before của MỖI ô lần ĐẦU chạm tới (lazy, không ghi đè lần chạm sau).
    before_cache: HashMap<(i32,i32), Rgba8>,
    dirty_bbox: Option<Rect>,       // hợp nhất mọi ô đã chạm
    // working_buffer là chính cel buffer canonical được ghi LIVE.
}

impl StrokeSession {
    pub fn touch(&mut self, doc: &Document, x: i32, y: i32, new_color: Rgba8) {
        // Ghi before lần đầu (để undo về đúng trạng thái TRƯỚC stroke).
        self.before_cache.entry((x,y))
            .or_insert_with(|| doc.get_pixel(self.layer_id, self.frame_id, x, y));
        self.dirty_bbox = Some(union(self.dirty_bbox, Rect::at(x,y,1,1)));
        // (rasterization thực ghi new_color vào buffer canonical đã xảy ra ở tool layer)
    }

    /// Tại pointerup: dựng danh sách change (before != after) và build patch.
    pub fn build_patch(&self, doc: &Document) -> Option<EditPatch> {
        let bbox = self.dirty_bbox?;
        let mut changes = Vec::new();
        for (&(x,y), &before) in &self.before_cache {
            let after = doc.get_pixel(self.layer_id, self.frame_id, x, y);
            if after != before { changes.push(PixelDelta { x: x as u32, y: y as u32, before, after }); }
        }
        if changes.is_empty() { return None; }             // stroke vô hiệu (vd vẽ lại đúng màu cũ)
        Some(build_patch(self.layer_id, self.frame_id, &changes, tight_bbox(&changes)))
    }
}
```

**Vì sao lưu `before` lần đầu chạm**: một stroke có thể đi qua cùng một ô nhiều lần (nét cong tự cắt). `before` phải là màu **trước cả stroke**, `after` là màu **cuối stroke** ⇒ undo bỏ đúng một nét (INV-HIST-9 áp dụng cho chính stroke).

## 6.2 Transaction — `CompositeCommand` (macro command)

Cho thao tác phức hợp phải nguyên tử về mặt undo (một Ctrl+Z hoàn tác cả cụm): Paste, Sort Palette ở chế độ Indexed (reorder + remap), Merge Similar (đổi palette + remap pixel), Crop (resize canvas + cắt mọi cel).

```rust
pub struct CompositeCommand {
    label: &'static str,
    children: Vec<Box<dyn Command>>,   // thứ tự apply
}

impl Command for CompositeCommand {
    fn apply(&self, doc: &mut Document) -> PfResult<()> {
        for c in &self.children { c.apply(doc)?; }         // theo thứ tự
        Ok(())
    }
    fn undo(&self, doc: &mut Document) -> PfResult<()> {
        for c in self.children.iter().rev() { c.undo(doc)?; }  // NGƯỢC thứ tự (INV-HIST-1)
        Ok(())
    }
    fn label(&self) -> &'static str { self.label }
    fn mem_size(&self) -> usize { self.children.iter().map(|c| c.mem_size()).sum::<usize>() + 32 }
    fn dirty_regions(&self) -> Vec<DirtyRegion> {
        self.children.iter().flat_map(|c| c.dirty_regions()).collect()
    }
    fn record(&self) -> CommandRecord {
        CommandRecord::Composite { label: self.label.to_string(),
                                   children: self.children.iter().map(|c| c.record()).collect() }
    }
    fn compact(&mut self) -> usize { self.children.iter_mut().map(|c| c.compact()).sum() }
    fn thaw(&mut self) { for c in &mut self.children { c.thaw(); } }
}
```

**Nguyên tử hoá thất bại giữa chừng**: nếu child thứ `k` fail trong `apply`, `execute` phải rollback child `0..k` (gọi `undo` ngược) trước khi trả lỗi ⇒ Document không kẹt ở state nửa vời. Wrapper:

```rust
pub fn execute_composite(hist: &mut History, doc: &mut Document, cmd: CompositeCommand) -> PfResult<()> {
    // Áp từng child, nhớ số đã áp để rollback nếu lỗi.
    let mut applied = 0usize;
    let boxed = Box::new(cmd);
    let res: PfResult<()> = (|| {
        for c in &boxed.children { c.apply(doc)?; applied += 1; }
        Ok(())
    })();
    match res {
        Ok(()) => { hist.push_applied(boxed); Ok(()) }
        Err(e) => { for c in boxed.children[..applied].iter().rev() { let _ = c.undo(doc); } Err(e) }
    }
}
```

## 6.3 Coalescing các command liên tiếp cùng loại

Khác với transaction (do lập trình viên gom **có chủ đích**), coalescing gom **tự động** các command **rời rạc** phát sinh dồn dập từ cùng nguồn — điển hình là kéo slider/spinner sinh hàng chục `SetLayerProps` mỗi giây. Không coalesce thì undo stack ngập và mỗi Ctrl+Z chỉ lùi 1 nấc opacity.

Quy tắc (đã hiện thực ở `History::record_committed` §4.2):

| Điều kiện | Giá trị |
|-----------|---------|
| Cùng `coalesce_key()` (khác `None`) | bắt buộc |
| `now - last_commit_at ≤ COALESCE_WINDOW_MS` | `COALESCE_WINDOW_MS = 400` |
| Chưa có undo/redo xen giữa (đã reset `last_key`) | bắt buộc |
| `top.merge(&next)` trả `true` | bắt buộc |

`merge` giữ **before của command ĐẦU**, thay **after bằng của command mới nhất** (INV-HIST-9). Ví dụ `SetLayerPropsCommand::merge` (§7.2). Pixel edit (Pencil/Bucket…) có `coalesce_key = None` ⇒ **không** coalesce chéo (một nét đã là một command; hai nét là hai lần undo, đúng kỳ vọng người vẽ).

---

# 7. Command catalog theo tool

## 7.1 Bảng tổng hợp

| Tool / thao tác | Command | Encoding | Nghịch đảo | `coalesce_key` | Ghi chú |
|-----------------|---------|----------|-----------|----------------|---------|
| Pencil | `DrawPixelsCommand` | Sparse (thường) | swap before/after | None | 1 nét = 1 cmd |
| Eraser | `DrawPixelsCommand` | Sparse | swap | None | `after` = `TRANSPARENT` |
| Line | `DrawPixelsCommand` | Sparse | swap | None | Bresenham (Rust) |
| Rectangle (outline) | `DrawPixelsCommand` | Sparse | swap | None | |
| Rectangle (fill) | `DrawRegionCommand` | **Region** (dày) | copy back | None | adaptive tự chọn |
| Circle / Ellipse | `DrawPixelsCommand` | Sparse | swap | None | midpoint circle |
| Bucket (flood fill) | `DrawRegionCommand` | Region (thường) | copy back | None | fill vùng phẳng → dày |
| Picker | — | — | — | — | **không** vào history (chỉ đọc màu) |
| Selection (tạo/chỉnh) | `SetSelectionCommand` | mask (§5, `SelectionRecord`) | swap selection | None | undoable |
| Move (nội dung selection) | `MovePixelsCommand` | Region (union src∪dst) | copy back | None | vùng nguồn về transparent |
| Move (cả layer/cel) | `MoveCelOffsetCommand` | **O(1)**: before/after offset | swap offset | None | rẻ nhất |
| Flip H/V (cel) | `GeomCommand` | **GeomOp** (không pixel) | self-inverse | None | |
| Flip H/V (selection) | `DrawRegionCommand` | Region | copy back | None | dims không đổi |
| Rotate 90/180/270 (cel) | `GeomCommand` | GeomOp | inverse op | None | 90↔270 |
| Rotate (selection, non-square) | `DrawRegionCommand` | Region | copy back | None | fallback |
| Replace Color | `ReplaceColorCommand` | **ReplaceColorPatch** (mask+2 màu) | swap from/to | None | rẻ nhất cho op này |
| Palette: set màu 1 entry | `SetPaletteColorCommand` | before/after `Rgba8` (+remap nếu indexed) | swap | `PaletteColor(id)` | coalesce khi kéo color wheel |
| Palette: add/remove entry | `AddPaletteEntryCommand` / `RemovePaletteEntryCommand` | entry record | inverse add/remove | None | |
| Palette: Sort (RGBA mode) | `ReorderPaletteEntriesCommand` | permutation | inverse perm | None | pixel không đổi |
| Palette: Sort (Indexed) | `CompositeCommand{ Reorder + RemapIndices }` | perm + region remap | composite | None | INV-PAL-2 |
| Palette: Merge Similar | `CompositeCommand{ SetPalette + RemapPixels }` | palette diff + region | composite | None | |
| Layer: add | `AddLayerCommand` (foundation `AddLayer`) | Layer + at | remove | None | |
| Layer: remove | `RemoveLayerCommand` | Layer + at + cels đính kèm | re-insert | None | phải lưu cả cel bị xoá |
| Layer: reorder | `ReorderLayerCommand` | id + from/to | swap | None | |
| Layer: props (opacity/blend/visible/lock) | `SetLayerPropsCommand` | `LayerProps` before/after | swap | `LayerProps(id)` | coalesce slider |
| Tileset: add/remove/duplicate tile | `TilesetEdit*` | Tile record | inverse | None | metadata, rẻ |
| Tileset: move tile (col,row) | `MoveTileCommand` | before/after col,row | swap | None | |
| Tileset: set transform | `SetTileTransformCommand` | before/after `TileTransform` | swap | `TileTransform(id)` | coalesce xoay liên tiếp |
| Tileset: rename | `RenameTileCommand` | before/after name | swap | None | |
| Tileset: resize grid | `CompositeCommand{ SetGrid + RebuildTiles }` | before/after tiles vec | composite | None | |
| Convert (Pixel Converter) | `ReplaceDocumentCommand` | Region toàn canvas (before/after) | copy back | None | thao tác nặng, thường ở đầu history |
| Crop | `CompositeCommand{ ResizeCanvas + per-cel Region }` | region | composite | None | |
| Plugin op | `PluginOpCommand` | plugin-defined patch | plugin cung cấp inverse | None | §7.4, INV-ARCH-3 |

## 7.2 `CommandRecord` — mở rộng enum (được foundation cho phép)

Foundation §5.11 khai báo `CommandRecord` với chú thích "mở rộng khi thêm tool; xem 03-undo-history". Bản đầy đủ (giữ nguyên các biến thể foundation, **thêm** phần dưới `// ── 03 ──`), vẫn theo quy ước **adjacently tagged** S3 (`tag="type", content="data", kebab-case`):

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum CommandRecord {
    // ── foundation §5.11 (giữ nguyên) ──
    DrawPixels(PixelPatch),
    AddLayer { layer: Layer, at: usize },
    RemoveLayer { id: LayerId },
    ReorderLayer { id: LayerId, to: usize },
    SetLayerProps { id: LayerId, before: LayerProps, after: LayerProps },
    ReplaceColor { patch: PixelPatch },   // giữ để tương thích; runtime ưu tiên biến thể dưới

    // ── 03-undo-history bổ sung ──
    DrawRegion(RegionPatchRecord),                         // §5.3, before/after base64
    ReplaceColorMask(ReplaceColorPatch),                   // §5.3 (mask-based, ưu tiên)
    MoveCelOffset { layer_id: LayerId, frame_id: FrameId, before: [i32;2], after: [i32;2] },
    Geom { layer_id: LayerId, frame_id: FrameId, scope: GeomScope, op: GeomOp },
    SetSelection { before: Option<SelectionRecord>, after: Option<SelectionRecord> },
    RemoveLayerFull { at: usize, layer: Layer, cels: Vec<CelRecord> }, // remove giữ được cel để undo
    SetPaletteColor { entry_id: PaletteEntryId, before: Rgba8, after: Rgba8 },
    AddPaletteEntry { palette_id: PaletteId, at: usize, entry: PaletteEntry },
    RemovePaletteEntry { palette_id: PaletteId, at: usize, entry: PaletteEntry },
    ReorderPaletteEntries { palette_id: PaletteId, perm: Vec<u32> }, // perm[newIndex] = oldIndex
    AddTile { tileset_id: TilesetId, tile: Tile },
    RemoveTile { tileset_id: TilesetId, tile: Tile },
    MoveTile { tileset_id: TilesetId, tile_id: TileId, before: [u32;2], after: [u32;2] },
    SetTileTransform { tileset_id: TilesetId, tile_id: TileId, before: TileTransform, after: TileTransform },
    RenameTile { tileset_id: TilesetId, tile_id: TileId, before: Option<String>, after: Option<String> },
    Composite { label: String, children: Vec<CommandRecord> },
    PluginOp { plugin: String, op: String, patch: RegionPatchRecord }, // §7.4
}

/// Bản persist của RegionPatch: before/after là base64 (foundation S5).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionPatchRecord {
    pub layer_id: LayerId, pub frame_id: FrameId, pub bounds: Rect,
    pub before_base64: String, pub after_base64: String,   // deflate rồi base64 (§11.2)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GeomScope { Cel, Selection }
```

## 7.3 Thao tác **không** vào history

- **Picker**: chỉ đọc màu.
- **Zoom / Pan / Grid toggle / Pixel Preview**: đổi `Viewport` (foundation §5.8). Đây là *view state*, không phải *document state* ⇒ **không** undoable. (Persist khi save phiên, nhưng Ctrl+Z không lùi zoom — chuẩn hoá theo Aseprite/Photoshop.) Nếu người dùng đòi undo pan, đó là mục UX riêng, không thuộc engine này.
- **Selection thuần "để nhìn"**: chính sách mặc định coi tạo/đổi selection **là** undoable (`SetSelectionCommand`) để hành vi nhất quán; có thể tắt bằng config nếu gây khó chịu.

## 7.4 Plugin (INV-ARCH-3)

Plugin **không** thêm biến thể vào `CommandRecord` core tại compile-time. Mọi thao tác pixel của plugin (AI Upscale, AI Cleanup, Terrain Generator, Auto Animation) đi qua cùng cơ chế:

1. Plugin ghi kết quả vào `PixelBuffer` canonical (qua API engine cấp), engine capture `before/after` region **thay** plugin.
2. Đóng gói thành `CommandRecord::PluginOp { plugin, op, patch }` ⇒ tự động vào undo stack, tự nghịch đảo được (region copy-back) mà không cần plugin viết logic undo riêng.
3. ID mọi entity plugin tạo phải xin từ `IdAllocator` (foundation §6.3 INV-ID-1). Chi tiết: `07-plugin-system`.

---

# 8. Quản lý bộ nhớ & eviction

## 8.1 Ngân sách (từ foundation §9)

```rust
// Tái dùng hằng số canonical của foundation §9:
//   HISTORY_MAX_STEPS  = 500
//   HISTORY_MEM_BUDGET = 256 * 1024 * 1024   (256 MB)

// Hằng số riêng 03-undo-history:
pub const HISTORY_HOT_STEPS: usize   = 32;   // số command trên đỉnh giữ Payload Hot (không nén)
pub const COALESCE_WINDOW_MS: u64    = 400;  // cửa sổ coalesce
pub const SPARSE_DELTA_BYTES: usize  = 16;   // {x,y,before,after}
pub const REGION_BYTES_PER_PX: usize = 8;    // before(4)+after(4)
```

## 8.2 Eviction — FIFO ở đáy undo stack

Kích hoạt sau mỗi push. Vượt **hoặc** số bước **hoặc** ngân sách bytes ⇒ bỏ entry **cũ nhất** (đáy undo). Entry bị bỏ vượt "undo horizon" — vĩnh viễn không lùi tới được (chấp nhận được: giới hạn số bước là chuẩn ngành).

```rust
impl History {
    fn evict_if_needed(&mut self) {
        while self.undo_stack.len() > HISTORY_MAX_STEPS
              || (self.total_bytes > HISTORY_MEM_BUDGET && !self.undo_stack.is_empty())
        {
            // Không evict redo (redo = tương lai của state đã thấy). Redo bị xoá bởi
            // push mới rồi (INV-HIST-3), nên khi tới đây redo thường rỗng.
            if self.undo_stack.is_empty() { break; }
            let victim = self.undo_stack.remove(0);      // O(n) hiếm khi chạy; hoặc dùng VecDeque
            self.total_bytes -= victim.mem_size();
            // victim drop → giải phóng cả Payload cold.
        }
    }
}
```

> Triển khai: dùng `VecDeque<Box<dyn Command>>` cho undo stack để `pop_front` là O(1) (khai báo trên dùng `Vec` cho gọn ví dụ; production dùng `VecDeque`).

**Bảng `mem_size` theo loại** (để reasoning ngân sách):

| Command | `mem_size()` ≈ |
|---------|----------------|
| `DrawPixelsCommand` | `deltas.len() * 16 + 24` |
| `DrawRegionCommand` | `before.mem_size() + after.mem_size() + 40` (cold thì là kích thước nén) |
| `ReplaceColorCommand` | `mask.len() + 24` (= `A/8 + 24`) |
| `GeomCommand` / `MoveCelOffsetCommand` | hằng số ~24 |
| `SetLayerPropsCommand` | hằng số ~40 |
| `CompositeCommand` | `Σ children + 32` |
| `TilesetEdit*` | kích thước 1–2 record (~64–256) |

## 8.3 Nén 2 tầng (hot/cold)

Sau khi push, các command tụt khỏi **HISTORY_HOT_STEPS** command trên cùng được `compact()` (deflate `Payload` nặng) một lần; `thaw()` khi undo kéo chúng về gần đỉnh.

```rust
impl History {
    fn compact_cold(&mut self) {
        let len = self.undo_stack.len();
        if len <= HISTORY_HOT_STEPS { return; }
        // Command vừa rơi khỏi hot window là phần tử tại index (len - HISTORY_HOT_STEPS - 1)
        let idx = len - HISTORY_HOT_STEPS - 1;
        let before = self.undo_stack[idx].mem_size();
        let _saved = self.undo_stack[idx].compact();
        self.total_bytes = self.total_bytes - before + self.undo_stack[idx].mem_size();
    }
}
```

**Trade-off**: hot window đủ lớn để undo nhanh liên tiếp (32 bước không giải nén), đủ nhỏ để phần lớn history ở dạng nén ⇒ chứa được lịch sử dài trong 256 MB. Chi phí CPU nén trả một lần khi command nguội (không phải mỗi thao tác).

---

# 9. Redo invalidation

**Chính sách: undo stack tuyến tính (linear), redo bị xoá khi có chỉnh sửa mới** (INV-HIST-3, hiện thực tại `record_committed` → `redo_stack_clear`).

```
State: [A][B][C]              undo_stack=[A,B,C]  redo_stack=[]
undo, undo  →                 undo_stack=[A]      redo_stack=[C,B]
edit D      →  push D, CLEAR   undo_stack=[A,D]    redo_stack=[]    ← C,B mất
```

**Rationale & trade-off**:

| Phương án | Ưu | Nhược | Kết luận |
|-----------|-----|-------|----------|
| **Linear stack + clear redo** (chọn) | Đơn giản, khớp trực giác mọi editor phổ thông, bounded bộ nhớ | Mất nhánh chỉnh sửa cũ sau khi rẽ nhánh | Phù hợp: pixel art single-user, kỳ vọng như Aseprite/PS |
| Redo **tree** (undo history branching) | Không mất nhánh nào | Phức tạp UI (chọn nhánh), bộ nhớ khó bound, ít user cần | Hoãn; có thể là plugin "History Graph" sau này |

Vì INV-HIST-8 (ID không tái sử dụng), ngay cả khi redo bị xoá, không có nguy cơ một redo "mồ côi" trỏ nhầm entity mới — mọi entity mới nhận ID mới.

---

# 10. Vòng đời command

```
                         ┌───────────────────────── EDIT (interactive stroke) ─────────────────────────┐
 pointerdown ─▶ stroke_begin ─▶ [StrokeSession created] ─▶ pointermove* ─▶ stroke_push
                                          │ rasterize (Rust) → cel buffer (LIVE) + before_cache + dirty  │
                                          │ Channel<DirtyTile> ─▶ FE blit preview overlay                │
 pointerup ─▶ stroke_commit ─▶ session.build_patch()
                                          │ empty? ─yes─▶ discard (no command)                            │
                                          │ no ─▶ EditPatch (adaptive: Sparse|Region §5.2)               │
                                          ▼
                              ┌─────────── History.push_applied(cmd) ───────────┐
                              │ coalesce? (key≠None ∧ <window ∧ top.merge) ─yes─▶ merge into top          │
                              │                                            └no──▶ undo_stack.push(cmd)    │
                              │ redo_stack.clear()             ◀── REDO INVALIDATION (INV-HIST-3)         │
                              │ compact_cold()  (nén command rời hot window §8.3)                         │
                              │ evict_if_needed() (bytes/steps §8.2)                                      │
                              └──────────────────────────────────────────────────────────────────────────┘
                                          ▼
                              return HistoryView + Vec<DirtyRegion> ─▶ FE: historyStore.set / re-blit

                         ┌───────────────────────── PROGRAMMATIC (menu action) ─────────────────────────┐
 click "Flip H" ─▶ history_command("geom", {op:"flip-h"}) ─▶ History.execute(doc, GeomCommand)
                                          │ cmd.apply(doc)   (ghi after)                                  │
                                          └▶ record_committed (như trên: coalesce/push/clear/evict)       │

                         ┌───────────────────────────────── UNDO ──────────────────────────────────────┐
 Ctrl+Z ─▶ history_undo ─▶ cmd = undo_stack.pop() ─▶ cmd.thaw() ─▶ cmd.undo(doc) (ghi before)
                                          └▶ redo_stack.push(cmd); last_key=None; return dirty            │

                         ┌───────────────────────────────── REDO ──────────────────────────────────────┐
 Ctrl+Y ─▶ history_redo ─▶ cmd = redo_stack.pop() ─▶ cmd.thaw() ─▶ cmd.apply(doc) (ghi after)
                                          └▶ undo_stack.push(cmd); last_key=None; return dirty            │
```

---

# 11. Serialize / Autosave / Crash Recovery

## 11.1 Nguyên tắc

Document canonical (state hiện tại) được persist qua `project.json` + PNG working (foundation §7). **History** là dữ liệu *thêm* để có thể undo/redo **sau khi khởi động lại** — không bắt buộc cho tính đúng đắn của document, nên cơ chế phải **best-effort + fallback an toàn** (INV-HIST-10): nếu history hỏng/không khớp, ta **bỏ history** chứ không bao giờ làm hỏng document.

Ghi history vào một thư mục con của bundle (mở rộng foundation §7.2):

```
project.pixelforge/
├── project.json                 # state canonical (foundation §7)
├── working/ ...                 # pixel canonical
└── history/                     # 03-undo-history (best-effort, có thể xoá an toàn)
    ├── session.json             # snapshot undo+redo tại lần autosave gần nhất
    └── journal.jsonl            # append-only các command committed SAU session gần nhất
```

## 11.2 `HistorySnapshot` (session.json)

Serialize toàn bộ hai stack thành `CommandRecord` (foundation S3/S5): sparse là JSON gọn; region `before/after` **deflate rồi base64** (không nhúng mảng số thô — S5). Kèm mốc để đối chiếu với `project.json`.

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySnapshot {
    pub schema_version: u32,          // = SCHEMA_VERSION (foundation §7.4), migrate cùng cơ chế
    /// Khớp với project.json để phát hiện lệch (fallback nếu khác).
    pub base_modified_at: String,     // = metadata.modifiedAt lúc snapshot
    pub id_alloc_next: u32,           // = idAllocator.nextId lúc snapshot (INV-ID-2)
    pub undo: Vec<CommandRecord>,     // theo thứ tự thời gian (đáy → đỉnh)
    pub redo: Vec<CommandRecord>,     // đỉnh redo ở cuối
}
```

`journal.jsonl` — mỗi dòng một entry, ghi **ngay khi commit** (giữa hai lần autosave) để crash không mất chuỗi thao tác cuối:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalEntry {
    pub seq: u64,                     // tăng đơn điệu trong phiên
    pub base_modified_at: String,     // mốc document mà entry này áp lên (để reconcile)
    pub record: CommandRecord,
}
```

## 11.3 Giao thức ghi (tôn trọng foundation INV-FS-1/2)

Autosave (định kỳ / lúc idle):
1. Ghi assets working PNG trước (INV-FS-2), ghi `project.json` atomic temp+rename (INV-FS-1). Cập nhật `metadata.modifiedAt = T`.
2. Ghi `history/session.json` atomic với `base_modified_at = T`, `id_alloc_next = nextId`.
3. **Truncate** `journal.jsonl` (mọi entry trong journal đã nằm trong document/session).

Runtime giữa hai lần autosave: mỗi `push_applied/execute` thành công **append** một `JournalEntry` (flush ngay) — chi phí nhỏ vì record thường gọn; region record dùng deflate+base64.

**Giới hạn**: nếu tổng bytes journal + session vượt trần (đề xuất `HISTORY_PERSIST_CAP = HISTORY_MEM_BUDGET`), cắt bớt undo cũ khỏi bản persist (không ảnh hưởng history in-memory ngoài phần đã evict). Region record quá lớn có thể lưu như PNG phụ trong `history/blobs/` thay base64 (tương tự cel), nhưng mặc định base64 đủ vì đã deflate.

## 11.4 Khôi phục (recovery) — cây quyết định

```
Mở project.pixelforge:
  doc = load_project_json(...)           # foundation §7.4; đây LUÔN là state đúng
  ├─ history/ không tồn tại  ──────────▶ history = empty (không undo được quá khứ). XONG.
  └─ history/ tồn tại:
        snap = read(session.json)?  (nếu parse lỗi → history=empty, log, XONG)
        ├─ snap.baseModifiedAt == doc.metadata.modifiedAt:
        │     restore undo/redo từ snap (rebuild Box<dyn Command> từ CommandRecord)
        │     # rồi REPLAY journal (crash giữa 2 autosave):
        │     for entry in journal where entry.seq > (đã gồm trong snap):
        │         cmd = rebuild(entry.record); cmd.apply(&mut doc)?;   # tiến doc tới state MỚI NHẤT
        │         history.push_applied(cmd)                            # và undo được chúng
        │     đồng bộ idAllocator.nextId = max(doc.nextId, snap.idAllocNext, journal max)
        │     XONG (undo/redo hoạt động qua restart — INV-HIST-10).
        └─ lệch (snap.baseModifiedAt != doc.modifiedAt):
              # session cũ hơn/khác document → không an toàn để ghép.
              FALLBACK: history = empty; giữ document nguyên vẹn. Log cảnh báo. XONG.
```

**Rebuild `Box<dyn Command>` từ `CommandRecord`**: một hàm thuần `fn rebuild(rec: &CommandRecord) -> Box<dyn Command>` map từng biến thể về command runtime tương ứng; region `before/after` base64 → `Payload::Cold` (thaw khi cần). Đây là nghịch của `Command::record()`.

**Vì sao replay journal an toàn**: mỗi `CommandRecord` tự đủ (INV-HIST-7) — chứa cả `before` lẫn `after` (hoặc op đảo được). Áp `apply` tuần tự theo `seq` tái tạo đúng đỉnh history, và vì có `before`, chúng vẫn `undo` được sau restart. `base_modified_at` trên journal chống ghép nhầm journal vào document sai.

## 11.5 Versioning

`HistorySnapshot.schema_version` dùng **chung cơ chế migration** của foundation §7.4 (bảng migration theo bước trên `serde_json::Value`). Vì history là best-effort, quy tắc nới hơn document: nếu `schema_version` không migrate được → **bỏ history**, không reject mở project. Document vẫn mở bình thường.

---

# 12. Bề mặt IPC (tóm tắt; chi tiết ở `08-ipc-contract`)

Mọi command trả `Result<T, PfError>` (foundation §8). Pixel lớn (DirtyTile khi stroke) đi qua **Channel** (foundation §8.3), không qua JSON.

| Tauri command | Args | Trả về | Ghi chú |
|---------------|------|--------|---------|
| `stroke_begin` | `{ tool, layerId, frameId, params }` | `{ sessionId }` | tạo `StrokeSession` |
| `stroke_push` | `{ sessionId, points: [[i32,i32]] }` | `()` (dirty qua Channel) | throttle FE ~60Hz |
| `stroke_commit` | `{ sessionId }` | `{ view: HistoryView, dirty: DirtyRegion[] }` | build+push 1 command |
| `stroke_cancel` | `{ sessionId }` | `{ dirty: DirtyRegion[] }` | rollback, không command |
| `history_command` | `{ kind, args }` | `{ view, dirty }` | command programmatic (Flip, ReplaceColor, layer/tileset/palette ops) |
| `history_undo` | `{}` | `{ view, dirty }` | |
| `history_redo` | `{}` | `{ view, dirty }` | |
| `history_view` | `{}` | `HistoryView` | đồng bộ lại view (vd sau khi mount) |
| `history_clear` | `{}` | `HistoryView` | vd sau Convert/khởi tạo doc mới |

FE cache `HistoryView` trong `historyStore`; không bao giờ tự suy diễn can-undo/redo — luôn theo giá trị Rust trả.

---

# 13. Ví dụ code — vài command tiêu biểu

## 13.1 `DrawPixelsCommand` (Pencil/Eraser/Line — sparse)

```rust
pub struct DrawPixelsCommand { patch: PixelPatch }   // foundation PixelPatch

impl Command for DrawPixelsCommand {
    fn apply(&self, doc: &mut Document) -> PfResult<()> {   // redo: ghi `after`
        let buf = doc.cel_buffer_mut(self.patch.layer_id, self.patch.frame_id)?;
        for d in &self.patch.deltas { buf.set(d.x, d.y, d.after); }
        Ok(())
    }
    fn undo(&self, doc: &mut Document) -> PfResult<()> {     // ghi `before`
        let buf = doc.cel_buffer_mut(self.patch.layer_id, self.patch.frame_id)?;
        for d in &self.patch.deltas { buf.set(d.x, d.y, d.before); }
        Ok(())
    }
    fn label(&self) -> &'static str { "Draw" }
    fn mem_size(&self) -> usize { self.patch.deltas.len() * SPARSE_DELTA_BYTES + 24 }
    fn dirty_regions(&self) -> Vec<DirtyRegion> {
        vec![DirtyRegion { layer_id: self.patch.layer_id, frame_id: self.patch.frame_id,
                           bounds: tight_bbox(&self.patch.deltas) }]
    }
    fn record(&self) -> CommandRecord { CommandRecord::DrawPixels(self.patch.clone()) }
    fn coalesce_key(&self) -> CoalesceKey { CoalesceKey::None }  // mỗi nét là 1 cmd
}
```

## 13.2 `DrawRegionCommand` (Bucket / Rectangle fill — dirty-rect)

```rust
pub struct DrawRegionCommand { patch: RegionPatch }

impl Command for DrawRegionCommand {
    fn apply(&self, doc: &mut Document) -> PfResult<()> {        // blit `after`
        blit_region(doc, self.patch.layer_id, self.patch.frame_id,
                    self.patch.bounds, &self.patch.after.as_slice())
    }
    fn undo(&self, doc: &mut Document) -> PfResult<()> {         // blit `before`
        blit_region(doc, self.patch.layer_id, self.patch.frame_id,
                    self.patch.bounds, &self.patch.before.as_slice())
    }
    fn label(&self) -> &'static str { "Fill" }
    fn mem_size(&self) -> usize { self.patch.before.mem_size() + self.patch.after.mem_size() + 40 }
    fn dirty_regions(&self) -> Vec<DirtyRegion> {
        vec![DirtyRegion { layer_id: self.patch.layer_id, frame_id: self.patch.frame_id, bounds: self.patch.bounds }]
    }
    fn record(&self) -> CommandRecord {
        CommandRecord::DrawRegion(RegionPatchRecord {
            layer_id: self.patch.layer_id, frame_id: self.patch.frame_id, bounds: self.patch.bounds,
            before_base64: b64(deflate(&self.patch.before.as_slice())),
            after_base64:  b64(deflate(&self.patch.after.as_slice())),
        })
    }
    fn compact(&mut self) -> usize { self.patch.before.compact() + self.patch.after.compact() }
    fn thaw(&mut self) { self.patch.before.thaw(); self.patch.after.thaw(); }
}
```

## 13.3 `GeomCommand` (Flip/Rotate cel — không lưu pixel)

```rust
pub struct GeomCommand { layer_id: LayerId, frame_id: FrameId, scope: GeomScope, op: GeomOp }

impl Command for GeomCommand {
    fn apply(&self, doc: &mut Document) -> PfResult<()> {
        apply_geom(doc, self.layer_id, self.frame_id, self.scope, self.op)      // xoay/lật thật
    }
    fn undo(&self, doc: &mut Document) -> PfResult<()> {
        apply_geom(doc, self.layer_id, self.frame_id, self.scope, self.op.inverse())
    }
    fn label(&self) -> &'static str {
        match self.op {
            GeomOp::FlipH => "Flip Horizontal", GeomOp::FlipV => "Flip Vertical",
            GeomOp::Rotate90 => "Rotate 90°", GeomOp::Rotate180 => "Rotate 180°", GeomOp::Rotate270 => "Rotate 270°",
        }
    }
    fn mem_size(&self) -> usize { 24 }   // chỉ enum + 2 id — KHÔNG lưu pixel (INV-HIST-6)
    fn dirty_regions(&self) -> Vec<DirtyRegion> {
        vec![DirtyRegion { layer_id: self.layer_id, frame_id: self.frame_id, bounds: cel_bounds(self.layer_id, self.frame_id) }]
    }
    fn record(&self) -> CommandRecord {
        CommandRecord::Geom { layer_id: self.layer_id, frame_id: self.frame_id, scope: self.scope, op: self.op }
    }
}
```

> Điều kiện dùng (§5.3): chỉ khi `scope == Cel`, hoặc `scope == Selection` với op không đổi kích thước (FlipH/FlipV/Rotate180). Rotate90/270 trên selection non-square ⇒ tool layer phát ra `DrawRegionCommand` thay vì `GeomCommand`.

## 13.4 `ReplaceColorCommand` (mask + 2 màu — rẻ nhất cho Replace Color)

```rust
pub struct ReplaceColorCommand { patch: ReplaceColorPatch }

impl Command for ReplaceColorCommand {
    fn apply(&self, doc: &mut Document) -> PfResult<()> { self.write(doc, self.patch.to) }   // redo
    fn undo(&self, doc: &mut Document)  -> PfResult<()> { self.write(doc, self.patch.from) } // undo
    fn label(&self) -> &'static str { "Replace Color" }
    fn mem_size(&self) -> usize { self.patch.mask_base64.len() + 24 }
    fn dirty_regions(&self) -> Vec<DirtyRegion> {
        vec![DirtyRegion { layer_id: self.patch.layer_id, frame_id: self.patch.frame_id, bounds: self.patch.bounds }]
    }
    fn record(&self) -> CommandRecord { CommandRecord::ReplaceColorMask(self.patch.clone()) }
}
impl ReplaceColorCommand {
    fn write(&self, doc: &mut Document, color: Rgba8) -> PfResult<()> {
        let mask = base64_decode(&self.patch.mask_base64);
        let buf = doc.cel_buffer_mut(self.patch.layer_id, self.patch.frame_id)?;
        let Rect { x, y, w, h } = self.patch.bounds;
        for ly in 0..h { for lx in 0..w {
            let bit = (ly * w + lx) as usize;
            if (mask[bit >> 3] >> (bit & 7)) & 1 == 1 {
                buf.set((x as u32) + lx, (y as u32) + ly, color);   // chỉ pixel TỪNG bằng `from`
            }
        }}
        Ok(())
    }
}
```

## 13.5 `SetLayerPropsCommand` (coalescing slider)

```rust
pub struct SetLayerPropsCommand { id: LayerId, before: LayerProps, after: LayerProps }

impl Command for SetLayerPropsCommand {
    fn apply(&self, doc: &mut Document) -> PfResult<()> { doc.set_layer_props(self.id, self.after) }
    fn undo(&self, doc: &mut Document)  -> PfResult<()> { doc.set_layer_props(self.id, self.before) }
    fn label(&self) -> &'static str { "Layer Properties" }
    fn mem_size(&self) -> usize { 40 }
    fn coalesce_key(&self) -> CoalesceKey { CoalesceKey::LayerProps(self.id) }
    fn record(&self) -> CommandRecord {
        CommandRecord::SetLayerProps { id: self.id, before: self.before, after: self.after }
    }
    /// Gộp: giữ `before` cũ, lấy `after` mới (INV-HIST-9). Chỉ gộp cùng layer.
    fn merge(&mut self, next: &dyn Command) -> bool {
        if let CommandRecord::SetLayerProps { id, after, .. } = next.record() {
            if id == self.id { self.after = after; return true; }
        }
        false
    }
}
```

---

# 14. Tổng hợp Invariants, Limits & Constants

## 14.1 Constants (canonical cho domain này)

| Hằng | Giá trị | Nguồn |
|------|---------|-------|
| `HISTORY_MAX_STEPS` | 500 | foundation §9 |
| `HISTORY_MEM_BUDGET` | 256 MB | foundation §9 |
| `HISTORY_HOT_STEPS` | 32 | doc này |
| `COALESCE_WINDOW_MS` | 400 | doc này |
| `SPARSE_DELTA_BYTES` | 16 | doc này (khớp `PixelDelta`) |
| `REGION_BYTES_PER_PX` | 8 | doc này (before+after) |
| Ngưỡng density Sparse↔Region | 0.5 | dẫn xuất từ 16 vs 8 |

## 14.2 Invariants

| ID | Tóm tắt | §/enforce |
|----|---------|-----------|
| INV-HIST-1 | `apply∘undo` round-trip bit-perfect (= INV-CMD-1) | mọi `impl Command` |
| INV-HIST-2 | 1 stroke = 1 command | `StrokeSession::commit` |
| INV-HIST-3 | Push mới ⇒ clear redo | `History::record_committed` |
| INV-HIST-4 | undo/redo là hoán vị LIFO giữa 2 stack | `History::undo/redo` |
| INV-HIST-5 | Σ`mem_size` ≤ budget; `undo_stack.len` ≤ steps | `evict_if_needed` |
| INV-HIST-6 | Command chỉ mang delta, không snapshot toàn buffer | encoder §5 |
| INV-HIST-7 | Command self-contained (before+after/op đảo) | thiết kế patch |
| INV-HIST-8 | Tham chiếu bằng ID monotonic, không tái dùng | foundation §6 |
| INV-HIST-9 | Coalesce giữ `before` đầu, `after` cuối | `Command::merge` |
| INV-HIST-10 | Persist+replay phục hồi state & undo/redo, có fallback | §11.4 |

---

# 15. Phụ lục — checklist cho tác giả command mới

Khi thêm một tool/plugin phát sinh chỉnh sửa, tuân thủ:

1. Chọn encoding theo mật độ (§5.2) — hoặc encoding tool-specific rẻ hơn (mask, op) nếu có.
2. `impl Command`: bảo đảm `undo(apply(x)) == x` (viết property test — INV-HIST-1).
3. `mem_size()` phản ánh đúng bytes đang giữ (kể cả khi `Payload` cold).
4. `dirty_regions()` bao đúng vùng đổi để renderer blit tối thiểu (`02-canvas-renderer`).
5. Thêm biến thể vào `CommandRecord` + `rebuild()` (nghịch của `record()`) cho persist.
6. `coalesce_key()` chỉ khác `None` khi thao tác thực sự dồn dập từ một nguồn (slider); pixel edit luôn `None`.
7. Nếu thao tác phức hợp: bọc `CompositeCommand`, dùng `execute_composite` để nguyên tử hoá rollback (§6.2).
8. Không tự sinh ID — xin từ `IdAllocator` (INV-ID-1 / INV-HIST-8).
9. Plugin: đi qua `CommandRecord::PluginOp`, không sửa enum core (INV-ARCH-3, §7.4).
