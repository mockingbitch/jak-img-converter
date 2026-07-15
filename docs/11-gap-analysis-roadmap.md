# PixelForge — 11: Gap Analysis, Open Questions & Roadmap tinh chỉnh

> Mã tài liệu: `11-gap-analysis-roadmap`
> Trạng thái: Draft 1.0 — tài liệu **tổng hợp** (synthesis), khép bộ đặc tả kỹ thuật.
> Đối tượng đọc: product owner, tech lead, mọi engineer (Rust/Vue-TS), QA, release manager.
> Nguồn chân lý: `00-foundation`. Mọi kiểu dữ liệu, invariant, limit trích ở đây **kế thừa** từ các domain doc; khi mâu thuẫn, doc gốc thắng.

Tài liệu này không định nghĩa thêm core type hay thuật toán. Nó làm ba việc: (1) **soi lại README gốc** và chỉ ra điểm nào từng mơ hồ/thiếu đã được bộ docs làm rõ; (2) **liệt kê câu hỏi thiết kế còn bỏ ngỏ và rủi ro kỹ thuật** kèm hướng xử lý; (3) **tinh chỉnh roadmap** 0.1→1.0 với acceptance criteria, metric đo được, phụ thuộc, và testing gate cho từng milestone.

## Bản đồ tài liệu tham chiếu

| Mã doc trong bộ | Nội dung | Dùng làm căn cứ cho |
|-----------------|----------|---------------------|
| `00-foundation` | Core types, coordinate, ID, on-disk format, error, limits | Toàn bộ gap về mô hình dữ liệu |
| `01-image-pipeline` | Decode/resize/quantize/dither/color, palette algorithms (§9) | Gap xử lý ảnh, màu |
| `02-canvas-renderer` | Canvas render, zoom/pan, compositing, backend | Gap render, "infinite zoom", blend |
| `03-undo-history` | Command Pattern, delta encoding, coalescing | Gap Undo "chỉ lưu pixel thay đổi" |
| `05-tileset-spritesheet` | Grid, auto-slice, terrain/autotile, tileset metadata | Gap tileset/sprite sheet/terrain |
| `07-plugin-system` | Manifest, sandbox, capability, versioning | Gap "mọi thứ là plugin" |
| `08-ipc-contract` | Command catalog, async task, binary channel | Gap IPC, tác vụ nặng |
| `09-state-management` | Pinia stores, reactivity, persistence | Gap state frontend |
| `09-ux-interaction` | Tools FSM, shortcuts, modifier, symmetry math | Gap tương tác/UX |
| `09-non-functional` | SLO/budget, testing, reliability, security, packaging | Gap NFR, làm nguồn metric roadmap |

Ghi chú: hai domain `04-palette-system` và `06-export` được cross-reference xuyên suốt nhưng thuật toán/hợp đồng của chúng nằm rải trong `01-image-pipeline §9` (palette ops), `05-tileset-spritesheet §8` (tileset metadata) và `08-ipc-contract §8.4/§8.7` (command). Gap analysis trích dẫn đúng doc chứa lời giải.

---

# 1. Mục đích & phạm vi

Mục tiêu:

1. **Gap Analysis** — chứng minh bộ docs đã khép các khoảng trống của README gốc: mỗi vấn đề mơ hồ/chưa rõ ánh xạ tới đúng tài liệu và quyết định giải quyết nó (§2).
2. **Open Questions & Risks** — nêu điểm thiết kế còn bỏ ngỏ và rủi ro kỹ thuật (hiệu năng WebGL, sandbox plugin, chi phí CIEDE2000, error-diffusion không song song hoá, đa cửa sổ, animation…), kèm hướng xử lý đề xuất và mức độ nghiêm trọng (§3).
3. **Roadmap tinh chỉnh** — giữ khung `0.1/0.2/0.3/0.4/1.0` của README, bổ sung **acceptance criteria**, **metric đo được** (neo vào SLO của `09-non-functional`), **dependencies**, và **định nghĩa MVP** (§4).
4. **Testing gates** cho từng milestone (§5), truy vết ngược về invariant và SLO (§6).

Ngoài phạm vi: thay đổi bất kỳ core type/thuật toán nào đã chốt; định nghĩa lại API. Tài liệu chỉ **điều phối** và **lập kế hoạch**.

---

# 2. Gap Analysis

## 2.1 Phương pháp

README gốc mô tả **tính năng và triết lý** (pixel art converter/editor, local-first, Tauri + Vue + Rust, "mọi thứ là plugin", Command-Pattern undo, export game engine) nhưng ở mức **ý tưởng**. Nó không chốt: mô hình dữ liệu, hệ toạ độ, hợp đồng IPC, thuật toán màu, chiến lược bộ nhớ, sandbox, hay ngưỡng đo. Bộ docs biến từng "ý tưởng" thành **quyết định triển khai được, có invariant kiểm chứng**.

Ký hiệu cột "Mức": **[Chưa]** = README hoàn toàn im lặng; **[Chưa rõ]** = README có nhắc nhưng không đủ để code; **[Mâu thuẫn tiềm tàng]** = README nêu hai ý dễ đá nhau, doc phải hoà giải.

## 2.2 Bảng gap theo nhóm

### A. Mô hình dữ liệu & nền tảng

| # | Vấn đề (README) | Mức | Tài liệu giải quyết | Quyết định chốt |
|---|-----------------|-----|---------------------|-----------------|
| A1 | Không có glossary/kiểu dữ liệu chuẩn cho Document/Layer/Frame/Palette/Tile | [Chưa] | `00-foundation §2, §5` | Bộ core type song song Rust+TS, `Document` runtime vs `Project` on-disk |
| A2 | Hệ toạ độ (ảnh gốc vs pixel-grid vs màn hình) không định nghĩa | [Chưa] | `00-foundation §3` | Ba không gian, gốc top-left y-down (INV-COORD-1/2), công thức quy đổi |
| A3 | Chiến lược ID cho entity | [Chưa] | `00-foundation §6` | `u32` monotonic per-Document, **không tái sử dụng**, phantom typing |
| A4 | "Lưu ở SQLite" nhưng định dạng file hiện tại? | [Mâu thuẫn tiềm tàng] | `00-foundation §7, §10` | Canonical = **thư mục bundle `.pixelforge`** (atomic per-file); SQLite là tương lai, tái dùng cùng `schemaVersion`/migration |
| A5 | Serialization giữa Rust và TS | [Chưa] | `00-foundation §4` | 7 quy ước serde⇄JSON⇄TS (camelCase, kebab enum, base64/binary cho bytes) |
| A6 | Versioning/migration project file | [Chưa] | `00-foundation §7.4` | `schemaVersion` nguyên đơn điệu, migration thuần trên `serde_json::Value`, reject-if-newer |
| A7 | Alpha straight vs premultiplied, chuẩn màu file | [Chưa rõ] | `00-foundation §3.3, §5.2` | RGBA8 straight sRGB ở storage; OKLab là working space (không lưu) |
| A8 | Giới hạn (canvas, palette, layer, memory) | [Chưa] | `00-foundation §9` | Bảng hằng số canonical + hàm `validate_*` + 20+ invariant đánh số |

