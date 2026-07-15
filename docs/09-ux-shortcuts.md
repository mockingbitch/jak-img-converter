# PixelForge — Đặc tả UX: Tools, Keyboard Shortcuts, Interaction Model & Symmetry

> Mã tài liệu: `09-ux-interaction`
> Trạng thái: Draft 1.0 — đặc tả bổ sung (supplementary spec)
> Đối tượng đọc: frontend engineer (Vue 3 + TS), backend engineer (Rust), tác giả plugin (tool plugin).
> Nguồn chân lý về kiểu dữ liệu: `00-foundation` — tài liệu này **không** định nghĩa lại core types, chỉ tham chiếu và mở rộng ở tầng interaction.

Tài liệu đặc tả **hành vi tương tác** (interaction model) của Pixel Editor: tool state machine, keyboard shortcuts, modifier semantics, snapping, brush, và toán học Mirror/Symmetry. Trọng tâm là **lớp frontend "Interaction"** (theo README §17: `Frontend = UI + State + Interaction`, `Rust = image processing`), cùng hợp đồng để mọi mutation cuối cùng đi qua Rust dưới dạng `Command`.

## Tham chiếu chéo

| Doc | Nội dung liên quan | Điểm phụ thuộc |
|-----|--------------------|----------------|
| `00-foundation` | Core types, coordinate spaces, Command, Selection, limits | §3 Coordinate, §5.7 Selection, §5.8 Viewport, §5.11 Command, §9 Limits |
| `01-image-pipeline` | Flood fill, resize, quantize (chạy ở Rust) | Bucket fill, convert |
| `02-canvas-renderer` | Canvas là renderer duy nhất, zoom/pan/grid, overlay layer | Preview overlay, symmetry guide, cursor |
| `03-undo-history` | Command Pattern, `merge()`, Undo/Redo stack | Commit stroke → 1 Command |
| `05-tileset-spritesheet` | Grid 16/32/64, Move/Flip/Rotate tile | Snap-to-tile-grid |
| `06-export` | Xuất PNG/Godot/Unity | Shortcut Export |
| `08-ipc-contract` | Danh mục Tauri command | `draw_*`, `flood_fill`, `pick_color`, `commit_command` |

---

# 1. Mục đích & phạm vi

## 1.1 Mục tiêu

1. Định nghĩa **interaction pipeline** từ raw pointer/keyboard event đến `CommandRecord` (§5.11 foundation).
2. Chốt **bảng phím tắt đầy đủ**, remappable, khác biệt macOS/Linux (`Cmd` vs `Ctrl`).
3. Đặc tả **state machine** deterministic cho từng tool (pointerdown / move / up + modifier change).
4. Đặc tả **modifier semantics** (Shift/Alt/Space/Ctrl) và **precedence** khi xung đột.
5. Định nghĩa **thuật toán rasterization dùng chung** (line, ellipse, rect, flood-fill, brush stamp, pixel-perfect) để preview (FE) và commit (Rust) **trùng khít pixel**.
6. Đặc tả **toán học Mirror/Symmetry** (trục dọc/ngang, N-fold radial, dihedral) + live mirror.
7. UX flows chính, panel layout gợi ý, accessibility & remap.

## 1.2 Ngoài phạm vi

- Thuật toán resize/quantize/dither (xem `01-image-pipeline`).
- Chi tiết vẽ Canvas, DPR, grid rendering (xem `02-canvas-renderer`).
- Cấu trúc Undo stack, chính sách cắt bộ nhớ (xem `03-undo-history`).

## 1.3 Ràng buộc kiến trúc kế thừa

- **INV-ARCH-1 (foundation)**: pixel buffer canonical sống ở Rust. Frontend chỉ giữ bản ghi được **trong phạm vi một thao tác vẽ đang diễn ra** (in-progress stroke). Tài liệu này gọi vùng đó là **preview overlay** — bị vứt bỏ ngay khi commit.
- **INV-ARCH-2**: Canvas là renderer duy nhất; cursor, symmetry guide, marching-ants, shape preview đều vẽ trên **overlay canvas** (không DOM).
- **INV-ARCH-3**: tool phải mô hình hoá được như plugin → interface tool là **đóng, có version, không rò rỉ chi tiết render** (xem §13).

**INV-UX-1 (bổ sung)**: mọi mutation pixel canonical chỉ xảy ra qua `Command` gửi tới Rust (§5.11). Preview overlay **không bao giờ** là source of truth.

**INV-RASTER-1 (bổ sung)**: thuật toán rasterization trong tài liệu này là **hợp đồng dùng chung**. FE preview và Rust commit PHẢI cho ra **cùng tập cell**. Ràng buộc này được bảo vệ bằng property test: `raster_ts(params) == raster_rust(params)` với input ngẫu nhiên.

---

# 2. Mô hình tương tác tổng quan

## 2.1 Pipeline

```
 raw DOM event (pointer/keyboard/wheel)
        │  normalize (dpr, buttons, modifiers)
        ▼
 InputSample { screen, buttons, modifiers, timeStamp }
        │  screen → grid  (Viewport, §3.2 foundation)
        ▼
 ToolPointer { screen: Vec2, grid: Cell, modifiers, buttons }
        │  ToolController.dispatch()
        ▼
 Tool state machine  ──emit──▶  PreviewDraft (overlay, non-canonical)
        │  onPointerUp / commit
        ▼
 ToolIntent (shape/params)  ──IPC (08)──▶  Rust rasterize → PixelPatch
        │
        ▼
 CommandRecord (§5.11)  ──▶  History (03)  ──▶  canonical PixelBuffer (Rust)
        │  event: bufferChanged(header)
        ▼
 Canvas renderer blit (02)
```

Ghi chú thiết kế: FE tính preview để phản hồi tức thời (≤ 1 frame); Rust re-rasterize để có kết quả canonical + undo-able. Vì cả hai chạy **cùng thuật toán** (§6), commit không gây "pop".

## 2.2 Core interaction types (TypeScript)

Các type này **không persist** (session/UI state), sống trong Pinia store `useEditorStore`. Chúng tham chiếu core types từ `00-foundation` (`LayerId`, `FrameId`, `Rgba8`, `Rect`, `CommandRecord`, `Viewport`).

```ts
export interface Vec2 { x: number; y: number }          // screen space (device px), f
export interface Cell { px: number; py: number }        // pixel-grid space, i32 (INV-COORD)

/** Trạng thái modifier tại một thời điểm. `mod` = Cmd(macOS)/Ctrl(Linux). */
export interface Modifiers {
  shift: boolean;
  alt: boolean;     // Option trên macOS
  mod: boolean;     // Cmd (macOS) | Ctrl (Linux) — primary modifier
  space: boolean;   // giữ Space (pan tạm thời)
}

export type PointerButton = 'primary' | 'secondary' | 'middle';

export interface InputSample {
  screen: Vec2;
  buttons: ReadonlySet<PointerButton>;
  modifiers: Modifiers;
  timeStamp: number;     // ms, cho double-click / merge window
  pointerId: number;
}

/** Input đã map sang pixel-grid, cấp cho tool. */
export interface ToolPointer {
  screen: Vec2;
  grid: Cell;            // floor(pan + screen/zoom), §3.2 foundation
  gridF: Vec2;           // grid liên tục (chưa floor) — cần cho snap/subpixel guide
  modifiers: Modifiers;
  buttons: ReadonlySet<PointerButton>;
  timeStamp: number;
}

export type ToolId =
  | 'move' | 'pencil' | 'eraser' | 'bucket' | 'picker'
  | 'line' | 'rectangle' | 'ellipse'
  | 'marquee' | 'lasso' | 'wand'
  | 'zoom' | 'hand';

/** Vẽ preview trên overlay (02-canvas-renderer). Không canonical. */
export interface PreviewDraft {
  cells?: Cell[];                 // cell sẽ đổi (đã gồm brush + symmetry)
  color?: Rgba8;
  outline?: { rect?: Rect; path?: Cell[] };  // marching-ants / shape frame
  cursorHint?: Cell;
}

/** Ý định commit — gửi qua IPC cho Rust rasterize (08-ipc-contract). */
export type ToolIntent =
  | { kind: 'draw-freehand'; layerId: LayerId; frameId: FrameId; color: Rgba8; points: Cell[]; brush: BrushSettings; symmetry: SymmetrySettings; pixelPerfect: boolean }
  | { kind: 'draw-line'; layerId: LayerId; frameId: FrameId; color: Rgba8; a: Cell; b: Cell; brush: BrushSettings; symmetry: SymmetrySettings }
  | { kind: 'draw-rect'; layerId: LayerId; frameId: FrameId; color: Rgba8; rect: Rect; fill: boolean; brush: BrushSettings; symmetry: SymmetrySettings }
  | { kind: 'draw-ellipse'; layerId: LayerId; frameId: FrameId; color: Rgba8; rect: Rect; fill: boolean; brush: BrushSettings; symmetry: SymmetrySettings }
  | { kind: 'flood-fill'; layerId: LayerId; frameId: FrameId; color: Rgba8; seed: Cell; tolerance: number; contiguous: boolean; symmetry: SymmetrySettings }
  | { kind: 'erase-freehand'; layerId: LayerId; frameId: FrameId; points: Cell[]; brush: BrushSettings; symmetry: SymmetrySettings; pixelPerfect: boolean };

export interface ToolContext {
  activeLayerId: LayerId;
  activeFrameId: FrameId;
  fgColor: Rgba8;                 // primary color
  bgColor: Rgba8;                 // secondary color
  viewport: Viewport;             // §5.8 foundation (zoom = zoomCss)
  canvas: { width: number; height: number };
  selection: Rect | null;         // bbox của Selection hiện hành (mask ở Rust)
  brush: BrushSettings;
  symmetry: SymmetrySettings;
  snap: SnapSettings;
  pixelPerfect: boolean;
}

/** Contract mọi tool implement (đóng, có version — xem §13). */
export interface Tool {
  readonly id: ToolId;
  readonly apiVersion: 1;
  cursor(ctx: ToolContext, p: ToolPointer | null): CursorSpec;
  onPointerDown(ctx: ToolContext, p: ToolPointer): void;
  onPointerMove(ctx: ToolContext, p: ToolPointer): void;
  onPointerUp(ctx: ToolContext, p: ToolPointer): void;
  /** Modifier thay đổi giữa lúc kéo (vd nhấn Shift khi đang drag). */
  onModifiers(ctx: ToolContext, m: Modifiers, p: ToolPointer | null): void;
  onCancel(): void;               // ESC / mất focus
  /** Preview hiện tại (renderer đọc mỗi frame). */
  preview(): PreviewDraft | null;
  /** Có intent để commit không? (null nếu no-op). */
  takeCommit(): ToolIntent | null;
}
```

