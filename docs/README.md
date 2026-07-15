# PixelForge — Bộ Tài liệu Đặc tả Kỹ thuật Bổ sung

> Trạng thái: Draft 1.0 — trang index của toàn bộ bộ docs kỹ thuật.
> Đối tượng đọc: mọi engineer frontend (Vue 3 + TypeScript), backend (Rust/Tauri), tác giả plugin, reviewer, QA, DevOps.
> Ngôn ngữ: prose tiếng Việt, thuật ngữ kỹ thuật và code giữ nguyên tiếng Anh.

Đây là **trang bản đồ (index)** cho bộ tài liệu đặc tả kỹ thuật của PixelForge. Nó không lặp lại nội dung các tài liệu miền; nó cho bạn biết **tài liệu nào ở đâu, đọc theo thứ tự nào, và tính năng nào trong README gốc được đặc tả chi tiết ở đâu**.

---

# 1. Mục đích bộ docs & quan hệ với README gốc

## 1.1 Hai lớp tài liệu, hai vai trò khác nhau

PixelForge có **hai** lớp tài liệu, đừng nhầm lẫn:

| | **README gốc** (root `README.md`) | **Bộ docs kỹ thuật** (`docs/`) |
|---|-----------------------------------|--------------------------------|
| Mô tả | **Sản phẩm & tính năng**: Pixel Converter, Editor, Tileset, Export, Plugin, roadmap, cây source, tầm nhìn. | **Cách hiện thực**: kiểu dữ liệu, thuật toán, hợp đồng IPC, invariant, ngân sách hiệu năng. |
| Câu hỏi trả lời | "PixelForge **làm được gì**?" | "PixelForge **được xây như thế nào**, và tôi phải tuân theo hợp đồng gì để không phá vỡ nó?" |
| Đối tượng | Người dùng, người đánh giá, contributor mới nhìn tổng quan. | Engineer đang implement/review/mở rộng. |
| Tham chiếu | Đánh số theo mục (`README §7`, `README §14`, ...). | Đánh số theo **mã tài liệu** (`00-foundation`, `01-image-pipeline`, ...) và **invariant** (`INV-*`). |

Bộ docs này **cụ thể hoá** README gốc: mỗi tính năng người dùng thấy trong README được "hạ tầng hoá" thành mô hình dữ liệu, thuật toán, và hợp đồng ràng buộc ở đây. Khi README gốc nói *"Undo chỉ lưu Pixel thay đổi"* (README §14), thì `05-undo-redo.md` là nơi định nghĩa chính xác delta encoding, coalescing và bất biến round-trip làm cho câu đó thành sự thật.

## 1.2 Nguyên tắc nền tảng của cả bộ

Ba **ràng buộc kiến trúc** (kế thừa từ README §8, §17) xuyên suốt mọi tài liệu — mọi quyết định thiết kế phải bảo toàn chúng:

- **INV-ARCH-1** — Pixel buffer canonical (nguồn chân lý) sống ở **Rust**. Frontend chỉ giữ bản chiếu để render, không giữ bản sao ghi được ngoài phạm vi một thao tác vẽ đang diễn ra.
- **INV-ARCH-2** — **Canvas là renderer duy nhất** cho pixel. Không render pixel bằng DOM (WebGL/WebGPU vẫn là `<canvas>` nên hợp lệ).
- **INV-ARCH-3** — Mọi tính năng phải **mô hình hoá được như plugin** ⇒ core types đóng, có version, serialize được; không phụ thuộc tính năng cụ thể.

**Quy tắc số một khi đọc bộ docs**: `01-foundation-data-models.md` (mã `00-foundation`) là **Source of Truth**. Khi bất kỳ tài liệu nào mâu thuẫn với nó về kiểu dữ liệu, hệ toạ độ, ID, error hoặc invariant, **Foundation thắng**.

---

# 2. Danh sách tài liệu & thứ tự đọc

Bộ docs gồm **11 file**: trang index này (`README.md`) và **10 tài liệu miền** (`01`–`10` theo tên file — Foundation + 9 miền).