### B. Xử lý ảnh & màu

| # | Vấn đề (README) | Mức | Tài liệu giải quyết | Quyết định chốt |
|---|-----------------|-----|---------------------|-----------------|
| B1 | "256 màu tối đa" nhưng quantize bằng thuật toán nào? | [Chưa rõ] | `01-image-pipeline §6` | **Wu** mặc định (deterministic, 1 lượt); MedianCut nhanh; K-means OKLab chất lượng cao |
| B2 | So màu/gộp màu "gần giống" đo bằng gì? | [Chưa] | `01 §5.2, §7` | **OKLab ΔE** mặc định; RGB (nhanh)/CIEDE2000 (chính xác) tuỳ chọn |
| B3 | Resize giữ pixel sắc nét vs anti-alias | [Chưa rõ] | `01 §5` | 4 kernel (Nearest/Bilinear/Bicubic Catmull-Rom/Lanczos-3); downscale `support = radius/scale` (INV-RESIZE-2) |
| B4 | Dither: chỉ liệt kê tên, thiếu ma trận/kernel | [Chưa rõ] | `01 §10` | Kernel chính xác FS/Atkinson/Sierra + Bayer đệ quy; serpentine; deterministic (INV-DITHER-1/2/3) |
| B5 | Trung bình màu trên byte sRGB gây sai gamma | [Mâu thuẫn tiềm tàng] | `01 §4.3, INV-PIPE-0` | Nội suy/khuếch tán trong **linear light**/OKLab, premultiply trước resample |
| B6 | Chống ảnh import khổng lồ (decode-bomb) | [Chưa] | `01 §4.1`, `09-nfr §7.3` | Guard `MAX_IMPORT_DIM/PIXELS` **trước cấp phát**, `image::Limits`, fuzz |
| B7 | Palette Extract/Merge/Replace/Sort thuật toán | [Chưa rõ] | `01 §9` | Histogram+Wu fallback; union-find ΔE cho merge; permutation+remap cho sort |
| B8 | Background removal | [Chưa] | `01 §14` | 3 chế độ: ChromaKey / AlphaThreshold / FloodFromEdges |
| B9 | "Pixel size" phóng khối 2/4/8… ảnh hưởng buffer canonical? | [Mâu thuẫn tiềm tàng] | `01 §11, §12.2` | Buffer canonical luôn ở grid resolution; `block_scale` chỉ cho export PNG (INV-ENCODE-1) |

### C. Render & tương tác canvas

| # | Vấn đề (README) | Mức | Tài liệu giải quyết | Quyết định chốt |
|---|-----------------|-----|---------------------|-----------------|
| C1 | "Infinite Zoom" theo nghĩa nào? | [Chưa rõ] | `02-canvas-renderer §5.3` | Liên tục & mượt nhưng **chặn thực tế `[0.01, 64]`** (INV-VP-1), anchor tại con trỏ |
| C2 | Backend render: Canvas2D/WebGL/OffscreenCanvas? | [Chưa] | `02 §4` | **Canvas2D baseline v0.1–v0.4**; WebGL/worker là progressive-enhancement/plugin sau `IRenderer` |
| C3 | Compositing layer + blend mode | [Chưa rõ] | `02 §3` | Composite cache 1:1 grid-res; map `BlendMode → globalCompositeOperation`; **`subtract` không native** → fallback per-pixel/GPU (§3.5) |
| C4 | Pixel data lớn để reactive trong Vue? | [Mâu thuẫn tiềm tàng] | `02 §2.3`, `09-state §3` | **Bytes ngoài reactivity** (markRaw, `pixelCache`); chỉ `revision` counter là reactive (INV-STATE-3) |
| C5 | Nearest-neighbor pixel-perfect khi phóng to | [Chưa rõ] | `02 §4.2` | `imageSmoothingEnabled=false` + `drawImage` scale (chính), CSS `pixelated` (phòng hờ) |
| C6 | Grid/checkerboard/marching-ants vẽ ở đâu | [Chưa] | `02 §6, §7` | 3 canvas chồng (bg/content/overlay); cull theo `visibleGridRect`; RAF coalescing |

### D. Undo/History

| # | Vấn đề (README) | Mức | Tài liệu giải quyết | Quyết định chốt |
|---|-----------------|-----|---------------------|-----------------|
| D1 | "Chỉ lưu pixel thay đổi" — encode delta thế nào? | [Chưa rõ] | `03-undo-history §5` | **Adaptive** Sparse↔Region theo mật độ (ngưỡng density 0.5 dẫn xuất từ 16 vs 8 byte); deflate cho region cold |
| D2 | Một stroke = bao nhiêu command? | [Chưa rõ] | `03 §3.2, §6.1` | 1 stroke = **1** command (StrokeSession + `merge`), INV-HIST-2 |
| D3 | Thao tác rẻ đặc thù (Replace Color, Flip/Rotate) | [Chưa] | `03 §5.3` | `ReplaceColorPatch` (mask+2 màu), `GeomOp` (không lưu pixel) |
| D4 | Redo sau khi rẽ nhánh | [Chưa] | `03 §9` | Linear stack + clear-redo; branching tree hoãn (plugin tương lai) |
| D5 | History sống ở FE hay Rust? | [Mâu thuẫn tiềm tàng] | `03 §3.1` | Ở **Rust** (delta chứa pixel canonical); FE giữ `HistoryView` read-only |
| D6 | Undo/redo qua restart (autosave) | [Chưa] | `03 §11` | `session.json` + `journal.jsonl` best-effort, fallback bỏ history nếu lệch (INV-HIST-10) |

### E. Tileset / Sprite Sheet / Terrain

| # | Vấn đề (README) | Mức | Tài liệu giải quyết | Quyết định chốt |
|---|-----------------|-----|---------------------|-----------------|
| E1 | Grid chỉ 16/32/64, thiếu margin/spacing của atlas thực tế | [Chưa rõ] | `05 §2` | `GridSpec` bổ sung `origin/spacing` (additive default 0, backward-compat) |
| E2 | Tile định danh theo `(col,row)` hay ID? | [Chưa] | `05 §2.3` | `TileId` ổn định là danh tính; `(col,row)` là vị trí; re-grid = rebuild |
| E3 | Seamless preview + phát hiện cạnh lệch | [Chưa] | `05 §4` | NxN + toroidal offset; seam bằng ΔE_OK cột↔cột/hàng↔hàng |
| E4 | Auto Slice / Detect Bounding Box | [Chưa rõ] | `05 §5` | Connected-components union-find; dedup hash (+dihedral); shelf packing |
| E5 | "Terrain Generator" cụ thể ra sao | [Chưa] | `05 §7` | Godot terrain modes (Cardinal4/Corner2x2/Blob8), bitmask LUT **sinh** deterministic (47 blob) |
| E6 | Metadata export cho engine đích | [Chưa] | `05 §8` | `TilesetMetadata` JSON Schema tách khỏi `project.json`; y-flip chỉ ở export |