## 2.3 ToolController — FSM tổng quát

Mọi tool dùng chung 4 trạng thái tổng, tool tự quản sub-state.

```
        pointerDown (over canvas)
  ┌──────────────────────────────────┐
  │                                   ▼
[Idle] ─ hover ─▶ [Idle]        [Pending] ── move Δ<threshold ──▶ [Pending]
  ▲                                   │  move Δ≥DRAG_THRESHOLD_PX
  │                                   ▼
  │                               [Active] ── move/modifier ──▶ [Active]
  │  pointerUp / ESC / commit         │  pointerUp
  └───────────────────────────────────┘  ─▶ takeCommit() ─▶ [Idle]
```

| State | Ý nghĩa | Ra khỏi state khi |
|-------|---------|-------------------|
| `Idle` | Không thao tác; chỉ hover (cập nhật cursor + hint). | `pointerDown` → `Pending` |
| `Pending` | Đã nhấn nhưng chưa vượt ngưỡng kéo. Dùng để phân biệt **click** vs **drag**. | move ≥ `DRAG_THRESHOLD_PX` → `Active`; `pointerUp` → xử lý như **click** rồi `Idle` |
| `Active` | Đang vẽ/kéo. | `pointerUp` → commit → `Idle`; `ESC` → `onCancel` → `Idle` |

Hằng số:

```ts
export const DRAG_THRESHOLD_PX = 3;    // screen px
export const DOUBLE_CLICK_MS   = 300;
export const STROKE_MERGE_MS   = 400;  // window gộp Command (03-undo-history)
```

**INV-TOOL-1**: một chu kỳ `pointerDown … pointerUp` tạo **tối đa một** `CommandRecord`. Freehand stroke (Pencil/Eraser) dùng `Command::merge()` (§5.11) để gộp toàn bộ nét kéo thành 1 undo step.

**INV-TOOL-2**: mọi tool phải xử lý `onCancel` (ESC / blur / mất pointer capture) mà **không** để lại mutation canonical (preview bị hủy sạch).

---

# 3. Keyboard shortcuts (đầy đủ)

## 3.1 Quy ước ký hiệu

| Ký hiệu | macOS | Linux |
|---------|-------|-------|
| **Mod** (primary) | `⌘ Cmd` | `Ctrl` |
| **Alt** | `⌥ Option` | `Alt` |
| **Shift** | `⇧ Shift` | `Shift` |
| **Meta phụ** | `Ctrl` (ít dùng cho app command) | `Super` |

**INV-KEY-1**: "Mod" là biến ảo, resolver map sang `Cmd` (macOS) / `Ctrl` (Linux) khi khớp phím (§3.7). Đặc tả và keymap chỉ ghi `mod`, không hardcode `cmd`/`ctrl`.

Ba loại phím: **single-key** (chọn tool, không cần Mod — theo chuẩn Aseprite), **Mod-combo** (file/edit), **hold** (Space/Alt tạm thời).

## 3.2 Tool selection (single key, không Mod)

| Tool | macOS | Linux | Aseprite/PS analog | Ghi chú |
|------|-------|-------|--------------------|---------|
| Move | `V` | `V` | PS `V` | Kéo layer/selection |
| Pencil | `B` | `B` | Aseprite `B` | LMB=FG, RMB=BG |
| Eraser | `E` | `E` | `E` | Xóa về transparent |
| Bucket (Fill) | `G` | `G` | PS `G` | Flood fill (Rust) |
| Picker (Eyedropper) | `I` | `I` | Aseprite `I` | Alt = tạm thời |
| Line | `L` | `L` | Aseprite `L` | Shift = 0/45/90° |
| Rectangle | `U` | `U` | PS shape `U` | Shift=vuông |
| Ellipse (Circle) | `Shift+U` | `Shift+U` | cycle nhóm shape | Shift(khi drag)=tròn |
| Marquee (Selection) | `M` | `M` | PS `M` | Chọn chữ nhật |
| Lasso | `Q` | `Q` | — | Chọn tự do |
| Magic Wand | `W` | `W` | PS `W` | Chọn theo màu |
| Zoom tool | `Z` | `Z` | `Z` | Click=in, Alt=out |
| Hand (Pan) | `H` | `H` | `H` | Hoặc giữ Space |

Nhóm shape (`U`) và nhóm selection cùng slot có thể **cycle**: nhấn lại phím nhóm để đổi tool trong nhóm (INV-KEY-2). Nhóm: `{rectangle, ellipse}` qua `U`/`Shift+U`; `{marquee, lasso, wand}` qua `M` cycle.

## 3.3 Colors & brush