> **Lưu ý về hai hệ đánh số.** Mỗi tài liệu có **tên file** (thứ tự vật lý trong thư mục `docs/`) và một **mã tài liệu** riêng ở đầu file (dùng cho tham chiếu chéo giữa các doc). Cross-reference trong nội dung **luôn dùng mã tài liệu** (`00-foundation`, `01-image-pipeline`, ...), không dùng số tên file. Bảng dưới liệt kê cả hai để bạn tra cứu.

## 2.1 Bảng danh sách tài liệu

| # | File | Mã tài liệu | Mô tả một dòng |
|:-:|------|-------------|----------------|
| — | `README.md` | *(index)* | **Trang này** — bản đồ bộ docs, thứ tự đọc, sơ đồ kiến trúc, ánh xạ tính năng. |
| 01 | `01-foundation-data-models.md` | `00-foundation` | **Source of Truth**: core types (Rust⇄TS), 3 hệ toạ độ, serialization, chiến lược ID, định dạng `.pixelforge`, error taxonomy, limits & invariants. |
| 02 | `02-tauri-api.md` | `08-ipc-contract` | Hợp đồng IPC FE⇄BE: 69 Tauri command theo module, mô hình async task + progress + cancel, truyền buffer nhị phân, ánh xạ `PfError → ErrorDto`. |
| 03 | `03-rust-image-engine.md` | `01-image-pipeline` | Engine xử lý ảnh Rust: pipeline decode→resize→quantize→dither, 4 resize algo, 3 quantizer, 5 dither, color-distance OKLab, background removal, song song `rayon`. |
| 04 | `04-canvas-rendering.md` | `02-canvas-renderer` | Tầng render Canvas: compositing layer, camera/zoom/pan, dirty-rect + RAF loop, overlay (grid/marquee/cursor), backend 2D/OffscreenCanvas/WebGL. |
| 05 | `05-undo-redo.md` | `03-undo-history` | Undo/History theo Command Pattern: delta encoding (sparse/region), coalescing, transaction, quản lý bộ nhớ, autosave/crash-recovery của history. |
| 06 | `06-state-management.md` | `09-state-management` | Kiến trúc Pinia: 12 store + ranh giới sở hữu, reactivity an toàn cho pixel buffer lớn (metadata reactive / bytes non-reactive), phối hợp cross-store, persistence. |
| 07 | `07-tileset-spritesheet.md` | `05-tileset-spritesheet` | Tileset Editor, Sprite Sheet & Terrain: grid model (margin/spacing), tile identity, seamless preview, auto-slice + atlas packing, autotile/Wang/Blob, JSON metadata export. |
| 08 | `08-plugin-system.md` | `07-plugin-system` | Plugin System: manifest, lifecycle, sandbox WASM/JS + capability, extension points & hooks, core tự dogfood API, ví dụ AI Upscale & Terrain Generator, versioning/security. |
| 09 | `09-ux-shortcuts.md` | `09-ux-interaction` | Interaction model: tool state machine, bảng phím tắt (macOS/Linux), modifier semantics, rasterization dùng chung (FE/BE trùng khít), toán học Mirror/Symmetry. |
| 10 | `10-non-functional.md` | `09-non-functional` | Non-Functional Requirements: SLO/performance budget, testing strategy + golden tests, reliability/autosave, a11y/i18n, security, packaging, telemetry, CI/CD. |

> **Doc được tham chiếu nhưng chưa nằm trong bộ này**: các cross-reference dùng mã `04-palette-system` (UI/ops palette: Extract/Merge/Replace/Sort, I/O GPL/HEX/JSON) và `06-export` (PNG/Tileset/Godot/Unity). Thuật toán lõi của palette hiện đã đặc tả trong `03-rust-image-engine.md` §9; hợp đồng lệnh của palette/export đã có trong `02-tauri-api.md` (module `palette_*`, `export_*`). Hai tài liệu chuyên đề này là mục **planned**; khi bổ sung, hãy đăng ký vào bảng trên (xem §5).

## 2.2 Thứ tự đọc đề xuất