### F. Plugin, State, IPC, UX, NFR

| # | Vấn đề (README) | Mức | Tài liệu giải quyết | Quyết định chốt |
|---|-----------------|-----|---------------------|-----------------|
| F1 | "Mọi thứ là plugin" — cơ chế nào? | [Chưa rõ] | `07-plugin-system` toàn bộ | Registry + Host API duy nhất, core **dogfood** chính API; manifest declarative + activate imperative |
| F2 | Cách ly plugin bên thứ ba | [Chưa] | `07 §5` | Web Worker (UI) + **WASM/wasmtime** (compute); capability deny-by-default; chữ ký Ed25519; native chỉ first-party |
| F3 | Plugin không phá invariant kiến trúc | [Chưa] | `07 §1.4` | INV-PLUG-1..8: mọi mutation qua `CommandRecord`, ID qua `IdAllocator`, không thêm variant core enum |
| F4 | State frontend tổ chức thế nào (Pinia) | [Chưa] | `09-state-management` | 12 store, disjoint ownership (INV-STATE-2), transaction bọc nhiều store |
| F5 | IPC command catalog & tác vụ nặng | [Chưa] | `08-ipc-contract` | 69 command (13 async `_start`), `TaskHandle`+Channel progress+cancel |
| F6 | Truyền pixel lớn qua IPC | [Mâu thuẫn tiềm tàng] | `08 §6` | Raw bytes→ArrayBuffer (hot), asset protocol+PNG (lạnh); **không** base64/JSON cho pixel |
| F7 | Error surface tới UI | [Chưa] | `00-foundation §8`, `08 §7` | `ErrorDto{code,kind,retryable}`; FE dùng `code`, **không parse** `message` |
| F8 | Phím tắt, modifier, cross-platform | [Chưa rõ] | `09-ux §3, §4` | Bảng phím đầy đủ remappable; `mod`=Cmd/Ctrl; precedence modifier khi xung đột |
| F9 | Mirror/Symmetry toán học | [Chưa] | `09-ux §9` | Công thức mirror involution + N-fold radial/dihedral; toàn orbit vào 1 Command (INV-SYM-3) |
| F10 | Performance/reliability/security có ngưỡng? | [Chưa] | `09-non-functional` | Master budget SLO đo được, testing gate, atomic write, sandbox, packaging |

## 2.3 Những phát biểu README được "định lượng hoá"

README dùng ngôn ngữ định tính; bộ docs neo chúng vào con số/đảm bảo kiểm chứng:

| Phát biểu README (định tính) | Định lượng hoá (doc) |
|------------------------------|----------------------|
| "Nhanh, mượt" | 60 fps pan/zoom, input latency p95 ≤ 16 ms, convert 2 MPix ≤ 220 ms (`09-nfr §2`) |
| "Không lưu toàn bộ ảnh khi undo" | Command ≤ `f(vùng thay đổi)` không `f(canvas)`; history ≤ 256 MB (INV-HIST-6, `HISTORY_MEM_BUDGET`) |
| "Local-first, an toàn" | Atomic write (temp+fsync+rename), autosave 60s, recovery ≥ 99%, capability least-privilege (`09-nfr §5, §7`) |
| "Màu chuẩn pixel art" | OKLab working space, quantize Wu, ΔE_OK; golden image test perceptual/exact (`01`, `09-nfr §4.3`) |
| "Zoom vô hạn" | Liên tục, anchor con trỏ, chặn `[0.01, 64]` để không phí fill-rate |
| "Mọi thứ là plugin" | Core dogfood registry; 10 nhóm tính năng cài qua extension point (`07 §8`) |

**Kết luận Gap Analysis**: không còn khoảng trống chặn triển khai ở tầng thiết kế. Các điểm còn lại là **quyết định vận hành/sản phẩm** hoặc **rủi ro cần đo thực nghiệm** — chuyển sang §3.

---

# 3. Open Questions & Risks

## 3.1 Ma trận rủi ro

Impact: 🔴 cao (chặn trải nghiệm cốt lõi / bảo mật), 🟠 trung, 🟡 thấp. Likelihood: H/M/L. "Gate" = milestone phải giải quyết trước khi đóng.

| ID | Rủi ro / câu hỏi | Impact | Likelihood | Gate |
|----|------------------|--------|-----------|------|
| R1 | Hiệu năng render Canvas2D không đạt 60 fps trên WebKitGTK với canvas lớn | 🔴 | M | v0.1 |
| R2 | Sandbox plugin (WASM AOT vs macOS Hardened Runtime / native RCE) | 🔴 | M | v0.3 |
| R3 | Error-diffusion dither không song song hoá được → nghẽn batch | 🟠 | M | v0.4 |
| R4 | Chi phí CIEDE2000 / độ chính xác vs OKLab | 🟡 | L | v0.2 |
| R5 | Golden image test không ổn định giữa OS cho thuật toán float (Lanczos, k-means) | 🟠 | H | v0.1 |
| R6 | OffscreenCanvas / SharedArrayBuffer không khả dụng đồng nhất trên WebView | 🟠 | M | v0.4 |
| R7 | Re-grid tileset làm dangling terrain assignment / TileId | 🟠 | M | v0.3 |
| R8 | Convert re-run ghi đè chỉnh sửa thủ công (UX mất dữ liệu) | 🟠 | M | v0.2 |
| R9 | Divergence preview FE ↔ commit Rust (INV-RASTER-1) | 🟠 | M | v0.1 |
| R10 | Bộ nhớ: 512 layer × canvas lớn vượt soft cap | 🟠 | L | v0.2 |
| R11 | Indexed color mode + remap index qua mọi palette op chưa phủ hết | 🟠 | M | v0.2 |
| R12 | Đa cửa sổ / đồng bộ document (`document:changed`) — có trong phạm vi? | 🟡 | M | v1.0 |
| R13 | Animation model (v0.4): timeline, onion skin, playback chưa đặc tả UI | 🟠 | H | v0.4 |
| R14 | AI plugin: kích thước model, license, khả dụng GPU EP đa nền tảng | 🟠 | M | v0.3 |
| R15 | Binary channel throughput 1.5 GB/s chưa kiểm chứng thực địa | 🟡 | M | v0.1 |
| R16 | Auto-update signing/notarization pipeline phức tạp | 🟠 | M | v1.0 |
| R17 | A11y của canvas pixel (không DOM) — giới hạn bản chất | 🟡 | H | v1.0 |
| R18 | Cloud sync/collab (UUID, merge) — có định hướng nhưng chưa lộ trình | 🟡 | L | sau v1.0 |
| R19 | Tile dedup hash collision gộp sai ảnh | 🟡 | L | v0.3 |
| R20 | WebP import (feature-flag crate `image`) | 🟡 | L | v0.2 |