| Action | macOS | Linux | Ghi chú |
|--------|-------|-------|---------|
| Swap FG ↔ BG | `X` | `X` | |
| Reset FG/BG (đen/trắng) | `D` | `D` | |
| Brush size + | `]` | `]` | key-repeat |
| Brush size − | `[` | `[` | min = 1 |
| Brush shape (round/square) | `Shift+]` | `Shift+]` | toggle |
| Pixel-perfect toggle | `Shift+P` | `Shift+P` | §8.3 |
| Toggle symmetry (last mode) | `\` | `\` | §9 |
| Set FG = màu palette k | `1`…`9` | `1`…`9` | index vào active palette (`04`) |

## 3.4 View / Zoom / Pan

| Action | macOS | Linux | Ghi chú |
|--------|-------|-------|---------|
| Zoom in | `Mod+=` / `+` | `Ctrl+=` / `+` | quanh con trỏ; step §7.2 |
| Zoom out | `Mod+-` / `-` | `Ctrl+-` / `-` | |
| Zoom 100% (1:1 css) | `Mod+1` | `Ctrl+1` | |
| Fit in window | `Mod+0` | `Ctrl+0` | |
| Zoom to selection | `Mod+Shift+0` | `Ctrl+Shift+0` | |
| Pan (tạm thời) | giữ `Space` + drag | giữ `Space` + drag | hoặc kéo chuột giữa |
| Toggle grid | `Mod+'` | `Ctrl+'` | `Viewport.gridVisible` |
| Toggle pixel grid | `Mod+Shift+'` | `Ctrl+Shift+'` | lưới 1px khi zoom cao |
| Toggle pixel preview | `Mod+Shift+P` | `Ctrl+Shift+P` | `Viewport.pixelPreview` |
| Toggle snap | `Mod+Shift+;` | `Ctrl+Shift+;` | `SnapSettings.enabled` |

## 3.5 Edit / Selection / Transform

| Action | macOS | Linux | Ghi chú |
|--------|-------|-------|---------|
| Undo | `Mod+Z` | `Ctrl+Z` | `03-undo-history` |
| Redo | `Mod+Shift+Z` | `Ctrl+Shift+Z` / `Ctrl+Y` | Linux thêm `Ctrl+Y` |
| Cut / Copy / Paste | `Mod+X/C/V` | `Ctrl+X/C/V` | vùng selection |
| Select All | `Mod+A` | `Ctrl+A` | |
| Deselect | `Mod+D` | `Ctrl+D` | (khác `D` reset màu) |
| Reselect | `Mod+Shift+D` | `Ctrl+Shift+D` | |
| Invert selection | `Mod+Shift+I` | `Ctrl+Shift+I` | |
| Crop to selection | `Mod+Shift+X` | `Ctrl+Shift+X` | |
| Flip Horizontal | `Shift+H` | `Shift+H` | selection→layer |
| Flip Vertical | `Shift+V` | `Shift+V` | |
| Rotate 90° CW | `Shift+R` | `Shift+R` | y-down ⇒ clockwise |
| Rotate 90° CCW | `Shift+Alt+R` | `Shift+Alt+R` | |
| Nudge selection/move 1px | `↑↓←→` | `↑↓←→` | keyboard-only Move |
| Nudge 8px (grid/step) | `Shift+↑↓←→` | `Shift+↑↓←→` | bước = `SnapSettings.gridSize` |
| Delete vùng chọn | `Delete` / `Backspace` | `Delete` / `Backspace` | về transparent |

## 3.6 File / Convert / Export

| Action | macOS | Linux | Ghi chú |
|--------|-------|-------|---------|
| New project | `Mod+N` | `Ctrl+N` | |
| Open project | `Mod+O` | `Ctrl+O` | `.pixelforge`/`.pxf` |
| Import image | `Mod+I` | `Ctrl+I` | PNG/JPG (README §6.1) |
| Save | `Mod+S` | `Ctrl+S` | atomic (INV-FS-1) |
| Save As | `Mod+Shift+S` | `Ctrl+Shift+S` | |
| Convert dialog | `Mod+K` | `Ctrl+K` | Pixel Converter (`01`) |
| Re-run convert | `Mod+Shift+K` | `Ctrl+Shift+K` | dùng preset gần nhất |
| Export PNG (quick) | `Mod+E` | `Ctrl+E` | Single PNG (`06`) |
| Export As… (dialog) | `Mod+Shift+E` | `Ctrl+Shift+E` | Tileset/Godot/Unity |
| Close document | `Mod+W` | `Ctrl+W` | (khác `W` wand) |
| Quit | `Mod+Q` | `Ctrl+Q` | |

## 3.7 Xung đột & platform mapping

Xung đột đã tránh có chủ đích:

| Cặp | Phân biệt bởi |
|-----|---------------|
| `D` (reset màu) vs `Mod+D` (deselect) | modifier `Mod` |
| `W` (wand) vs `Mod+W` (close) | modifier |
| `I` (picker) vs `Mod+I` (import) | modifier |
| `V` (move) vs `Shift+V` (flip V) vs `Mod+V` (paste) | modifier khác nhau |
| `E` (eraser) vs `Mod+E` (export) | modifier |

**INV-KEY-3 (không va chạm)**: keymap resolver phải phát hiện hai binding có cùng `(keys, context)` đã normalize → báo lỗi lúc load (§11.3).

Bảng normalize phím vật lý:

| Sự kiện | macOS đọc | Linux đọc | Chuẩn hoá thành |
|---------|-----------|-----------|-----------------|
| `event.metaKey` | Cmd | (Super) | `mod` (macOS) |
| `event.ctrlKey` | Ctrl (phụ) | Ctrl | `mod` (Linux) |
| `event.altKey` | Option | Alt | `alt` |
| `event.shiftKey` | Shift | Shift | `shift` |

---

# 4. Modifiers & precedence

## 4.1 Ý nghĩa theo nhóm tool

| Modifier | Paint tools (Pencil/Eraser/Bucket) | Shape tools (Line/Rect/Ellipse) | Selection tools (Marquee/Lasso/Wand) | Toàn cục |
|----------|------------------------------------|----------------------------------|--------------------------------------|----------|
| **Shift** | Pencil: nối đường thẳng từ điểm cuối | Constrain: 45° (line) / vuông (rect) / tròn (ellipse) | — (không constrain hình học selection ở v0.1) | — |
| **Alt** | Tạm thời **Picker** (pick màu tại con trỏ) | (down)=Picker; (giữ khi drag)=**draw-from-center** | Kết hợp `mod` = **subtract** | — |
| **Space** (hold) | — | — | — | **Pan tạm thời** (override mọi tool) |
| **Mod** (Cmd/Ctrl) | — | — | **Add** to selection (union) | Menu/command |
| **Mod+Alt** | — | — | **Subtract** from selection | — |

## 4.2 Precedence (thứ tự ưu tiên khi nhiều modifier bật)

Áp dụng theo thứ tự — luật đầu khớp sẽ thắng:

| # | Điều kiện | Hành vi | Ghi chú |
|---|-----------|---------|---------|
| 1 | `Space` giữ **và** `state == Idle` | Kích hoạt **Pan override** (mọi drag → pan) | Trả về tool cũ khi nhả Space |
| 2 | `Alt` **và** `pointerDown` **và** tool ∈ paint/shape | Chuyển sang **Picker** cho cú click này | Aseprite-consistent: Alt-click luôn pick |
| 3 | tool ∈ selection **và** `Mod+Alt` | Set-op = **subtract** | Ưu tiên trước "Alt=pick" cho selection |
| 4 | tool ∈ selection **và** `Mod` | Set-op = **add** | |
| 5 | `Shift` (đang `Active`, shape/line) | **Constrain** hình học | Lấy mẫu **liên tục** (nhấn/nhả giữa drag đều cập nhật) |
| 6 | `Alt` (đang `Active`, shape) | **Center anchoring** | Vì luật 2 đã tiêu thụ Alt-at-down, muốn center thì nhấn Alt **sau** khi bắt đầu kéo |

**Rationale luật 6**: giải quyết mâu thuẫn "Alt = pick / center" mà đề bài nêu. `Alt` **tại thời điểm pointerDown** → pick (quen thuộc). `Alt` **bật trong lúc drag** → center (Photoshop-style). Cả hai không bao giờ tranh nhau vì khác pha state machine.

**INV-MOD-1**: modifier được **lấy mẫu liên tục** trong `Active` (qua `onModifiers`), không chỉ tại pointerDown — nhờ đó Shift/Alt bật-tắt giữa chừng cập nhật preview ngay.

## 4.3 Pointer buttons

| Button | Paint tools | Shape tools | Selection | Bất kỳ |
|--------|-------------|-------------|-----------|--------|
| Primary (LMB) | Vẽ bằng **FG** | Vẽ bằng FG | Tạo/replace selection | |
| Secondary (RMB) | Vẽ bằng **BG** (Aseprite) | Vẽ bằng BG | Context menu | |
| Middle (MMB) | — | — | — | **Pan** (giữ + drag), bất kể tool |

---

# 5. Tool state machines

Ký hiệu: `PD`=pointerDown, `PM`=pointerMove, `PU`=pointerUp, `MOD`=modifier change, `ESC`=cancel. `commit(intent)` = `takeCommit()` trả `intent`.

## 5.1 Pencil (freehand, pixel-perfect)

```
[Idle] ──PD(LMB,no-Alt)──▶ [Drawing] ──PM──▶ [Drawing]
   │                          │  PU
   │  PD(Shift)               │
   └──▶ line-from-last ──▶ commit(draw-line a=lastCommitted, b=grid)
                              ▼
                         commit(draw-freehand points=path)