**Bắt buộc đọc trước mọi thứ:** `01-foundation-data-models.md`. Không hiểu Foundation thì mọi doc khác sẽ mơ hồ.

```
                 ┌─────────────────────────────┐
                 │ 01  Foundation (Source of    │  ◀── đọc đầu tiên, luôn luôn
                 │     Truth: types, coord, ID) │
                 └──────────────┬──────────────┘
                                │
                 ┌──────────────▼──────────────┐
                 │ 02  Tauri IPC contract       │  ◀── hiểu FE ⇄ BE nói chuyện thế nào
                 └──────────────┬──────────────┘
              ┌─────────────────┼─────────────────┐
              ▼                 ▼                 ▼
      ── Track Backend ──   ── Xuyên suốt ──   ── Track Frontend ──
       03 Image engine      05 Undo/History     04 Canvas renderer
       07 Tileset/Terrain   08 Plugin system    06 Pinia state
                            10 Non-functional    09 UX / shortcuts
```

- **Đọc tuyến tính (người mới):** `01 → 02 → 03 → 04 → 05 → 06 → 07 → 09 → 08 → 10`.
- **Track Backend (Rust):** `01 → 02 → 03 → 05 → 07`, rồi `08` (plugin host) và `10` (perf/security).
- **Track Frontend (Vue/TS):** `01 → 02 → 04 → 06 → 09`, rồi `05` (mirror history) và `10` (a11y/i18n).
- **Track Plugin author:** `01 → 08 → 02`, rồi doc của extension point liên quan (`03`/`04`/`07`/`09`).
- **Track QA/DevOps:** `10 → 01 → 02` (hiểu invariant để viết test) rồi các doc miền cần phủ.

`05-undo-redo`, `08-plugin-system`, `10-non-functional` là **xuyên suốt** (cross-cutting) — nên đọc sau khi đã nắm cả hai đầu FE/BE vì chúng đụng tới toàn hệ.

---

# 3. Sơ đồ kiến trúc tổng thể

Sơ đồ dưới đặt từng tài liệu vào đúng vị trí kiến trúc mà nó đặc tả.

```
╔══════════════════════ FRONTEND — WebView (Vue 3 + TypeScript) ══════════════════════╗
║                                                                                      ║
║   Vue Components (panels, toolbar, dialogs)                                           ║
║        │                                                                             ║
║        ▼                                                                             ║
║   Interaction layer ─────────────────────────────────◀── 09-ux-shortcuts             ║
║   (tool FSM, phím tắt, modifier, snapping, Mirror/Symmetry, rasterize preview)        ║
║        │                                                                             ║
║        ▼                                                                             ║
║   Pinia Stores (12 store) ───────────────────────────◀── 06-state-management         ║
║   document · canvas · tool · palette · tileset · selection · history(mirror) ·        ║
║   ui · settings · project · export · plugin                                          ║
║   (metadata = reactive │ pixel bytes = pixelCache non-reactive, markRaw)             ║
║        │                                                                             ║
║        ▼                                                                             ║
║   Canvas Renderer ───────────────────────────────────◀── 04-canvas-rendering         ║
║   3 canvas (bg/content/overlay) · composite cache 1:1 · dirty-rect · RAF · zoom/pan   ║
║   (INV-ARCH-2: Canvas là renderer pixel duy nhất)                                     ║
╚═══════════════════════════════════╤═════════════════════════════╤════════════════════╝
                                     │  JSON command/event         │  binary channel
              02-tauri-api  ◀────────┤  (invoke + Channel + emit)  │  (ArrayBuffer snapshot)
              (INV-ARCH-1: pixel      ▼                             ▼  — KHÔNG qua JSON
               canonical ở Rust)  ══════════════ Tauri v2 IPC ══════════════
╔═══════════════════════════════════╧═════════════════════════════╧════════════════════╗
║                          BACKEND — Rust Engine (src-tauri)                            ║
║                                                                                      ║
║   #[tauri::command] layer ───────────────────────────◀── 02-tauri-api                 ║
║   (validate đồng bộ → sync-fast │ async-heavy task: rayon + progress + cancel)         ║
║        │                                                                             ║
║        ▼                                                                             ║
║   Document (canonical state)          History (Undo/Redo) ◀── 05-undo-redo             ║
║   layers·frames·cels·palettes·        Command Pattern, delta stacks,                  ║
║   tilesets·selection·viewport         coalescing, mem budget                          ║
║        │                                                                             ║
║        ▼                                                                             ║
║   Image Pipeline ◀── 03-rust-image-engine     Tileset/Sprite/Terrain ◀── 07-tileset…  ║
║   decode→resize→quantize→dither (rayon)        grid, auto-slice, atlas, autotile       ║
║        │                                                                             ║
║        ▼                                                                             ║
║   PixelBuffer (RGBA8, canonical)              Plugin Host (WASM/JS/native)             ║
║        │                                       ◀── 08-plugin-system                    ║
║        ▼                                                                             ║
║   Persistence: bundle `.pixelforge` (project.json + working/*.png)                    ║
║   atomic write · autosave · crash recovery ◀── 10-non-functional §5                   ║
╚══════════════════════════════════════════════════════════════════════════════════════╝

  ┌────────────────────────────────────────────────────────────────────────────────┐
  │ NỀN TẢNG XUYÊN SUỐT — 01-foundation-data-models                                  │
  │ core types (Rust⇄TS) · 3 hệ toạ độ · serialization · ID · error · limits · file  │
  │ ↳ MỌI tài liệu tham chiếu về đây làm Source of Truth (INV-ARCH-1/2/3)            │
  └────────────────────────────────────────────────────────────────────────────────┘

  ┌────────────────────────────────────────────────────────────────────────────────┐
  │ CHẤT LƯỢNG XUYÊN SUỐT — 10-non-functional                                        │
  │ performance budget · testing/golden · reliability · a11y/i18n · security · CI/CD │
  └────────────────────────────────────────────────────────────────────────────────┘
```