## 3.2 Chi tiết rủi ro kỹ thuật + hướng xử lý

**R1 — Hiệu năng Canvas2D trên WebKitGTK.** Rủi ro lớn nhất: Linux WebKitGTK compositor yếu hơn Chromium; canvas 4096² + nhiều layer có thể rớt frame.
Hướng xử lý: (a) composite cache 1:1 grid-res tách khỏi zoom/pan (`02 §3.4`); (b) tile cache + viewport culling khi `docPixels > TILE_CACHE_THRESHOLD`; (c) mọi công việc > 8 ms rời main thread (INV-NFR-PERF-1); (d) đặt `IRenderer` để lắp WebGL2 backend nếu 2D không đạt; (e) **gate v0.1** đo NFR-PERF-6/7 trên REF-LNX, nếu fail → bật WebGL2 sớm hơn kế hoạch. Fallback cuối: giảm `MAX_CANVAS_DIM` khuyến nghị cho Linux xuống 2048 với cảnh báo.

**R2 — Sandbox plugin.** Native cdylib = RCE full; WASM JIT (Cranelift) cần entitlement `allow-jit` phá Hardened Runtime macOS.
Hướng xử lý: (a) chuẩn compute = **WASM AOT precompiled** qua wasmtime → không cần JIT entitlement (`09-nfr §8.2`); (b) native chỉ `TrustTier::FirstParty` đã ký + cờ developer (`07 §5.2, §11.3`); (c) capability deny-by-default, fuel/epoch/memory limit; (d) chữ ký Ed25519 bắt buộc cho Verified. **Gate v0.3**: test integration chứng minh WASM không có ambient fs/net (NFR-SEC-3) và AOT chạy dưới Hardened Runtime.

**R3 — Error-diffusion không song song hoá.** FS/Atkinson/Sierra phụ thuộc pixel trước → serial theo hàng.
Hướng xử lý: giữ **serial cho một ảnh** (đủ nhanh: dither ≤ 12–30 ms trong budget T2/T3), **song song theo ảnh** trong batch (`01 §13.3`). Không dùng block-parallel diffusion (artefact đường ghép). Bayer (ordered) song song hoàn toàn — gợi ý cho animation để tránh nhấp nháy frame. **Gate v0.4**: batch N ảnh scale gần tuyến tính theo số core.

**R4 — CIEDE2000.** Đắt (nhiều lượng giác), lợi ích biên so OKLab cho khoảng cách nhỏ.
Hướng xử lý: **OKLab mặc định**; CIEDE2000 chỉ opt-in cho "palette matching khó"/batch chất lượng cao (`01 §7.3`). Đóng sau `trait ColorDistance` nên thêm/bỏ không phá pipeline. Mức thấp — không gate.

**R5 — Golden image không ổn định (float).** `f32` cbrt/sinc có thể lệch bit giữa CPU/OS/phiên bản Rust.
Hướng xử lý: **hai chế độ so khớp** (`09-nfr §4.3`): `exact` (blake3) cho thuật toán nguyên/deterministic (Nearest, Bayer, FS seed cố định, indexed quantize); `perceptual` (ΔE_OK mean/max tolerance) cho Lanczos/Bicubic/k-means. Seed cố định bắt buộc (INV-DITHER-2, `01 §6.4`). **Gate v0.1**: golden suite xanh trên cả REF-MAC/REF-LNX.

**R6 — OffscreenCanvas/SharedArrayBuffer.** WebKitGTK cũ có thể thiếu; SAB cần COOP/COEP.
Hướng xử lý: feature-detect (`02 §4.3`), mặc định **tắt** ở v0.1; worker compositing là tuỳ chọn v0.4. Transfer `ArrayBuffer` (không SAB) làm đường mặc định khi bật. Không chặn phát hành.

**R7 — Re-grid dangling terrain/TileId.** Đổi `tileWidth/Height` cấp TileId mới, assignment cũ trỏ hỏng.
Hướng xử lý: `SetGrid` lưu snapshot before/after; terrain assignment trỏ TileId mất hiệu lực → **lỗi mềm** yêu cầu gán lại, không crash (`05 §2.3`); `validate_document` phát hiện dangling (INV-TERRAIN-3). Đổi chỉ `origin/spacing` giữ TileId. **Gate v0.3**.

**R8 — Re-run convert ghi đè chỉnh sửa.** User convert lại sau khi đã vẽ tay.
Hướng xử lý: `original/` giữ ảnh gốc bất biến (re-convert được); re-convert tạo `ReplaceDocumentCommand` **undoable** (`03 §7.1`); UI cảnh báo mất chỉnh sửa thủ công + đề xuất convert vào layer mới. **Gate v0.2** (UX flow).

**R9 — Divergence preview/commit.** FE vẽ preview overlay, Rust re-rasterize → có thể "pop".
Hướng xử lý: **thuật toán rasterize dùng chung** là hợp đồng (INV-RASTER-1, `09-ux §6`); property test `raster_ts(params) == raster_rust(params)`. Commit ghi đè preview khi khác. **Gate v0.1**.

**R10 — Bộ nhớ nhiều layer.** 512 layer × 16 MPix vượt 1 GB.
Hướng xử lý: `DOCUMENT_MEM_SOFT_CAP` cảnh báo mềm; `MAX_TOTAL_PIXELS` chặn per-buffer; giải phóng raster của layer ẩn lâu (`02 §8.3`); kiểm tra budget trước cấp phát. **Gate v0.2**.

**R11 — Indexed mode remap.** Sort/Merge/Remove entry phải remap index mọi cel (INV-PAL-2).
Hướng xử lý: ops đụng index đóng gói `CompositeCommand{Reorder+RemapIndices}` (`03 §7.1`); FE `rehydrate` sau sort indexed (`09-state §4.4`). **Gate v0.2**: property test round-trip index sau mọi palette op.

**R14 — AI plugin đa nền tảng.** GPU EP (CUDA/CoreML/DirectML) không đồng nhất; model lớn.
Hướng xử lý: inference qua host `infer` (native `ort`) chọn EP theo capability `gpu`, fallback CPU; `local` mặc định (không network), `remote` chỉ khi có `network` capability + consent (`07 §9.1`). Model tải theo capability `model` từ thư mục plugin. **Gate v0.3** cho ví dụ AI Upscale.