[Idle] ──PD(Alt)──▶ (Picker, xem 5.8) ──▶ [Idle]
```

| State | Event | Guard | Action | Next |
|-------|-------|-------|--------|------|
| Idle | PD | Alt down | delegate Picker | Idle |
| Idle | PD | Shift down & có `lastCommitted` | dựng đường thẳng last→grid, commit `draw-line` | Idle |
| Idle | PD | else | `path=[grid]`; stamp brush; preview | Drawing |
| Drawing | PM | grid đổi | interpolate Bresenham từ điểm trước → append `path`; áp pixel-perfect (§6.6); mở rộng preview | Drawing |
| Drawing | PU | — | `commit(draw-freehand {points=path})`; `lastCommitted=grid` | Idle |
| Drawing | ESC | — | discard preview | Idle |

Ghi chú: pixel-perfect thin-out chạy **trên đường tâm** trước khi mở rộng brush + symmetry. Freehand commit gộp qua `merge()` nếu nét trước cùng layer trong `STROKE_MERGE_MS`.

## 5.2 Eraser

Giống Pencil nhưng `intent.kind = 'erase-freehand'`, màu ghi = `TRANSPARENT` (RGBA `0,0,0,0`) ở `ColorMode::Rgba`; ở `Indexed` mode ghi index nền hoặc "no color" (xem `04-palette-system`). Không dùng FG/BG. Alt vẫn = Picker.

## 5.3 Bucket (flood fill)

Là **click tool** (không cần drag). Rasterization ở Rust (`01-image-pipeline` flood fill).

```
[Idle] ──PD──▶ [Pending] ──PU (không vượt threshold)──▶ commit(flood-fill seed=grid) ──▶ [Idle]
                     │ PM ≥ threshold (hiếm) → vẫn coi seed = điểm PD
```

| State | Event | Guard | Action | Next |
|-------|-------|-------|--------|------|
| Idle | PD | Alt | delegate Picker | Idle |
| Idle | PD | else | ghi `seed=grid` | Pending |
| Pending | PU | — | `commit(flood-fill {seed, color, tolerance, contiguous})` | Idle |

Tham số: `contiguous` (mặc định true, 4-connectivity); `tolerance` = ngưỡng ΔE_OK (OKLab §5.2 foundation). `Shift`+click ở bucket = fill **global** (không liền vùng) → `contiguous=false`. Fill luôn bị giới hạn trong `selection` nếu có (INV-SEL-mask).

## 5.4 Line

```
[Idle] ─PD─▶ [Pending] ─PM≥thr─▶ [Dragging] ─PM/MOD─▶ [Dragging] ─PU─▶ commit(draw-line)
                 │ PU (click) → 1-px dot commit(draw-freehand [grid])
```

| State | Event | Guard | Action | Next |
|-------|-------|-------|--------|------|
| Idle | PD | Alt | Picker | Idle |
| Idle | PD | else | `a=grid` | Pending |
| Pending | PM | Δ≥threshold | `b=grid`; preview line | Dragging |
| Pending | PU | — | dot 1px | Idle |
| Dragging | PM | — | `b=grid`; nếu Shift → snap-angle(§7.3); preview | Dragging |
| Dragging | MOD | Shift đổi | tính lại `b` | Dragging |
| Dragging | PU | — | `commit(draw-line {a,b})` | Idle |
| Dragging | ESC | — | discard | Idle |

## 5.5 Rectangle / Ellipse (chung khung)

```
[Idle] ─PD─▶ [Anchoring] ─PM─▶ [Anchoring] ─PU─▶ commit(draw-rect|draw-ellipse)
```

| State | Event | Guard | Action | Next |
|-------|-------|-------|--------|------|
| Idle | PD | Alt | Picker | Idle |
| Idle | PD | else | `start=grid` | Anchoring |
| Anchoring | PM | — | `cur=grid`; `rect=makeRect(start,cur, {shift, alt})` (§7.4); preview outline (+fill nếu bật) | Anchoring |
| Anchoring | MOD | Shift/Alt | tính lại `rect` | Anchoring |
| Anchoring | PU | rect hợp lệ | `commit(draw-rect|draw-ellipse {rect, fill})` | Idle |
| Anchoring | ESC | — | discard | Idle |

`fill` là tùy chọn tool (toolbar): outline / filled. `Shift`=vuông/tròn, `Alt` (bật khi drag)=center-out. Ellipse dùng midpoint ellipse (§6.4).

## 5.6 Marquee (rectangular selection)

Selection là **mask** ở Rust (§5.7 foundation). Tool tạo `Rect` rồi gửi set-op cho Rust.

```
[Idle] ─PD─▶ [Anchoring] ─PM─▶ [Anchoring] ─PU─▶ apply set-op → Selection (Rust)
```

| State | Event | Guard | set-op | Action |
|-------|-------|-------|--------|--------|
| Idle | PD | `Mod+Alt` | subtract | `start=grid` → Anchoring |
| Idle | PD | `Mod` | add | " |
| Idle | PD | else | replace | " |
| Anchoring | PM | — | — | `rect=makeRect(start,cur,{shift})`; marching-ants preview |
| Anchoring | PU | rect rỗng & op=replace | — | **deselect** (click nền = bỏ chọn) |
| Anchoring | PU | else | (đã chốt) | `commit set-op(rect)` → Rust cập nhật mask |

`Shift` (khi drag) = vuông. Set-op quyết định tại **pointerDown** (INV-SEL-1). Ghi chú: op selection là `CommandRecord` riêng (undo-able) — xem `03`/`04`.

## 5.7 Lasso & Magic Wand

**Lasso** (freeform): tích lũy `path: Cell[]` khi drag; khi PU đóng polygon (nối điểm cuối → đầu) → scanline fill polygon thành mask → set-op. Set-op modifier như Marquee.

| State | Event | Action |
|-------|-------|--------|
| Idle | PD | `path=[grid]`; ghi set-op |
| Lassoing | PM | append `grid` nếu khác điểm cuối |
| Lassoing | PU | close path → mask (scanline, §6.5) → commit set-op |

**Magic Wand** (click): flood-select theo màu từ seed, ngưỡng `tolerance` (ΔE_OK), `contiguous` (mặc định true). Chạy ở Rust (giống flood fill nhưng trả **mask** thay vì tô). `Shift`-click = global (theo màu toàn ảnh).

## 5.8 Picker (Eyedropper)

Click đọc màu từ **composite** (mặc định) hoặc active layer (Alt-option). Kết quả set FG (LMB) / BG (RMB). Là read-only → **không** tạo Command.

| State | Event | Action |
|-------|-------|--------|
| Idle | PD | `IPC pick_color(grid, sampleMode)` → set FG/BG |
| Idle | PU | — |

Khi được kích hoạt tạm thời qua `Alt` từ tool khác: sau PU, ToolController **khôi phục** tool trước đó (INV-TOOL-3).

## 5.9 Move

Dời nội dung selection (nếu có) hoặc cả active layer. Sinh `CommandRecord::SetCelOffset` hoặc di chuyển pixel (xem `03`). Hỗ trợ nudge bàn phím.

```
[Idle] ─PD─▶ [Grabbing] ─PM─▶ [Grabbing] ─PU─▶ commit(move Δcell)
[Idle] ─arrow key─▶ commit(move ±1 hoặc ±grid nếu Shift)
```

| State | Event | Guard | Action |
|-------|-------|-------|--------|
| Idle | PD | — | `origin=grid`; nội dung = selection?layer |
| Grabbing | PM | — | `delta = grid - origin`; nếu snap bật → snap delta về grid (§7.1); preview dịch |
| Grabbing | PU | delta≠0 | `commit(move delta)` |
| Idle | Arrow | — | `commit(move (dx,dy))`; Shift ⇒ nhân `gridSize` |

## 5.10 Hand & Zoom (view tools, không tạo Command)

- **Hand**: PD→PM dịch `Viewport.pan` theo `-Δscreen/zoom`. Không undo-able (view state).
- **Zoom tool**: click = zoom-in tại con trỏ; `Alt`+click = zoom-out; drag = zoom-to-rect. Xem §7.2.
- **Space override**: khi giữ Space, ToolController chuyển tạm sang Hand bất kể tool hiện tại; nhả Space → khôi phục.

## 5.11 Bảng tool → CommandRecord

| Tool | ToolIntent | CommandRecord (§5.11 foundation) | Rasterize ở |
|------|-----------|----------------------------------|-------------|
| Pencil | `draw-freehand`/`draw-line` | `DrawPixels(PixelPatch)` | Rust |
| Eraser | `erase-freehand` | `DrawPixels(PixelPatch)` | Rust |
| Bucket | `flood-fill` | `DrawPixels(PixelPatch)` | Rust (`01`) |
| Line/Rect/Ellipse | `draw-line/rect/ellipse` | `DrawPixels(PixelPatch)` | Rust |
| Marquee/Lasso/Wand | (set-op) | `SetSelection` (03/04) | Rust |
| Move | (move delta) | `MovePixels`/`SetCelOffset` | Rust |
| Picker | — | — (read-only) | — |
| Flip/Rotate | (transform) | `TransformRegion` | Rust |

---

# 6. Thuật toán rasterization dùng chung (canonical)

Đây là hợp đồng của **INV-RASTER-1**. Trình bày song song pseudocode + chữ ký Rust (canonical) + chữ ký TS (preview). Rust là source of truth; TS phải copy y hệt.

## 6.1 Chữ ký backend (Rust)

```rust
/// Tất cả trả về PixelPatch (delta), KHÔNG ghi buffer trực tiếp — history layer sẽ apply.
pub fn rasterize_line(a: (i32,i32), b: (i32,i32), color: Rgba8,
                      brush: &Brush, sym: &Symmetry, buf: &PixelBuffer) -> PixelPatch;