Điểm mấu chốt của sơ đồ:

- **Ranh giới IPC (`02-tauri-api`)** là nơi hai thế giới gặp nhau. Metadata đi qua JSON; **pixel data lớn đi qua binary channel** (ArrayBuffer), không bao giờ qua JSON (INV-IPC-1).
- **`01-foundation`** nằm dưới đáy như nền móng — cả FE lẫn BE mirror cùng bộ type từ đó.
- **`08-plugin-system`** trải trên cả hai tầng: plugin host ở Rust (WASM compute), contribution UI ở frontend.
- Mọi mutation ở BE đi qua **`05-undo-redo`** (Command Pattern) trước khi chạm PixelBuffer canonical.

---

# 4. Ánh xạ: tính năng README gốc → tài liệu đặc tả

Bảng tra cứu ngược: mỗi mục chức năng trong README gốc được đặc tả chi tiết ở tài liệu nào.

| Tính năng trong README gốc | Tài liệu đặc tả chính | Tài liệu liên quan |
|-----------------------------|------------------------|--------------------|
| **Import ảnh** (PNG/JPG, drag&drop, clipboard, folder) | `03-rust-image-engine` §4 (decode) | `02-tauri-api` (`image_import*`), `01-foundation` §9 (limits) |
| **Pixel Converter** — resolution, pixel size, resize algorithm | `03-rust-image-engine` §5 (Nearest/Bilinear/Bicubic/Lanczos) | `02-tauri-api` (`image_convert_start`), `06-state-management` |
| **Color Count / Quantize** (tối đa 256, indexed mode) | `03-rust-image-engine` §6 (Median Cut/Wu/K-means) | `01-foundation` §5.2–5.3, §9 (`MAX_PALETTE_COLORS`) |
| **Dithering** (Floyd-Steinberg/Bayer/Atkinson/Sierra) | `03-rust-image-engine` §10 | `01-foundation` §5.2 (OKLab) |
| **Palette** — Extract / Merge Similar / Replace / Sort | `03-rust-image-engine` §9 (thuật toán lõi) | `02-tauri-api` (`palette_*`), `04-palette-system` *(planned: UI/ops, GPL·HEX·JSON I/O)* |
| **Background removal** | `03-rust-image-engine` §14 | `02-tauri-api` (`image_background_remove_start`) |
| **Pixel Editor tools** (Pencil, Eraser, Bucket, Picker, Line, Rectangle, Circle) | `09-ux-shortcuts` §5–6 (FSM + rasterize) | `05-undo-redo` §7 (command catalog), `03-image-pipeline` (flood-fill) |
| **Selection / Move / Flip / Rotate** | `09-ux-shortcuts` §5.6–5.9 | `01-foundation` §5.7, `05-undo-redo` §5 (GeomOp) |
| **Mirror / Symmetry** (trục, N-fold radial) | `09-ux-shortcuts` §9 (toán học) | `04-canvas-rendering` §7 (guide overlay) |
| **Phím tắt & tương tác** | `09-ux-shortcuts` §3–4, §11 (keymap remap, a11y) | `10-non-functional` §6 (a11y) |
| **Canvas / Infinite Zoom / Grid** | `04-canvas-rendering` §5 (camera), §7 (grid) | `01-foundation` §3 (coordinate), §5.8 (Viewport) |
| **Layers** (opacity, blend mode, visible, lock) | `04-canvas-rendering` §3 (compositing) | `01-foundation` §5.5, `06-state-management` §4.1 |
| **Tileset Editor** (grid 16/32/64, tile tools) | `07-tileset-spritesheet` §2–3, §6 | `01-foundation` §5.9, `05-undo-redo` §7 |
| **Sprite Sheet** (Auto Slice, Detect Bounding Box) | `07-tileset-spritesheet` §5 | `03-image-pipeline` §4.2 (bbox) |
| **Terrain / Autotile** (Wang/Blob, Godot modes) | `07-tileset-spritesheet` §7 | `08-plugin-system` §9.2 (Terrain Generator plugin) |
| **Export** (PNG / Tileset / Godot / Unity) | `06-export` *(planned)* | `02-tauri-api` (`export_*`), `07-tileset-spritesheet` §8 (metadata JSON) |
| **Undo/History** ("chỉ lưu pixel thay đổi") | `05-undo-redo` (toàn bộ) | `01-foundation` §5.11, `02-tauri-api` (`edit_*`, `stroke_*`) |
| **Save / Project format `.pixelforge`** | `01-foundation` §7 (bundle, JSON Schema) | `02-tauri-api` (`project_*`), `10-non-functional` §5 |
| **Autosave / Crash recovery** (v1.0) | `10-non-functional` §5 | `05-undo-redo` §11, `06-state-management` §4.10 |
| **State management** (Vue + Pinia) | `06-state-management` (toàn bộ) | `04-canvas-rendering` §2 (reactivity) |
| **Kiến trúc Plugin** ("mọi tính năng là plugin") | `08-plugin-system` (toàn bộ) | mọi doc (mỗi doc có §"như plugin") |
| **Animation** (Frames/Cels — tương lai v0.4) | `01-foundation` §5.6 (mô hình sẵn) | `06-state-management` §12 (tương thích) |
| **Storage tương lai (SQLite)** | `01-foundation` §10 | `10-non-functional` §10.3 |
| **Roadmap / phiên bản** | `10-non-functional` §4.5 (e2e flow theo version) | — |
| **Cây source (`src/`, `src-tauri/`)** | `03-image-engine` §15 (module Rust), `04-canvas-rendering` §1, `06-state-management` §2 | — |
| **Hiệu năng / độ tin cậy / bảo mật / đóng gói / CI-CD** | `10-non-functional` (toàn bộ) | — |