## 3.3 Open design questions (chưa chốt — cần quyết định sản phẩm)

| ID | Câu hỏi | Đề xuất mặc định (để tiến) | Cần chốt trước |
|----|---------|----------------------------|----------------|
| Q1 | Selection có undoable không? | Có (`SetSelectionCommand`), tắt được qua config | v0.2 |
| Q2 | Đa cửa sổ/đa document đồng thời? | v1.0: một document/cửa sổ; event `document:changed` đã dự phòng đa cửa sổ | v1.0 |
| Q3 | Animation UI (timeline/onion skin/playback/export GIF) | Đặc tả riêng trước v0.4; data model Frame/Cel đã sẵn | v0.4 (đầu) |
| Q4 | `checkerMode` screen-space vs grid-aligned | Mặc định screen-space, cho cấu hình | v0.1 |
| Q5 | Redo branching (history tree) | Hoãn; plugin "History Graph" sau v1.0 | sau v1.0 |
| Q6 | Cloud sync/collab (UUID, merge) | Ngoài lộ trình 1.0; kiến trúc ID/schema đã để cửa | sau v1.0 |
| Q7 | Plugin marketplace/CDN | v1.0 chỉ install cục bộ + chữ ký; marketplace sau | v1.0 |
| Q8 | Telemetry endpoint & chính sách dữ liệu | Opt-in tắt mặc định; anonymous aggregate | v1.0 |
| Q9 | Số blob-tile chuẩn (47 vs 48/54) | Chốt **47**; plugin khai báo thêm | v0.3 |
| Q10 | WebP/GIF import-export | WebP import feature-flag; GIF export cân nhắc ở animation | v0.2/v0.4 |

---

# 4. Roadmap tinh chỉnh

Giữ nguyên khung version của README (`0.1 → 0.2 → 0.3 → 0.4 → 1.0`). Mỗi version bổ sung: **Scope**, **Dependencies**, **Acceptance Criteria** (điều kiện chấp nhận, kiểm được), **Metrics** (neo vào SLO `09-nfr`), **Testing gate**. Tất cả tôn trọng INV-ARCH-1/2/3 xuyên suốt.

## 4.0 Định nghĩa MVP

**MVP = v0.1**, "vertical slice" chạy trọn vòng giá trị cốt lõi của sản phẩm:

> Import một ảnh PNG/JPG → Convert sang pixel art (chọn resolution, color count, dithering, palette) → chỉnh sửa cơ bản (vẽ/tô/chọn/layer) với Undo/Redo → Export ra PNG/Tileset/Godot/Unity, và lưu/mở project `.pixelforge`.

MVP **phải** có: mô hình dữ liệu nền tảng, IPC contract v1.0, engine ảnh (resize/quantize/dither), renderer Canvas2D, undo delta, palette cơ bản, layer cơ bản, export 4 target, persistence bundle. MVP **chưa cần**: tileset editor, terrain, sprite auto-slice, plugin bên thứ ba, animation, autosave/crash-recovery, auto-update.

Lý do chọn ranh giới này: chứng minh **kiến trúc đầu-cuối đúng** (pixel canonical ở Rust, Canvas renderer duy nhất, mọi mutation qua Command) trên một luồng thật, sớm phát hiện R1/R5/R9/R15 — các rủi ro nền tảng — trước khi mở rộng bề mặt tính năng.

## 4.1 Nguyên tắc release & Definition of Done chung

Áp cho **mọi** version (bổ sung tiêu chí riêng của version):

1. **Invariant coverage**: mọi `INV-*` liên quan tính năng của version có ≥ 1 test grep-able (NFR-TEST-1).
2. **Error contract**: mọi command mới trả `Result<T, PfError>`; `code`/`kind` có test ổn định (NFR-TEST-2) và key i18n `error.<code>` cho `en`+`vi` (NFR-I18N-2).
3. **No main-thread stall**: không công việc > 8 ms trên WebView (INV-NFR-PERF-1).
4. **Undoable**: mọi mutation document-data đi qua `CommandRecord`, round-trip bit-perfect (INV-HIST-1/INV-CMD-1).
5. **CI xanh**: toàn bộ `hard` gate của `09-nfr §9.2` áp dụng cho tính năng version đó.
6. **Cross-platform**: build + e2e xanh trên REF-MAC và REF-LNX.
7. **Docs traceability**: tính năng ánh xạ về đúng domain doc (không "chọc thủng" core cho tính năng đặc thù — INV-ARCH-3).

## 4.2 Chi tiết từng version

### v0.1 — MVP: Import → Convert → Edit → Export

**Scope**
- Foundation data model đầy đủ (`00-foundation`): types, coordinate, ID, bundle `.pixelforge`, error, limits.
- IPC contract v1.0 (`08`): command đồng bộ + async `_start` + Channel + cancel + binary snapshot.
- Image engine (`01`): decode PNG/JPG; resize 4 kernel; quantize Wu/MedianCut/K-means; dither None/FS/Bayer/Atkinson/Sierra; palette auto-detect/custom/import/lock; convert preview + full.
- Renderer Canvas2D (`02`): zoom/pan/grid/checkerboard, nearest, dirty-rect, 3-canvas stack.
- Tools (`09-ux`): Pencil, Eraser, Bucket, Picker, Line, Rectangle, Ellipse, Marquee (rect), Move; brush size/shape; pixel-perfect.
- Undo/Redo (`03`): delta adaptive, stroke session, coalescing, mem budget.
- Palette panel: extract/replace/merge/sort (`01 §9`).
- Layers: add/remove/reorder/opacity/blend/visible/lock.
- Export (`08 §8.7`, `05 §8`): Single PNG, Tileset PNG+metadata, Godot, Unity.
- Project save/open bundle atomic.
- State: 12 store khung, reactivity an toàn (`09-state`).
- Plugin **nội bộ** dogfooding (core tool/exporter là builtin plugin — `07 §8`); **chưa** mở plugin bên thứ ba.

**Dependencies**: `00` → tất cả; `08` → mọi UI action; `03` → mọi mutation; `01` → convert/palette; `02` → editing.

**Acceptance Criteria**