pub fn rasterize_rect(rect: Rect, filled: bool, color: Rgba8,
                      brush: &Brush, sym: &Symmetry, buf: &PixelBuffer) -> PixelPatch;

pub fn rasterize_ellipse(rect: Rect, filled: bool, color: Rgba8,
                         brush: &Brush, sym: &Symmetry, buf: &PixelBuffer) -> PixelPatch;

pub fn rasterize_freehand(points: &[(i32,i32)], color: Rgba8, brush: &Brush,
                          sym: &Symmetry, pixel_perfect: bool, buf: &PixelBuffer) -> PixelPatch;

pub fn flood_fill(seed: (i32,i32), color: Rgba8, tolerance: f32, contiguous: bool,
                  sym: &Symmetry, mask: Option<&Selection>, buf: &PixelBuffer) -> PixelPatch;
```

## 6.2 Bresenham line (integer)

```
line(x0,y0,x1,y1) -> Vec<Cell>:
  dx =  abs(x1-x0);  sx = x0<x1 ? 1 : -1
  dy = -abs(y1-y0);  sy = y0<y1 ? 1 : -1
  err = dx + dy
  loop:
    emit(x0,y0)
    if x0==x1 && y0==y1: break
    e2 = 2*err
    if e2 >= dy: err += dy; x0 += sx
    if e2 <= dx: err += dx; y0 += sy
```

Dùng cho Line tool và cho **nội suy** giữa hai `pointerMove` liên tiếp của Pencil (khi con trỏ nhảy nhiều cell/1 frame).

## 6.3 Rectangle

Outline: 4 cạnh bằng `line`. Filled: quét mọi `(x,y)` trong `[rect.x, rect.x+rect.w) × [rect.y, rect.y+rect.h)`. `rect.w/h ≥ 1` (INV: rect rỗng → no-op).

## 6.4 Midpoint ellipse (từ bounding `Rect`)

Ellipse **khớp bounding box** (không cần đối xứng khi w≠h). Với bbox rộng `w`, cao `h`, tâm liên tục `(cx,cy) = (rect.x + w/2, rect.y + h/2)`, bán trục `rx=w/2, ry=h/2`. Dùng biến thể midpoint hỗ trợ đường kính chẵn/lẻ:

```
ellipse(x0,y0,x1,y1) -> Vec<Cell>:   # x0<=x1, y0<=y1 inclusive
  a = x1-x0; b = y1-y0               # kích thước - 1
  # xử lý riêng a hoặc b == 0 (thành đoạn thẳng)
  b1 = b & 1
  dx = 4*(1-a)*b*b;  dy = 4*(b1+1)*a*a
  err = dx + dy + b1*a*a
  ey1 = y0 + (b+1)/2;  ey0 = ey1 - b1
  ax1 = x1;  ax0 = x0
  aa2 = 8*a*a;  bb2 = 8*b*b
  do:
    emit(ax1,ey1); emit(ax0,ey1); emit(ax0,ey0); emit(ax1,ey0)
    e2 = 2*err
    if e2 <= dy: ey1+=1; ey0-=1; err += dy += aa2
    if e2 >= dx || 2*err > dy: ax0+=1; ax1-=1; err += dx += bb2
  while ax0 <= ax1
  # phần đầu/cuối trục dài: bù các cell còn thiếu ở hai cực
```

Filled ellipse: với mỗi hàng `y`, tô span `[x_left(y), x_right(y)]` lấy từ biên. `Shift`=tròn (ép `w=h=max(w,h)` khi tạo rect ở §7.4).

## 6.5 Polygon scanline (Lasso → mask)

Even-odd rule, mẫu ở tâm hàng `y+0.5`:

```
for y in bbox.y0..=bbox.y1:
  xs = []
  for each edge (p_i, p_{i+1}):
     if (p_i.y <= y+0.5) != (p_{i+1}.y <= y+0.5):
        t = (y+0.5 - p_i.y) / (p_{i+1}.y - p_i.y)
        xs.push(p_i.x + t*(p_{i+1}.x - p_i.x))
  sort(xs)
  for pair (x_a, x_b) in xs: set mask bit for cells floor(x_a)..floor(x_b)
```

## 6.6 Pixel-perfect stroke (chống doubling ở góc)

Vấn đề: nội suy Bresenham một đường vẽ tay tạo **cell thừa ở góc chữ L** → nét dày gấp đôi ở khúc quẹo. Thuật toán làm mảnh: với 3 cell liên tiếp `p[i-1], p[i], p[i+1]`, nếu `p[i]` là **góc L** (p[i-1] và p[i+1] đều kề trực giao với p[i], và p[i-1] với p[i+1] chéo nhau) thì **loại** `p[i]`.

```rust
/// Trả về path đã làm mảnh. Áp dụng cho ĐƯỜNG TÂM, trước khi expand brush/symmetry.
pub fn pixel_perfect(path: &[(i32,i32)]) -> Vec<(i32,i32)> {
    if path.len() < 3 { return path.to_vec(); }
    let mut out: Vec<(i32,i32)> = Vec::with_capacity(path.len());
    let mut i = 0usize;
    while i < path.len() {
        // gộp trùng liên tiếp
        if !out.is_empty() && *out.last().unwrap() == path[i] { i += 1; continue; }
        if i > 0 && i + 1 < path.len() {
            let (a, b, c) = (out[out.len()-1], path[i], path[i+1]);
            let orth_ab = (a.0 - b.0).abs() + (a.1 - b.1).abs() == 1;
            let orth_bc = (b.0 - c.0).abs() + (b.1 - c.1).abs() == 1;
            let diag_ac = (a.0 - c.0).abs() == 1 && (a.1 - c.1).abs() == 1;
            if orth_ab && orth_bc && diag_ac {
                // b là góc L → bỏ b, để a nối thẳng c ở vòng sau
                i += 1;
                continue;
            }
        }
        out.push(path[i]);
        i += 1;
    }
    out
}
```

**INV-PP-1**: pixel-perfect **chỉ** áp cho brush size = 1 và freehand. Với brush > 1 hoặc Line/Rect/Ellipse, tắt (không có khái niệm góc đơn-pixel).

## 6.7 Brush stamp (expand size/shape)

```rust
pub struct Brush { pub size: u32, pub shape: BrushShape } // BrushShape: Round | Square

/// Offset (dx,dy) quanh tâm. Cache theo (size, shape).
pub fn brush_mask(b: &Brush) -> Vec<(i32,i32)> {
    let s = b.size.max(1) as i32;
    let r = s / 2;                       // tâm lệch cho size chẵn (top-left bias)
    let lo = -r;  let hi = s - 1 - r;    // span đối xứng cho lẻ, bias cho chẵn
    let mut v = Vec::new();
    for dy in lo..=hi { for dx in lo..=hi {
        match b.shape {
            BrushShape::Square => v.push((dx,dy)),
            BrushShape::Round => {
                // tâm ô (dx+0.5, dy+0.5) so với tâm brush; ngưỡng bán kính
                let fx = dx as f32 + 0.5;  let fy = dy as f32 + 0.5;
                let rr = s as f32 / 2.0;
                if fx*fx + fy*fy <= rr*rr { v.push((dx,dy)); }
            }
        }
    }}
    v
}
```

Stamp = với mỗi cell tâm `c` trong path, ghi `c + offset` cho mọi offset. Dedupe bằng set khi tạo `PixelPatch` (không ghi trùng `PixelDelta`).

---

# 7. Snap & Grid

## 7.1 SnapSettings & snap-to-grid

```ts
export type SnapTarget = 'none' | 'pixel' | 'tile-grid';
export interface SnapSettings {
  enabled: boolean;
  target: SnapTarget;     // 'pixel' luôn ngầm định (mọi cell là số nguyên)
  gridSize: number;       // ô lưới tile: 16 | 32 | 64 (README §10)
  origin: Cell;           // gốc lưới (thường (0,0))
}
```

Snap một tọa độ pixel-grid liên tục `g` về lưới tile bước `T`, gốc `o`:

```
snap(g)  = { px: round((g.x - o.x)/T)*T + o.x,
             py: round((g.y - o.y)/T)*T + o.y }