---

# 5. Quy ước đóng góp tài liệu

Bộ docs này là hợp đồng chung; giữ nó nhất quán quan trọng ngang việc giữ code nhất quán.

## 5.1 Quy tắc bất di bất dịch

1. **Foundation là Source of Truth.** Không định nghĩa lại core type, hệ toạ độ, ID, error hay invariant ở nơi khác. Khi mâu thuẫn, `00-foundation` thắng. Nếu cần thay đổi một định nghĩa lõi, sửa ở Foundation trước, rồi cập nhật các doc phụ thuộc.
2. **Không phá ba invariant kiến trúc** (INV-ARCH-1/2/3, §1.2). Mọi thiết kế mới phải chứng minh nó bảo toàn: pixel canonical ở Rust, Canvas là renderer pixel duy nhất, tính năng mô hình hoá được như plugin.
3. **Cross-reference bằng mã tài liệu**, không bằng số tên file. Viết ``xem `03-undo-history` §5``, không viết "xem file 05". Mã tài liệu ổn định kể cả khi thứ tự file thay đổi.
4. **Đăng ký tài liệu mới vào trang này.** Thêm doc ⇒ cập nhật: bảng §2.1, thứ tự đọc §2.2, sơ đồ §3, và bảng tham chiếu chéo ở đầu các doc liên quan.