| AC | Điều kiện chấp nhận |
|----|---------------------|
| AC-0.1-1 | Import PNG 24-bit + JPG (không alpha→a=255); ảnh > `MAX_IMPORT_DIM` bị từ chối với `decode-too-large` |
| AC-0.1-2 | Convert 1920×1080 → 256×144, 16 màu, Floyd-Steinberg cho ra buffer đúng kích thước; preview thấp-res hiển thị < 100 ms |
| AC-0.1-3 | Vẽ Pencil một nét kéo → **một** undo step; Ctrl+Z khôi phục bit-perfect |
| AC-0.1-4 | Zoom 100%→800% quanh con trỏ giữ đúng cell dưới con trỏ; grid ẩn khi `< GRID_PIXEL_MIN_ZOOM_DEV` |
| AC-0.1-5 | Export Godot sinh `tileset.png` + `tileset.json` hợp JSON Schema `05 §8.2`; y-flip (nếu cần) chỉ ở export |
| AC-0.1-6 | Save→kill process giữa write→reopen: bundle nguyên vẹn (không hỏng, không file rác) |
| AC-0.1-7 | Palette auto-detect ≤ 256 entry; Sort ở indexed mode remap index đúng (pixel không đổi màu hiển thị) |
| AC-0.1-8 | Mọi lỗi hiển thị theo `code` (i18n vi/en), không lộ `message` thô |

**Metrics** (SLO `09-nfr §2`)

| Metric | Ngưỡng (REF-MAC/REF-LNX) | ID |
|--------|--------------------------|-----|
| Convert 2 MPix → 256×144 | p95 ≤ 220/320 ms | NFR-PERF-4 |
| Pan/zoom | ≥ 60 fps (frame p95 ≤ 16.6 ms) | NFR-PERF-6 |
| Brush input latency | p95 ≤ 16/25 ms | NFR-PERF-7 |
| Cold start → interactive | p95 ≤ 2000/2500 ms | NFR-PERF-1 |
| History memory | ≤ 256 MB | NFR-MEM-4 |
| project.json write atomicity | 100% zero-corruption | NFR-REL-3 |

**Testing gate v0.1**
- Rust: unit + integration mọi command; coverage line ≥ 80% core; invariant-cov cho INV-COORD/BUF/LAYER/DOC/ID/CMD/PIPE/RESIZE/QUANT/DITHER/FS.
- **Golden image** suite (Nearest/Bayer/FS = exact; Lanczos/Bicubic/k-means = perceptual) xanh cả hai OS (giải R5).
- **Property test** `raster_ts == raster_rust` cho line/rect/ellipse/freehand (giải R9, INV-RASTER-1).
- Frontend Vitest: coordinate math, serialization mirror, store round-trip; contract-fixtures không drift.
- e2e (tauri-driver, mac+linux): flow Import→Convert→Export, Draw+Undo/Redo, Zoom/Pan/Grid, boot probe.
- Fault-injection: atomic write kill-point (NFR-REL-3).
- bench-smoke: NFR-PERF-4 vs baseline (giải R1 sớm); IPC binary throughput probe (giải R15).

### v0.2 — Editing depth + Tileset Editor

**Scope**
- Tileset Editor (`05 §2, §3, §4, §6`): `GridSpec` (origin/spacing), tile tools (duplicate/delete/rename/flip/rotate/move), seamless preview + seam detection.
- Selection đầy đủ (`09-ux §5.6-5.7`): Lasso, Magic Wand, set-ops (add/subtract/intersect).
- Transform: Flip/Rotate (cel + selection), Crop.
- Symmetry/Mirror (`09-ux §9`), Snap-to-grid.
- Background removal (`01 §14`): 3 chế độ.
- Palette I/O: import/export GPL/HEX/JSON (`08 §8.4`); CIEDE2000 metric opt-in (giải R4).
- Indexed color mode hoàn chỉnh + remap (giải R11).
- Brush shapes/sizes hoàn chỉnh, pixel-perfect.

**Dependencies**: v0.1; `05` (tileset) phụ thuộc `00 §5.9`; indexed mode phụ thuộc `01 §6.6`/`03 §7`.

**Acceptance Criteria**