```

Dùng cho: Move/Marquee với `target='tile-grid'` (căn theo tile), và Tileset Editor (`05`). Với `target='pixel'`, không snap thêm (đã là cell).

**INV-SNAP-1**: snap-to-grid chỉ ảnh hưởng **điểm neo** (endpoint/anchor/delta), không làm cong đường rasterized.

## 7.2 Zoom (renderer view state)

```ts
export const ZOOM_STEP = Math.SQRT2;          // ×/÷ √2 mỗi bước bàn phím
export const WHEEL_ZOOM_STEP = Math.pow(2, 1/8); // mượt cho wheel
export const ZOOM_SNAP_PRESETS = [0.01, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64];
```

Zoom **quanh con trỏ** (giữ cell dưới con trỏ cố định trên màn hình): với zoom mới `z'`, giữ `grid` tại screen `sp`:

```
# trước: grid.x = pan.x + sp.x / (z*dpr)  (§3.2 foundation, dpr xử lý ở renderer)
pan'.x = grid.x - sp.x / (z' * dpr)
pan'.y = grid.y - sp.y / (z' * dpr)
```

`z'` bị kẹp `[ZOOM_MIN, ZOOM_MAX]` = `[0.01, 64]` (§9 foundation, INV-VP-1). Renderer nhân `dpr`; `Viewport.zoom` lưu **zoomCss**.

## 7.3 Angle snap (Shift cho Line)

Chọn 1 trong 8 hướng bội số 45° gần nhất, chiếu độ dài lên hướng đó:

```
snap_line(a, cur):
  dx = cur.x - a.x;  dy = cur.y - a.y
  ang = atan2(dy, dx)                     # y-down: dương = clockwise
  k = round(ang / (PI/4))                 # 0..7
  dir = (round(cos(k*PI/4)), round(sin(k*PI/4)))  # ∈ {-1,0,1}²
  len = round(hypot(dx,dy) / max(1, hypot(dir.x,dir.y)))
  b = (a.x + dir.x*len, a.y + dir.y*len)
  return b
```

## 7.4 makeRect (Shift/Alt cho shape & marquee)

```ts
export function makeRect(start: Cell, cur: Cell, m: { shift: boolean; alt: boolean }): Rect {
  let dx = cur.px - start.px;
  let dy = cur.py - start.py;
  if (m.shift) {                       // vuông/tròn: cạnh = max, giữ dấu
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx || 1) * s;
    dy = Math.sign(dy || 1) * s;
  }
  if (m.alt) {                         // center-out: start là TÂM
    const x = start.px - Math.abs(dx), y = start.py - Math.abs(dy);
    return { x, y, w: Math.abs(dx) * 2 + 1, h: Math.abs(dy) * 2 + 1 };
  }
  const x = Math.min(start.px, start.px + dx);
  const y = Math.min(start.py, start.py + dy);
  return { x, y, w: Math.abs(dx) + 1, h: Math.abs(dy) + 1 };
}
```

`+1` vì cả hai đầu inclusive (ô neo và ô con trỏ đều thuộc rect). Với center-out, `start` là tâm → kích thước lẻ (đối xứng thật).

---

# 8. Brush settings

## 8.1 Kiểu dữ liệu