## 5.2 Quy ước hình thức

- **Ngôn ngữ**: prose tiếng Việt; thuật ngữ kỹ thuật, tên type/field/command và code giữ nguyên tiếng Anh. Dùng đúng thuật ngữ chuẩn trong Glossary (xem §5.4).
- **Khối header chuẩn** ở đầu mỗi doc: `Mã tài liệu`, `Trạng thái`, `Đối tượng đọc`, `Phụ thuộc`, và một **bảng Tham chiếu chéo** liệt kê quan hệ với các doc khác.
- **Serialization** tuân §4 của Foundation: struct Rust `camelCase`; unit enum `kebab-case` (string literal union ở TS); data enum **adjacently tagged** (`tag="type", content="data"`); `Option<T>` → field optional/nullable; bytes lớn qua binary channel, mask nhỏ qua base64.
- **Type song song Rust + TypeScript**: khi định nghĩa một core type, trình bày cả khai báo Rust (canonical) lẫn mirror TS, kèm JSON shape mẫu khi cần.
- **Invariant có namespace và đánh số**: `INV-ARCH-*`, `INV-COORD-*`, `INV-BUF-*`, `INV-RENDER-*`, `INV-HIST-*`, `INV-STATE-*`, `INV-PLUG-*`, `INV-UX-*`, `INV-NFR-*`, ... Mỗi invariant nêu rõ **nơi enforce** và, nếu đo được, cách kiểm chứng (property test / golden test / fault-injection).
- **Markdown sạch**: heading phân cấp mạch lạc; code block luôn có ngôn ngữ (```rust``` / ```ts``` / ```json```); dùng bảng cho so sánh/đối chiếu và ASCII cho sơ đồ; nêu **rationale & trade-off** cho mỗi quyết định thiết kế lớn.

## 5.3 Quy tắc "mọi thứ là plugin"

Theo INV-ARCH-3, mỗi tài liệu miền nên có một mục phụ lục *"... như plugin"* chứng minh tính năng của nó cắm được qua extension point của `08-plugin-system` mà không sửa core. Plugin không được thêm biến thể vào enum lõi đóng, không tự sinh ID (phải xin `IdAllocator`), và mọi mutation đi qua `CommandRecord` để tự động vào Undo history.

## 5.4 Con trỏ tới Glossary

**Thuật ngữ lõi được định nghĩa một lần duy nhất** tại:

> **`01-foundation-data-models.md` §2 — Glossary (Thuật ngữ lõi)**

Đó là nơi chốt nghĩa chuẩn cho: **Document, Project, PixelBuffer, Layer, Frame, Cel, Palette, PaletteEntry, Color, Tile, Tileset, Selection, Viewport/Camera, Command, Id/EntityId**. Mọi tài liệu khác — và mọi identifier trong code — **phải dùng đúng các từ này với đúng nghĩa đó**; không tự đặt từ đồng nghĩa, không tái định nghĩa cục bộ. Khi cần một khái niệm mới ở tầng vực (domain), thêm nó vào Glossary Foundation trước, rồi mới dùng ở doc miền.

Ngoài Glossary, khi cần tra nhanh hãy vào các mục canonical của Foundation: hệ toạ độ (§3), serialization (§4), core types (§5), chiến lược ID (§6), định dạng file (§7), error taxonomy (§8), invariants & limits (§9).