| AC | Điều kiện |
|----|-----------|
| AC-0.2-1 | Tạo tileset từ layer với `origin/spacing`; `columns/rows` khớp `GridSpec::columns/rows` (INV-TILE-2') |
| AC-0.2-2 | Flip/Rotate cel undoable **không lưu pixel** (`GeomOp`, mem_size hằng số) |
| AC-0.2-3 | Seamless preview 3×3 + báo hotspot cạnh lệch khi ΔE_OK > ngưỡng |
| AC-0.2-4 | Magic Wand chọn theo màu tolerance; set-op `Mod`/`Mod+Alt` đúng add/subtract |
| AC-0.2-5 | Background removal FloodFromEdges không đục thủng subject cùng màu nền |
| AC-0.2-6 | Sort/Merge/Remove entry ở indexed mode → round-trip index bit-perfect (property test) |
| AC-0.2-7 | Re-run convert cảnh báo mất chỉnh sửa; undoable (giải R8) |
| AC-0.2-8 | Symmetry radial N-fold: toàn orbit vào 1 Command; mirror là involution |

**Metrics**: giữ v0.1; thêm — seam report O(w+h) ≤ 5 ms; magic-wand 1 MPix ≤ 50 ms; memory nhiều layer dưới `DOCUMENT_MEM_SOFT_CAP` (NFR-MEM-3, giải R10).

**Testing gate v0.2**
- Invariant-cov thêm INV-TILE-1/2', INV-PAL-1/2, INV-SYM-1/2/3, INV-SEAM-1.
- Property test: indexed remap round-trip; `GeomOp.inverse` round-trip.
- Golden: background removal, flip/rotate.
- e2e: tileset flow, selection set-ops, symmetry draw, indexed convert.

### v0.3 — Sprite Sheet + Terrain + Plugin ecosystem

**Scope**
- Auto Slice / Sprite Sheet (`05 §5`): connected-components, detect bounding box, reading-order, dedup hash (+dihedral, memcmp verify — giải R19), shelf atlas packing, manual/grid slice.
- Terrain Generator / Autotile (`05 §7`): Cardinal4/Corner2x2/Blob8, bitmask LUT sinh deterministic, `TerrainSet`/assignment; chốt 47 blob (Q9); re-grid dangling handling (giải R7).
- **Plugin bên thứ ba** (`07`): manifest + JSON Schema, lifecycle FSM, Web Worker + WASM (AOT) sandbox, capability deny-by-default, chữ ký Ed25519, resource limit/watchdog.
- Plugin mẫu: AI Upscale (compute WASM + host `infer`), Terrain Generator (giải R2, R14).
- Folder import batch (`08 §8.3.1`).
- WebGL2 renderer backend qua `IRenderer` (tuỳ chọn, kích hoạt nếu R1 đòi hỏi).

**Dependencies**: v0.2; plugin phụ thuộc `08` (command `plugin_*`), `03` (mọi plugin op qua `CommandRecord`), `00 §6` (allocId).

**Acceptance Criteria**

| AC | Điều kiện |
|----|-----------|
| AC-0.3-1 | Auto Slice ảnh nhiều sprite → regions đúng reading order; dedup gộp tile trùng, verify memcmp trước gộp |
| AC-0.3-2 | Atlas packing ≤ `MAX_ATLAS_DIM`; extrude chống bleed |
| AC-0.3-3 | Autotile map paint → tile đúng theo LUT Blob8 (build_blob_lut deterministic, 47 entry) |
| AC-0.3-4 | Plugin manifest sai schema → `plugin-manifest-invalid`; apiVersion ngoài range → không activate |
| AC-0.3-5 | Plugin WASM **không** truy cập fs/net khi thiếu capability (NFR-SEC-3); vượt fuel/epoch → `plugin-timeout` không sập host |
| AC-0.3-6 | Plugin native third-party bị từ chối (`plugin-native-forbidden`); AOT WASM chạy dưới Hardened Runtime macOS |
| AC-0.3-7 | AI Upscale local mặc định (không gửi mạng); remote chỉ khi có `network` cap + consent |
| AC-0.3-8 | Mọi thao tác plugin vào Undo history mà không mở rộng bề mặt IPC/core enum (INV-PLUG-1/3) |

**Metrics**: auto-slice 4 MPix ≤ 300 ms; plugin activate ≤ `PLUGIN_ACTIVATE_TIMEOUT_MS` (5 s); sandbox overhead compute < 15% so native.

**Testing gate v0.3**
- Invariant-cov thêm INV-TS-ID, INV-SLICE, INV-PACK, INV-TERRAIN, INV-DEDUP, INV-PLUG-1..8.
- Integration: plugin sandbox (no ambient fs/net), signature verify, capability guard, watchdog timeout.
- Fuzz: auto-slice trên ảnh nhiễu (guard `MAX_SLICE_COMPONENTS`).
- e2e: sprite sheet flow, terrain paint, cài+chạy plugin mẫu.

### v0.4 — Animation + Batch

**Scope**
- Animation (data model Frame/Cel đã sẵn `00 §5.6`): timeline UI, onion skin, playback, per-frame duration; đặc tả UI animation riêng **trước** sprint (giải R13/Q3).
- Batch convert/export (`08` folder-import/batch-export): song song theo ảnh (giải R3).
- Animation export: spritesheet nhiều frame (+ metadata frame); GIF cân nhắc (Q10).
- OffscreenCanvas + Worker compositing tuỳ chọn (feature-detect, giải R6).
- Bayer dither khuyến nghị cho animation (ổn định frame, song song).

**Dependencies**: v0.3; batch phụ thuộc task scheduler `08 §5` + `01 §13.3`; animation phụ thuộc Frame/Cel + renderer.

**Acceptance Criteria**

| AC | Điều kiện |
|----|-----------|
| AC-0.4-1 | Thêm/xoá/đổi thứ tự frame undoable; playback đúng `durationMs` |
| AC-0.4-2 | Onion skin hiển thị frame trước/sau bán trong suốt trên overlay (không đụng composite) |
| AC-0.4-3 | Batch export N ảnh → M target: tiến độ qua Channel, cancel được; không commit một phần khi hủy (INV-ASYNC-3) |
| AC-0.4-4 | Batch convert scale gần tuyến tính theo số core (song song theo ảnh) |
| AC-0.4-5 | Animation export spritesheet: frame layout + metadata đúng; y-down giữ trong core, flip chỉ ở export |
| AC-0.4-6 | OffscreenCanvas bật khi khả dụng, tắt an toàn khi thiếu (không lỗi trên WebKitGTK cũ) |

**Metrics**: playback giữ 60 fps ở canvas ≤ 512²; batch 50 ảnh T2 hoàn tất với CPU utilization ≥ 70% (đa core); memory không leak qua 200 chu kỳ (NFR-MEM-5).

**Testing gate v0.4**
- Invariant-cov thêm invariant animation (frame/cel), INV-ASYNC-1..4 cho batch.
- e2e: tạo animation, playback, batch export + cancel.
- bench: batch scaling, dither song song (giải R3).

### v1.0 — Reliability + Distribution + Polish

**Scope**
- Autosave + crash recovery (`03 §11`, `09-nfr §5`): interval 60s idle-debounced, `session.lock`, recovery dialog.
- Auto-update ký số (`09-nfr §7.5, §8.3`): manifest ký, verify trước cài, staged (giải R16).
- Packaging: macOS universal notarized, Linux AppImage/.deb/Flatpak (`09-nfr §8`).
- Telemetry opt-in (tắt mặc định, anonymous) (Q8).
- i18n vi/en đầy đủ, a11y AA + keyboard-cursor mode (giải R17 ở mức bù).
- Recent projects, session restore, đa cửa sổ nếu chốt Q2.
- Toàn bộ `hard` NFR gate xanh; plugin install cục bộ + chữ ký (marketplace sau — Q7).

**Dependencies**: v0.4; recovery tái dùng `ProjectFile` serialization; packaging phụ thuộc CI/CD matrix.

**Acceptance Criteria**

| AC | Điều kiện |
|----|-----------|
| AC-1.0-1 | Kill app khi đang edit → mở lại → recovery dialog khôi phục ≤ 60s công việc (NFR-REL-2 ≥ 99%) |
| AC-1.0-2 | Autosave chỉ khi dirty & idle ≥ 2s; ghi recovery dir, không đụng bundle chính |
| AC-1.0-3 | Auto-update từ chối artifact không ký; update staged, user xác nhận (không silent) |
| AC-1.0-4 | macOS artifact pass `spctl`/`codesign --verify`; Linux AppImage/.deb/Flatpak chạy được |
| AC-1.0-5 | Telemetry tắt mặc định; bật chỉ sau consent; có "Delete my data" |
| AC-1.0-6 | 100% chuỗi UI qua i18n (lint gate); mọi `error.<code>` có vi+en |
| AC-1.0-7 | 100% core action reachable bằng bàn phím; axe-core không violation serious/critical |
| AC-1.0-8 | Mọi `hard` gate `09-nfr §9.2` xanh trên cả hai OS |

**Metrics**: recovery success ≥ 99% (fault-injection); full CI matrix ≤ 25 min (NFR-BUILD-1); tất cả PERF/MEM/REL/SEC hard gate đạt.

**Testing gate v1.0**
- Fault-injection mở rộng: crash tại mọi kill-point, đa phiên; recovery success đo.
- Release gate: sign/notarize verify mọi target (NFR-BUILD-2).
- a11y suite đầy đủ (NFR-A11Y-1/2), i18n parity (NFR-I18N-1/2/3).
- Security: capability audit, `cargo audit`/`cargo deny`, fuzz corpus hồi quy.
- Soak test: 200 chu kỳ open/edit/undo/close (NFR-MEM-5).

## 4.3 Bảng phụ thuộc tổng (build order)

```
00-foundation ─┬─▶ 08-ipc-contract ─┬─▶ 09-state-management ─┬─▶ UI (Vue)
               │                     │                        │
               ├─▶ 01-image-pipeline ─▶ (convert/palette) ────┤
               ├─▶ 03-undo-history ───▶ (mọi mutation) ───────┤
               ├─▶ 02-canvas-renderer ▶ (editing/render) ─────┤
               │                                              │
   v0.2 ─────▶ 05-tileset-spritesheet (grid/tile) ────────────┤
   v0.3 ─────▶ 05 (auto-slice/terrain) + 07-plugin-system ────┤
   v0.4 ─────▶ animation (00 §5.6) + batch (08 §5) ───────────┤
   v1.0 ─────▶ 09-non-functional (reliability/packaging) enforce toàn bộ
```

Quy tắc: **không** version nào phụ thuộc ngược lên version sau. Foundation + IPC + Undo + Renderer + Image là "hạ tầng" phải xong ở v0.1; các version sau chỉ **mở rộng bề mặt tính năng** qua extension point/command mới (giữ INV-ARCH-3, INV-NAME-1: chỉ thêm optional trong cùng MINOR).

## 4.4 Nguyên tắc thứ tự triển khai trong mỗi version

1. **Rust core trước** (types/command/thuật toán + unit/golden) → **IPC command** → **store** → **UI/interaction**. Tránh UI chạy trước hợp đồng.
2. Tính năng đụng pixel canonical **luôn** gắn `CommandRecord` + test round-trip **trước** khi nối UI.
3. Rủi ro nền tảng (R1/R5/R9/R15) đo **ngay v0.1**; rủi ro sandbox (R2) đo **đầu v0.3**.

---

# 5. Testing gates tổng hợp per milestone

Bảng cộng dồn — gate của version sau **bao gồm** version trước (regression). "Bắt buộc" = chặn đóng milestone.

| Gate | v0.1 | v0.2 | v0.3 | v0.4 | v1.0 |
|------|:----:|:----:|:----:|:----:|:----:|
| Rust unit + integration, coverage ≥ 80% core | ✅ | ✅ | ✅ | ✅ | ✅ |
| Invariant coverage (INV-* của version) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Golden image (exact + perceptual, 2 OS) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Property test raster FE==Rust | ✅ | ✅ | ✅ | ✅ | ✅ |
| Frontend Vitest + contract fixtures | ✅ | ✅ | ✅ | ✅ | ✅ |
| e2e (tauri-driver, mac+linux) flows version | ✅ | ✅ | ✅ | ✅ | ✅ |
| Fault-injection atomic write | ✅ | ✅ | ✅ | ✅ | ✅ |
| bench-smoke vs baseline (PERF-4/6/7) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Indexed remap round-trip |  | ✅ | ✅ | ✅ | ✅ |
| Memory soft-cap enforcement (MEM-3) |  | ✅ | ✅ | ✅ | ✅ |
| Plugin sandbox (no ambient fs/net, watchdog) |  |  | ✅ | ✅ | ✅ |
| Signature verify + capability audit |  |  | ✅ | ✅ | ✅ |
| Fuzz decode + auto-slice corpus |  |  | ✅ | ✅ | ✅ |
| Batch async cancel / no partial commit |  |  |  | ✅ | ✅ |
| Memory leak soak (MEM-5, 200 cycles) |  |  |  | ✅ | ✅ |
| Crash recovery ≥ 99% (fault-injection) |  |  |  |  | ✅ |
| Sign/notarize verify mọi target |  |  |  |  | ✅ |
| a11y AA (axe) + i18n parity |  |  |  |  | ✅ |
| Toàn bộ hard NFR gate `09-nfr §9.2` |  |  |  |  | ✅ |

**Cổng "perf regression"** (mọi version): PERF-4/5 (convert) và PERF-6/7 (render/input) so `bench-baseline.json`; chậm > 10% → fail (hard). Đây là lá chắn chính chống thoái hoá hiệu năng khi bề mặt tính năng lớn dần.

---

# 6. Traceability

## 6.1 Rủi ro → milestone giải quyết → bằng chứng test

| Rủi ro | Giải ở | Bằng chứng (gate) |
|--------|--------|-------------------|
| R1 render 2D | v0.1 | bench-smoke PERF-6/7 REF-LNX; tile cache/cull test |
| R2 sandbox plugin | v0.3 | integration NFR-SEC-3; AOT dưới Hardened Runtime |
| R3 dither song song | v0.4 | bench batch scaling |
| R5 golden float | v0.1 | golden perceptual 2 OS |
| R7 re-grid dangling | v0.3 | validate_document dangling test |
| R8 re-run convert | v0.2 | e2e cảnh báo + undoable |
| R9 preview divergence | v0.1 | property raster FE==Rust |
| R11 indexed remap | v0.2 | round-trip property test |
| R14 AI đa nền tảng | v0.3 | AI Upscale e2e local/remote |
| R15 IPC throughput | v0.1 | IPC binary probe |
| R16 update signing | v1.0 | release gate verify |
| R17 a11y canvas | v1.0 | keyboard-cursor + axe |
| R19 dedup collision | v0.3 | memcmp-before-merge test |

## 6.2 MVP → invariant nền tảng phải xanh ở v0.1

`INV-ARCH-1/2/3`, `INV-COORD-1/2`, `INV-BUF-1/2`, `INV-DOC-1/2/3`, `INV-ID-1..4`, `INV-CMD-1/2` (=INV-HIST-1/5), `INV-PIPE-0/1/2`, `INV-RESIZE-1/2/3`, `INV-QUANT-1/2/3`, `INV-DITHER-1/2/3`, `INV-FS-1/2`, `INV-VP-1`, `INV-RASTER-1`, `INV-STATE-1..8`, `INV-IPC-1/2/3`, `INV-NFR-PERF-1/2`, `INV-NFR-REL-1`.

## 6.3 Ghi chú khép

- Bộ docs đã **đóng** các gap thiết kế chặn triển khai (§2). Phần còn lại là **quyết định sản phẩm** (§3.3) và **rủi ro cần đo** (§3.2) — được phân bổ vào milestone có gate chứng minh (§4, §5).
- Roadmap giữ đúng khung version README nhưng mỗi mốc giờ có **điều kiện chấp nhận kiểm được** và **metric neo vào SLO**, nên "done" là trạng thái quan sát được, không phải cảm tính.
- Khi chuyển storage sang SQLite (README §4): tái dùng `schemaVersion`/migration của `00-foundation §7.4`, atomic-write chuyển sang transaction ACID (WAL); core types và bề mặt IPC **không đổi** — đây là hạng mục sau v1.0, không nằm trên đường tới hạn của lộ trình hiện tại.