```ts
export type BrushShape = 'round' | 'square';
export interface BrushSettings {
  size: number;          // 1..MAX_BRUSH_SIZE
  shape: BrushShape;
}
export const MAX_BRUSH_SIZE = 64;
export const DEFAULT_BRUSH: BrushSettings = { size: 1, shape: 'round' };
```

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BrushShape { Round, Square }

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Brush { pub size: u32, pub shape: BrushShape }
```

## 8.2 Bảng hành vi theo size

| size | round | square | Ghi chú |
|------|-------|--------|---------|
| 1 | 1 px | 1 px | pixel-perfect khả dụng (INV-PP-1) |
| 2 | 2×2 (top-left bias) | 2×2 | tâm lệch (không có ô tâm cho chẵn) |
| 3 | chữ thập bo | 3×3 | đối xứng thật quanh ô tâm |
| ≥4 | đĩa tròn theo `brush_mask` | vuông đặc | cache mask |

Bias tâm cho size chẵn: dùng **top-left** (offset `lo=-size/2`, `hi=size-1-size/2`). Nhất quán FE/BE để INV-RASTER-1 giữ.

## 8.3 Pixel-perfect toggle

- Bật (mặc định cho Pencil size 1) → §6.6.
- Tắt → giữ mọi cell của Bresenham (nét "dày góc" cổ điển).
- Tự động **tắt** khi `size > 1` hoặc tool không phải freehand (INV-PP-1). UI hiển thị mờ khi không áp dụng.

**INV-BRUSH-1**: `1 ≤ size ≤ MAX_BRUSH_SIZE`. Vượt → kẹp về biên (không lỗi).

---

# 9. Mirror & Symmetry (toán học)

## 9.1 Mô hình

```rust
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Symmetry {
    pub mode: SymmetryMode,
    /// Trục dọc (vertical guide) tại x = axis_x (continuous pixel-grid). Cho H-mirror.
    pub axis_x: f32,
    /// Trục ngang (horizontal guide) tại y = axis_y. Cho V-mirror.
    pub axis_y: f32,
    /// Tâm cho radial (continuous). Mặc định = tâm canvas.
    pub center: (f32, f32),
    /// Số cánh N cho radial (2..=MAX_RADIAL_FOLD).
    pub fold: u32,
    /// Radial có kèm mirror (dihedral) hay chỉ rotational.
    pub dihedral: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SymmetryMode {
    #[default] None,
    Horizontal,   // mirror TRÁI↔PHẢI qua trục DỌC x = axis_x
    Vertical,     // mirror TRÊN↔DƯỚI qua trục NGANG y = axis_y
    Both,         // cả hai (4 ảnh)
    Radial,       // N-fold quanh center
}
```

```ts
export type SymmetryMode = 'none' | 'horizontal' | 'vertical' | 'both' | 'radial';
export interface SymmetrySettings {
  mode: SymmetryMode;
  axisX: number; axisY: number;
  center: [number, number];
  fold: number;      // 2..24
  dihedral: boolean;
}
export const MAX_RADIAL_FOLD = 24;
```

Cảnh báo thuật ngữ: **Horizontal symmetry** = ảnh lật **trái↔phải** ⇒ trục là đường **dọc** `x = axisX`. **Vertical symmetry** = lật **trên↔dưới** ⇒ trục **ngang** `y = axisY`. (Quy ước theo Aseprite.)

## 9.2 Công thức phản chiếu qua trục (mirror)

Cell `(px,py)` có tâm `(px+0.5, py+0.5)` (INV-COORD-2 foundation). Phản chiếu tâm qua trục dọc `x = cx` rồi lấy ô chứa:

$$
\text{mirrorX}(p_x) = \left\lfloor 2c_x - p_x - 0.5 \right\rfloor
$$

$$
\text{mirrorY}(p_y) = \left\lfloor 2c_y - p_y - 0.5 \right\rfloor
$$

```rust
#[inline] pub fn mirror_x(px: i32, cx: f32) -> i32 { (2.0*cx - px as f32 - 0.5).floor() as i32 }
#[inline] pub fn mirror_y(py: i32, cy: f32) -> i32 { (2.0*cy - py as f32 - 0.5).floor() as i32 }
```

Suy ra hai trường hợp thực tế (chứng minh bằng khai triển floor):

| Vị trí trục | `cx` | Công thức rút gọn | Ý nghĩa |
|-------------|------|-------------------|---------|
| Trên **biên** giữa 2 cột (width chẵn) | số nguyên `a` | `mirrorX = 2a - 1 - px` | không có cột cố định |
| Qua **tâm** một cột (width lẻ) | `a + 0.5` | `mirrorX = 2a - px` | cột `a` bất động |

**Ví dụ (width = 8, trục biên `cx = 4`):** `mirror = 7 - px`.

| px | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|----|---|---|---|---|---|---|---|---|
| mirror | 7 | 6 | 5 | 4 | 3 | 2 | 1 | 0 |

**Ví dụ (width = 7, trục tâm `cx = 3.5`):** `mirror = 6 - px` (cột 3 cố định).

| px | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
|----|---|---|---|---|---|---|---|
| mirror | 6 | 5 | 4 | 3 | 2 | 1 | 0 |

**INV-SYM-1**: mirror là involution — `mirrorX(mirrorX(px)) == px` với mọi `px` trong canvas (giữ khi `cx` là nửa-nguyên hoặc nguyên; đặt mặc định `axisX = width/2`).

## 9.3 N-fold radial symmetry

Quanh tâm `C = (cx, cy)`. Với cell nguồn `(px,py)`, vector từ tâm tới tâm ô:

$$
\vec{v} = (p_x + 0.5 - c_x,\; p_y + 0.5 - c_y)
$$

Ảnh thứ `k` (k = 0..N−1) xoay góc `θ_k = k·2π/N` (y-down ⇒ dương = clockwise):

$$
\begin{pmatrix} v'_x \\ v'_y \end{pmatrix}
= \begin{pmatrix} \cos θ_k & -\sin θ_k \\ \sin θ_k & \cos θ_k \end{pmatrix}
\begin{pmatrix} v_x \\ v_y \end{pmatrix}, \quad
\text{cell}_k = \big(\lfloor c_x + v'_x \rfloor,\ \lfloor c_y + v'_y \rfloor\big)
$$

Nếu `dihedral = true`, thêm N ảnh phản chiếu: trước khi xoay, lật `v` qua trục dọc (`v_x → -v_x`) → tổng **2N** ảnh (nhóm nhị diện Dₙ).

```rust
/// Trả về orbit của một cell dưới nhóm symmetry (đã dedupe, gồm cả chính nó).
pub fn symmetry_orbit(cell: (i32,i32), s: &Symmetry) -> smallvec::SmallVec<[(i32,i32); 8]> {
    use std::f32::consts::TAU;
    let mut out = smallvec::SmallVec::new();
    let mut push = |c: (i32,i32), o: &mut smallvec::SmallVec<[(i32,i32);8]>| {
        if !o.contains(&c) { o.push(c); }
    };
    match s.mode {
        SymmetryMode::None => push(cell, &mut out),
        SymmetryMode::Horizontal => {
            push(cell, &mut out);
            push((mirror_x(cell.0, s.axis_x), cell.1), &mut out);
        }
        SymmetryMode::Vertical => {
            push(cell, &mut out);
            push((cell.0, mirror_y(cell.1, s.axis_y)), &mut out);
        }
        SymmetryMode::Both => {
            let mx = mirror_x(cell.0, s.axis_x);
            let my = mirror_y(cell.1, s.axis_y);
            push(cell, &mut out);
            push((mx, cell.1), &mut out);
            push((cell.0, my), &mut out);
            push((mx, my), &mut out);
        }
        SymmetryMode::Radial => {
            let (cx, cy) = s.center;
            let vx = cell.0 as f32 + 0.5 - cx;
            let vy = cell.1 as f32 + 0.5 - cy;
            let n = s.fold.clamp(2, MAX_RADIAL_FOLD);
            let reflections = if s.dihedral { 2 } else { 1 };
            for refl in 0..reflections {
                let (bx, by) = if refl == 0 { (vx, vy) } else { (-vx, vy) };
                for k in 0..n {
                    let t = (k as f32) * TAU / (n as f32);
                    let (sn, cs) = t.sin_cos();
                    let rx = bx * cs - by * sn;
                    let ry = bx * sn + by * cs;
                    push(((cx + rx).floor() as i32, (cy + ry).floor() as i32), &mut out);
                }
            }
        }
    }
    out
}
pub const MAX_RADIAL_FOLD: u32 = 24;
```

**INV-SYM-2**: `2 ≤ fold ≤ MAX_RADIAL_FOLD`. `orbit` luôn chứa cell gốc, đã dedupe (ô trùng do làm tròn không ghi hai lần).

## 9.4 Live mirror khi vẽ

Tập cell canonical của một thao tác = hợp orbit của mọi cell "chính":

$$
\text{painted} = \bigcup_{p \in \text{primaryCells}} \text{orbit}(p)
$$

trong đó `primaryCells` = (path đã pixel-perfect) ⊗ (brush stamp). Thứ tự bắt buộc để tránh nhân đôi artefact:

```
1. build đường tâm (Bresenham/nội suy)
2. pixel_perfect(đường tâm)          # chỉ size 1, INV-PP-1
3. expand brush stamp                # §6.7
4. với mỗi cell → symmetry_orbit     # §9.3
5. dedupe → PixelDelta[] → PixelPatch (1 Command)
```

**INV-SYM-3**: toàn bộ orbit vào **cùng một** `PixelPatch`/`Command` ⇒ Undo hoàn tác đối xứng trong một bước (round-trip bit-perfect, INV-CMD-1 foundation).

Guide (đường trục / tâm) vẽ trên **overlay** (INV-ARCH-2, `02-canvas-renderer`), không phải pixel data. Kéo guide để đặt `axisX/axisY/center` là view/tool state, không undo-able.

## 9.5 Bảng số ảnh sinh ra

| mode | fold | dihedral | số ảnh tối đa/1 cell |
|------|------|----------|----------------------|
| none | — | — | 1 |
| horizontal | — | — | 2 |
| vertical | — | — | 2 |
| both | — | — | 4 |
| radial | N | false | N |
| radial | N | true | 2N |

---

# 10. UX flows chính

## 10.1 Flow tổng: Import → Convert → Edit → Export

```
[Empty / Home]
   │ Import (⌘I / drag&drop / paste / folder)   ──▶ decode ở Rust (01)
   ▼
[Imported]  original/ giữ ảnh gốc bất biến (INV: re-convert được)
   │ Convert dialog (⌘K): resolution, pixel size, resize algo,
   │                       color count, palette, dithering (01, 04)
   ▼
[Converted]  → tạo Document: canvas = gridSize, layer "Background", 1 frame (00 §5.10)
   │ Edit: tool + palette + symmetry (7, 9) → Command → History (03)
   ▼
[Editing]  autosave (v1.0), save ⌘S → project.pixelforge (00 §7)
   │ (tuỳ chọn) Tileset Editor (05): grid 16/32/64, tile tools
   ▼
[Export]  ⌘E quick PNG | ⌘⇧E dialog: Tileset PNG+meta / Godot / Unity (06)
```

## 10.2 State diagram phiên làm việc

```
        Import               Convert              first edit
[Home] ───────▶ [HasImage] ───────▶ [HasDocument] ─────────▶ [Dirty]
   ▲                                     │  ▲   Save(⌘S)          │
   │            Close(no save→prompt)    │  └─────────────────────┘
   └─────────────────────────────────────┘
[Dirty] ── Undo tới sạch / Save ──▶ [Clean]      [Dirty] ── Close ──▶ prompt(save?)
```

`Dirty` bật khi có Command chưa lưu; tiêu đề cửa sổ hiện `•`. `Convert` lại từ `HasDocument` mở lại dialog với preset gần nhất (⌘⇧K), cảnh báo mất chỉnh sửa thủ công nếu re-convert ghi đè.

## 10.3 Panel layout gợi ý

```
┌───────────────────────────────────────────────────────────────┐
│  Menu bar / Title (• khi dirty)                                 │
├──────┬─────────────────────────────────────────────┬───────────┤
│      │  Options bar (tool hiện tại: brush size,      │           │
│ T    │  shape, pixel-perfect, fill, tolerance,       │ Palette   │
│ o    │  symmetry mode/fold)                          │ (04)      │
│ o    ├───────────────────────────────────────────────┤           │
│ l    │                                               │───────────│
│ b    │            CANVAS (single renderer)           │ Layers /  │
│ a    │        overlay: cursor, shape preview,        │ Frames    │
│ r    │        marching-ants, symmetry guide          │ (00 §5.5) │
│      │                                               │───────────│
│(3.2) │                                               │ Tileset / │
│      │                                               │ Preview   │
│      │                                               │ (05)      │
├──────┴───────────────────────────────────────────────┴──────────┤
│ Status: cursor cell (px,py) · zoom% · canvas WxH · color HEX · sel│
└───────────────────────────────────────────────────────────────┘
```

**INV-UX-2**: chỉ có **một** canvas element (INV-ARCH-2). Mọi overlay dùng layer canvas phủ trên cùng, không DOM per-pixel.

Status bar phản ánh coordinate space: hiển thị **pixel-grid cell** `(px,py)` (không phải screen px), zoom% = `zoomCss·100`, và color HEX của FG (§5.2 foundation `rgbaToHex`).

---

# 11. Accessibility & remapping

## 11.1 Nguyên tắc

| Nguyên tắc | Cơ chế |
|------------|--------|
| Mọi tool đạt được bằng **single key** | §3.2 (không bắt buộc chuột) |
| Không thao tác nào **chỉ** dùng chuột | Move qua arrow keys (§5.9); selection qua ⌘A/⌘D; zoom qua phím |
| Modifier không bắt buộc giữ đồng thời nhiều phím lâu | Toggle thay hold: symmetry `\`, snap `⌘⇧;`, pan tool `H` (thay Space-hold) |
| Sticky-keys friendly | mọi combo có bản "toggle tool" tương đương |
| Reduced motion | tắt animation zoom/pan nếu OS bật `prefers-reduced-motion` |
| Contrast/cursor | cursor tương phản (invert dưới con trỏ), pixel preview |
| Screen reader | toolbar là `role="toolbar"`, mỗi tool `role="button"` + `aria-keyshortcuts`; đổi tool phát `aria-live` polite |
| Focus | canvas `tabindex=0`; focus ring rõ; ESC trả focus khỏi dialog |

**INV-A11Y-1**: mọi command trong keymap có nhãn i18n + `aria-keyshortcuts`; không command nào ẩn hoàn toàn khỏi bàn phím trừ view-tuning (zoom-to-rect).

## 11.2 Keymap schema (remappable)

Keymap lưu ở app config (không trong `project.json` — giữ core đóng, INV-ARCH-3). Định dạng JSON:

```json
{
  "$schema": "https://pixelforge.app/schema/keymap-1.json",
  "schemaVersion": 1,
  "preset": "default",
  "bindings": [
    { "command": "tool.pencil",     "keys": "b" },
    { "command": "tool.ellipse",    "keys": "shift+u" },
    { "command": "edit.undo",       "keys": "mod+z" },
    { "command": "edit.redo",       "keys": ["mod+shift+z", "ctrl+y"] },
    { "command": "view.zoomIn",     "keys": ["mod+=", "+"] },
    { "command": "brush.sizeInc",   "keys": "]", "when": "canvasFocused" },
    { "command": "symmetry.toggle", "keys": "\\" }
  ]
}
```

```ts
export interface KeyBinding {
  command: string;             // vd 'tool.pencil'
  keys: string | string[];     // chord token, 'mod' = Cmd/Ctrl theo platform
  when?: KeyContext;           // giới hạn ngữ cảnh
}
export type KeyContext = 'global' | 'canvasFocused' | 'hasSelection' | 'editing';
export interface Keymap { schemaVersion: 1; preset: string; bindings: KeyBinding[] }
```

Token chuẩn hoá: `mod`, `shift`, `alt`, `meta`, phím thường (`a`..`z`, `0`..`9`, `[`, `]`, `\`, `=`, `-`, `'`, `;`, `up/down/left/right`, `space`, `delete`, `escape`). Preset kèm sẵn: `default`, `aseprite`, `photoshop`.

## 11.3 Resolver & phát hiện xung đột

```ts
/** Chuẩn hoá chord về canonical (sort modifier, 'mod'→cmd/ctrl theo platform). */
export function canonicalChord(keys: string, platform: 'mac' | 'linux'): string {
  const parts = keys.toLowerCase().split('+');
  const mods = new Set<string>();
  let base = '';
  for (const p of parts) {
    if (p === 'mod') mods.add(platform === 'mac' ? 'cmd' : 'ctrl');
    else if (['shift','alt','cmd','ctrl','meta'].includes(p)) mods.add(p);
    else base = p;
  }
  const order = ['ctrl','alt','shift','cmd','meta']; // thứ tự ổn định
  return [...order.filter(m => mods.has(m)), base].join('+');
}

/** Trả về danh sách xung đột (cùng chord + cùng when). INV-KEY-3. */
export function detectConflicts(km: Keymap, platform: 'mac' | 'linux') {
  const seen = new Map<string, string>();
  const conflicts: Array<{ chord: string; a: string; b: string }> = [];
  for (const b of km.bindings) {
    for (const k of ([] as string[]).concat(b.keys)) {
      const key = `${b.when ?? 'global'}::${canonicalChord(k, platform)}`;
      if (seen.has(key)) conflicts.push({ chord: key, a: seen.get(key)!, b: b.command });
      else seen.set(key, b.command);
    }
  }
  return conflicts;
}
```

Load keymap: nếu có xung đột → từ chối binding sau, log cảnh báo, giữ default cho command bị bỏ. Cho phép **chord 2 bước** (vd `g` rồi `p`) bằng token `"g p"` (space giữa các bước) — resolver theo dõi buffer thời gian `CHORD_TIMEOUT_MS = 800`.

---

# 12. Invariants & Limits (tài liệu này)

| ID | Invariant | Nơi enforce |
|----|-----------|-------------|
| INV-UX-1 | Mutation pixel canonical chỉ qua `Command` tới Rust | ToolController.commit |
| INV-UX-2 | Chỉ một canvas element; overlay không DOM | renderer (02) |
| INV-RASTER-1 | Raster FE preview ≡ Rust commit (cùng tập cell) | property test |
| INV-TOOL-1 | 1 chu kỳ PD…PU ≤ 1 CommandRecord | mỗi tool |
| INV-TOOL-2 | `onCancel` không để lại mutation canonical | mỗi tool |
| INV-TOOL-3 | Alt-picker tạm thời khôi phục tool trước sau PU | ToolController |
| INV-MOD-1 | Modifier lấy mẫu liên tục trong `Active` | onModifiers |
| INV-KEY-1 | `mod` = Cmd(macOS)/Ctrl(Linux) | resolver |
| INV-KEY-2 | Phím nhóm cycle tool trong nhóm | ToolController |
| INV-KEY-3 | Không hai binding cùng `(chord, when)` | detectConflicts |
| INV-SNAP-1 | Snap chỉ chỉnh điểm neo, không cong raster | snap layer |
| INV-PP-1 | Pixel-perfect chỉ size 1 + freehand | rasterize |
| INV-BRUSH-1 | `1 ≤ size ≤ MAX_BRUSH_SIZE` | brush setters |
| INV-SYM-1 | mirror là involution với trục nửa-nguyên/nguyên | symmetry |
| INV-SYM-2 | `2 ≤ fold ≤ MAX_RADIAL_FOLD`; orbit dedupe | symmetry_orbit |
| INV-SYM-3 | Toàn orbit vào cùng 1 Command | commit |
| INV-A11Y-1 | Mọi command có aria-keyshortcuts + i18n label | keymap load |
| INV-VP-1 (kế thừa) | `zoom ∈ [0.01, 64]` | zoom handler |

Hằng số bổ sung (canonical cho doc này):

```ts
export const DRAG_THRESHOLD_PX = 3;
export const DOUBLE_CLICK_MS   = 300;
export const STROKE_MERGE_MS   = 400;
export const CHORD_TIMEOUT_MS  = 800;
export const MAX_BRUSH_SIZE    = 64;
export const MAX_RADIAL_FOLD   = 24;
export const ZOOM_STEP         = Math.SQRT2;
// ZOOM_MIN/MAX kế thừa 00-foundation §9: 0.01 / 64
```

---

# 13. Phụ lục: Tool như plugin (INV-ARCH-3)

Để tool bổ sung (vd Terrain Brush, AI Cleanup Brush) hoạt động như plugin mà không sửa core:

1. Plugin đăng ký một `Tool` (§2.2) qua registry frontend; `apiVersion` cố định để phát hiện không tương thích (`PluginError::IncompatibleApi`, §8 foundation).
2. Tool plugin **không** thêm biến thể vào `ToolId`/`CommandRecord` đóng; nó dùng `CommandRecord::DrawPixels(PixelPatch)` hoặc command generic của plugin → tự động vào Undo history (INV-ARCH-3, §10 foundation).
3. Mutation vẫn phải qua Rust `Command` (INV-UX-1); phần geometry chạy FE cho preview, backend re-rasterize hoặc plugin backend rasterize (`07-plugin-system`).
4. Keymap cho tool plugin dùng namespace `plugin.<id>.<action>` trong keymap.json; resolver kiểm tra xung đột như command core (INV-KEY-3).

```ts
export interface ToolPlugin {
  readonly id: `plugin.${string}`;
  readonly apiVersion: 1;
  readonly displayName: string;
  readonly defaultKeys?: string;   // gợi ý binding, có thể bị remap
  create(): Tool;
}
export interface ToolRegistry {
  register(p: ToolPlugin): void;
  get(id: ToolId | string): Tool | undefined;
}
```

Chi tiết vòng đời plugin & sandbox: xem `07-plugin-system`. Danh mục IPC command (`draw_line`, `flood_fill`, `pick_color`, `commit_command`, `set_selection`): xem `08-ipc-contract`.
