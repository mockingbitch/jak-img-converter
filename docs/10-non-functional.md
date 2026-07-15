# PixelForge — Đặc tả Non-Functional Requirements (NFR)

> Mã tài liệu: `09-non-functional`
> Trạng thái: Draft 1.0 — bổ sung cho bộ docs PixelForge
> Đối tượng đọc: engineer frontend (Vue/TS), backend (Rust), DevOps/Release, tác giả plugin, QA.

Tài liệu này đặc tả các **yêu cầu phi chức năng** (performance, testing, reliability, a11y/i18n, security, packaging, CI/CD) và biến chúng thành **SLO/budget đo lường được**, kèm cách đo, benchmark và cổng kiểm soát (gates). Tài liệu **kế thừa** mọi kiểu dữ liệu, invariant và hằng số giới hạn từ `00-foundation`; khi có mâu thuẫn về core type hoặc limit, **`00-foundation` thắng**.

## Tham chiếu chéo

| Doc | Quan hệ với tài liệu này |
|-----|--------------------------|
| `00-foundation` | Nguồn của `PfError`/`ErrorDto` (§8), Limits (§9), FS format + INV-FS (§7), `PixelBuffer` (§5.4), `History` budget (§5.11, §9). Tài liệu NFR tham chiếu trực tiếp các hằng số này. |
| `01-image-pipeline` | Đối tượng của performance budget "convert" (§3.2) và golden image tests (§4.3). |
| `02-canvas-renderer` | Đối tượng của redraw-fps budget và input latency (§3.3). |
| `03-undo-history` | Ràng buộc bộ nhớ history (§3.4) và crash recovery (§5.3). |
| `04-palette-system` / `05-tileset-spritesheet` / `06-export` | Nguồn fixtures golden test và e2e flow (§4). |
| `07-plugin-system` | Plugin sandbox & resource limits (§7.4). |
| `08-ipc-contract` | Đối tượng đo IPC latency & binary channel throughput (§3.5). |

## Ràng buộc kiến trúc kế thừa (bắt buộc tuân thủ)

- **INV-ARCH-1..3** (`00-foundation §1`): canonical pixel buffer ở Rust; Canvas là renderer duy nhất; mọi thứ mô hình hoá được như plugin. Toàn bộ NFR dưới đây **không được** phá các invariant này (ví dụ: không cache pixel data ghi được ở frontend để "tăng fps"; không render pixel bằng DOM để "dễ test a11y").

---

# 1. Mục đích & phạm vi

Mục tiêu:

1. Chốt **performance budget** cho từng giai đoạn pipeline và cho render/interaction, kèm phương pháp đo tái lập được.
2. Định nghĩa **testing strategy** phủ Rust (unit/integration/golden/bench), frontend (Vitest), e2e (`tauri-driver`), và **CI gates**.
3. Đặc tả **reliability**: error handling + structured logging (`tracing`), autosave, crash recovery, atomic write.
4. Đặc tả **a11y** (keyboard/contrast/focus) và **i18n/l10n** (khung dịch vi/en).
5. Đặc tả **security**: Tauri capabilities tối thiểu, giới hạn FS, sandbox plugin, decode ảnh không tin cậy.
6. Đặc tả **packaging** đa nền tảng (macOS/Linux), **auto-update**, **telemetry opt-in**.
7. Đặc tả **CI/CD pipeline** (build matrix, lint, test, release artifacts).

**Ngoài phạm vi**: thuật toán cụ thể (thuộc `01`..`06`), hợp đồng IPC chi tiết (`08`). Ở đây chỉ đặt **ngưỡng, cách đo, cổng kiểm soát**.

**Máy tham chiếu (Reference Machine)** — mọi SLO định lượng đo trên hai baseline; PR chỉ fail perf-gate khi vi phạm trên baseline tương ứng của runner:

| Baseline | CPU | RAM | GPU/Display | Ghi chú |
|----------|-----|-----|-------------|---------|
| **REF-MAC** | Apple M1 (4P+4E) | 16 GB | tích hợp, Retina `dpr=2` | macOS 14+ |
| **REF-LNX** | 4-core x86-64 (≈ i5-8xxx) | 16 GB | tích hợp, `dpr=1` | Ubuntu 22.04+, WebKitGTK |

Percentile ký hiệu: `p50/p95/p99` đo trên ≥ 30 lần lặp warm (bỏ 3 lần đầu để loại JIT/warm-up của WebView).

---

# 2. Bảng SLO tổng hợp (Master Budget)

Bảng này là **canonical** cho các ngưỡng NFR. Mỗi dòng có ID `NFR-*` để traceability. Cột "Gate" cho biết vi phạm chặn merge (`hard`), cảnh báo (`soft`), hay chỉ theo dõi (`track`).

| ID | Hạng mục | Metric | Target (REF-MAC / REF-LNX) | Đo ở | Gate |
|----|----------|--------|-----------------------------|------|------|
| **NFR-PERF-1** | Cold start → interactive | wall time | p95 ≤ 2000 / 2500 ms | e2e boot probe | soft |
| **NFR-PERF-2** | Warm start → interactive | wall time | p95 ≤ 900 / 1200 ms | e2e boot probe | soft |
| **NFR-PERF-3** | Time to first frame (window visible) | wall time | p95 ≤ 500 / 700 ms | frontend mark | track |
| **NFR-PERF-4** | Convert 2.1 MPix → 256×144, Lanczos+256c+FS | end-to-end | p95 ≤ 220 / 320 ms | criterion + IPC probe | hard |
| **NFR-PERF-5** | Convert 8.3 MPix (4K) → 256×144 | end-to-end | p95 ≤ 650 / 950 ms | criterion | hard |
| **NFR-PERF-6** | Canvas sustained pan/zoom | frame rate | ≥ 60 fps (p95 frame ≤ 16.6 ms) | rAF probe | hard |
| **NFR-PERF-7** | Brush input latency (pointerdown → pixel on screen) | latency | p95 ≤ 16 / 25 ms | e2e input probe | hard |
| **NFR-PERF-8** | Dirty-rect redraw (single stroke segment) | CPU time | p95 ≤ 2.0 ms | rAF probe | soft |
| **NFR-PERF-9** | IPC round-trip (small JSON cmd) | latency | p95 ≤ 3 ms | IPC probe | soft |
| **NFR-PERF-10** | Binary channel throughput (buffer snapshot) | bandwidth | ≥ 1.5 GB/s | IPC probe | track |
| **NFR-MEM-1** | RSS idle (empty document) | memory | ≤ 250 MB | probe | soft |
| **NFR-MEM-2** | RSS typical (256×144, 4 layers) | memory | ≤ 450 MB | probe | soft |
| **NFR-MEM-3** | RSS heavy (1024×1024, 16 layers) | memory | ≤ `DOCUMENT_MEM_SOFT_CAP` (1 GB) | probe | hard |
| **NFR-MEM-4** | History memory | memory | ≤ `HISTORY_MEM_BUDGET` (256 MB) | invariant test | hard |
| **NFR-REL-1** | Autosave interval | period | 60 s idle-debounced (§5.2) | integration test | hard |
| **NFR-REL-2** | Crash recovery success | % sessions recoverable | ≥ 99% | fault-injection test | hard |
| **NFR-REL-3** | `project.json` write atomicity | zero-corruption | 100% (kill-during-write) | fault-injection test | hard |
| **NFR-A11Y-1** | Keyboard reachability | % actions reachable no-mouse | 100% core actions | e2e a11y suite | hard |
| **NFR-A11Y-2** | Contrast UI chrome | WCAG 2.1 | ≥ AA (4.5:1 text, 3:1 UI) | axe/lint | soft |
| **NFR-I18N-1** | String externalization | % UI strings via i18n | 100% (no hardcoded) | lint gate | hard |
| **NFR-SEC-1** | Tauri capability surface | # commands allowlisted | minimal (explicit) | capability audit | hard |
| **NFR-SEC-2** | Decode guard | reject > limits pre-alloc | 100% (fuzz corpus) | fuzz + unit | hard |
| **NFR-SEC-3** | Plugin sandbox | no ambient fs/net | enforced (WASM) | integration test | hard |
| **NFR-BUILD-1** | CI wall time (full matrix) | duration | ≤ 25 min | CI report | soft |
| **NFR-BUILD-2** | Release artifact reproducibility | signed + verifiable | 100% targets | release gate | hard |

Rationale chọn `hard` cho PERF-4/5/6/7: đây là các đường trải nghiệm cốt lõi (convert, vẽ, xem) — nếu regress, sản phẩm mất giá trị. Các metric môi trường (start-up, RSS idle) để `soft` vì phụ thuộc WebView/OS, khó kiểm soát tuyệt đối trên runner.

---

# 3. Performance — targets, budgets, cách đo

## 3.1 Nguyên tắc & mô hình chi phí

Pipeline chia làm hai vùng chi phí tách biệt:

```
   [ Rust Engine ]                         [ WebView / Vue ]
 decode → resize → quantize → dither     store update → canvas blit
        (rayon, CPU-bound)                  (main thread, 60fps)
        ├─ đo bằng criterion               ├─ đo bằng rAF/PerformanceObserver
        └─ đo end-to-end qua IPC probe     └─ đo input latency e2e
```

Nguyên tắc:

- **NFR-PRIN-1**: mọi công việc > 8 ms **không** chạy trên WebView main thread. Convert/quantize/dither/export chạy ở Rust (spawn blocking / rayon pool), trả kết quả qua IPC. Điều này bảo toàn NFR-PERF-6/7 (fps & input latency) bất kể ảnh lớn.
- **NFR-PRIN-2**: pixel data lớn đi qua **binary channel** (`00-foundation §8.3`), không JSON; JSON chỉ mang metadata/header.
- **NFR-PRIN-3**: redraw theo **dirty-rect**; không full-clear + full-blit mỗi frame trừ khi zoom/pan.
- **NFR-PRIN-4**: mọi budget đo trên máy tham chiếu (§1); regression đánh giá theo **% so với baseline đã commit** (`bench-baseline.json`), không theo con số tuyệt đối tuyệt đối cứng, để tránh nhiễu runner.

## 3.2 Convert latency budget (theo kích thước ảnh)

Convert (`01-image-pipeline`) = `decode → resize → quantize → dither`. Budget end-to-end phân tầng theo **megapixel đầu vào** và giả định output ≤ `256×144`, `color_count = 256`. Đây là ngân sách **p95** trên REF-MAC.

| Tier | Input | MPix | decode | resize (Lanczos) | quantize (256c) | dither (FS) | **Σ end-to-end** | ID |
|------|-------|------|--------|------------------|-----------------|-------------|------------------|-----|
| T1 | 640×360 | 0.23 | ≤ 8 | ≤ 6 | ≤ 15 | ≤ 4 | **≤ 45 ms** | NFR-PERF-4a |
| T2 | 1920×1080 | 2.07 | ≤ 45 | ≤ 30 | ≤ 40 | ≤ 12 | **≤ 220 ms** | NFR-PERF-4 |
| T3 | 3840×2160 | 8.29 | ≤ 150 | ≤ 110 | ≤ 90 | ≤ 30 | **≤ 650 ms** | NFR-PERF-5 |
| T4 | 8192×8192 | 67.1 | ≤ 900 | ≤ 700 | ≤ 220 | ≤ 60 | **≤ 2500 ms** (progress bar bắt buộc) | NFR-PERF-5b |

Ghi chú budget:

- Quantize gần **không** phụ thuộc input size (nó chạy trên ảnh đã downscale ≤ output size) → tăng chậm theo tier; chi phí chính là **decode + resize** trên ảnh gốc.
- **Resize algorithm cost order** (nhân tương đối lên budget resize, dùng để scale budget khi user chọn thuật toán khác): `Nearest ×0.15`, `Bilinear ×0.35`, `Bicubic ×0.7`, `Lanczos ×1.0` (Lanczos là baseline chuẩn của bảng).
- **Dither cost order**: `None ×0`, `Bayer ×0.4`, `Atkinson ×0.9`, `Floyd-Steinberg ×1.0`, `Sierra ×1.3`.
- **NFR-PERF-LONG**: bất kỳ convert dự kiến > 500 ms (từ T3 trở lên hoặc thuật toán đắt) PHẢI phát progress event qua IPC channel và cho phép **cancel** (cooperative cancellation token).

Ràng buộc bộ nhớ tạm khi convert (chống OOM):

```rust
/// Ước lượng peak memory của một convert job trước khi cấp phát (guard).
/// Trả về bytes; caller so với ngân sách còn lại, else PfError::Limit.
pub fn estimate_convert_peak_bytes(input: ImageSize, output: GridSize) -> u64 {
    let src = input.w as u64 * input.h as u64 * 4;          // decoded RGBA8
    let dst = output.w as u64 * output.h as u64 * 4;         // resized
    let scratch = dst;                                       // dither error buffer + quantize
    src + dst + scratch
}
```

Cancellation token dùng chung cho các long job:

```rust
#[derive(Clone, Default)]
pub struct CancelToken(std::sync::Arc<std::sync::atomic::AtomicBool>);
impl CancelToken {
    pub fn cancel(&self) { self.0.store(true, std::sync::atomic::Ordering::Relaxed); }
    #[inline] pub fn is_cancelled(&self) -> bool { self.0.load(std::sync::atomic::Ordering::Relaxed) }
    /// Kiểm tra định kỳ trong vòng lặp nặng (mỗi ~4096 pixel).
    #[inline] pub fn check(&self) -> PfResult<()> {
        if self.is_cancelled() { Err(PfError::InvalidArg("cancelled".into())) } else { Ok(()) }
    }
}
```

## 3.3 Canvas redraw fps & input latency

Frame budget @60 fps = **16.6 ms**. Phân bổ ngân sách một frame khi đang vẽ:

```
 pointer event → grid coord map      ≤ 0.2 ms  (JS)
 diff dirty rect                     ≤ 0.3 ms  (JS)
 IPC set-pixels (batched) → Rust     ≤ 1.0 ms  (async, không block frame nếu optimistic)
 blit dirty rect to Canvas 2D/WebGL  ≤ 2.0 ms
 overlay (grid, cursor, selection)   ≤ 1.0 ms
 --------------------------------------------------
 headroom cho WebView/OS composit    ≈ 12 ms
```

- **NFR-PERF-6** (sustained 60 fps pan/zoom): renderer redraw toàn viewport (không toàn document) phải ≤ 8 ms p95; viewport tối đa giả định `2560×1440` device px.
- **NFR-PERF-7** (input latency): đo từ `pointerdown` tới pixel hiển thị. Cho phép **optimistic local paint** trong phạm vi một stroke đang diễn ra (được `00-foundation INV-ARCH-1` cho phép: "trong phạm vi một thao tác vẽ đang diễn ra"), rồi commit `PixelPatch` (`00-foundation §5.11`) qua IPC khi `pointerup`.
- **NFR-PERF-8** (dirty-rect): một stroke segment chỉ vẽ lại hình bao của segment, không toàn canvas.

Renderer phải hỗ trợ hai backend với cùng interface; chọn theo khả năng WebView:

```ts
export interface CanvasBackend {
  readonly kind: 'webgl2' | 'canvas2d';
  resize(w: number, h: number, dpr: number): void;
  /** Blit một PixelSnapshot vào vùng dirty (pixel-grid space). */
  blit(snapshot: PixelSnapshot, dirty: Rect, viewport: Viewport): void;
  drawOverlay(cmds: OverlayCmd[]): void;   // grid, cursor, selection marching-ants
  present(): void;
}
```

Rationale hai backend: WebGL2 cho blit + zoom nhanh (texture upload + nearest sampling giữ pixel sắc nét), Canvas2D làm fallback khi WebGL không khả dụng trên một số WebKitGTK. Cả hai giữ INV-ARCH-2 (Canvas là renderer duy nhất; WebGL2 vẫn vẽ vào `<canvas>`).

## 3.4 Memory budget

| Kịch bản | Thành phần chính | Budget RSS | ID |
|----------|------------------|-----------|-----|
| Idle (empty doc) | WebView + Rust core | ≤ 250 MB | NFR-MEM-1 |
| Typical (256×144, 4 layers, RGBA8) | ~0.6 MB pixel × 4 + overhead | ≤ 450 MB | NFR-MEM-2 |
| Heavy (1024×1024, 16 layers) | 64 MB pixel + history | ≤ 1 GB (`DOCUMENT_MEM_SOFT_CAP`) | NFR-MEM-3 |
| History cap | delta stacks | ≤ 256 MB (`HISTORY_MEM_BUDGET`) | NFR-MEM-4 |

- Vượt `DOCUMENT_MEM_SOFT_CAP` → phát cảnh báo mềm (`ErrorKind::Limit` / warning event), **không** crash; các thao tác cấp phát mới (thêm layer, resize) kiểm tra trước qua `validate_canvas` + budget check (`00-foundation §9.3`).
- History enforcement dùng cơ chế có sẵn ở `00-foundation §5.11` (`History.mem_budget_bytes`, INV-CMD-2: cắt entry cũ nhất khi vượt). NFR-MEM-4 là test kiểm chứng invariant này, không định nghĩa lại budget.
- **NFR-MEM-5** (leak gate, `track→hard` khi ổn định): chạy 200 chu kỳ `open → edit 50 strokes → undo all → close` và assert RSS cuối ≤ RSS đầu + 5%.

## 3.5 IPC budget

| Metric | Target | Ghi chú |
|--------|--------|---------|
| Small command round-trip (JSON) | p95 ≤ 3 ms | ví dụ `set_layer_props`, `get_document_state` |
| Binary snapshot (buffer → ArrayBuffer) | ≥ 1.5 GB/s | qua Tauri v2 Channel/raw bytes, không JSON array |
| Event fan-out (progress) | ≤ 4 ms latency | convert progress, autosave status |

## 3.6 Đo & benchmark

### 3.6.1 Rust: `criterion` + baseline compare

```rust
// crates/pf-bench/benches/convert.rs
use criterion::{criterion_group, criterion_main, BenchmarkId, Criterion, Throughput};

fn bench_convert(c: &mut Criterion) {
    let fixtures = [("640x360", 640, 360), ("1920x1080", 1920, 1080), ("3840x2160", 3840, 2160)];
    let mut g = c.benchmark_group("convert_lanczos_256c_fs");
    for (name, w, h) in fixtures {
        let img = load_fixture(name);
        g.throughput(Throughput::Elements((w * h) as u64));
        g.bench_with_input(BenchmarkId::from_parameter(name), &img, |b, img| {
            b.iter(|| convert_pipeline(img, GridSize { w: 256, h: 144 },
                ResizeAlgorithm::Lanczos, 256, Dithering::FloydSteinberg, &CancelToken::default()))
        });
    }
    g.finish();
}
criterion_group!(benches, bench_convert);
criterion_main!(benches);
```

- CI so kết quả với `bench-baseline.json` (commit trong repo, cập nhật có review). Regression gate: **p95 chậm hơn baseline > 10%** → fail NFR-PERF-4/5.
- Micro-bench từng stage (`resize`, `quantize`, `dither`) đo riêng để định vị regression.

### 3.6.2 Frontend: `PerformanceObserver` + rAF probe

```ts
/** Đo fps & long frames trong một cửa sổ thời gian; dùng cho NFR-PERF-6/8. */
export function measureFrames(durationMs: number): Promise<FrameStats> {
  return new Promise((resolve) => {
    const frames: number[] = [];
    let last = performance.now();
    const start = last;
    const tick = (t: number) => {
      frames.push(t - last); last = t;
      if (t - start < durationMs) requestAnimationFrame(tick);
      else resolve(summarize(frames)); // { p50, p95, p99, longFrames: count(> 16.6) }
    };
    requestAnimationFrame(tick);
  });
}
export interface FrameStats { p50: number; p95: number; p99: number; longFrames: number; fps: number }
```

Input latency (NFR-PERF-7) đo trong e2e bằng cách stamp `performance.now()` tại `pointerdown` và tại callback "pixel committed to canvas" (renderer phát mark `pf:pixel-painted`).

### 3.6.3 Startup probe

Frontend phát các `performance.mark`:

```ts
// main.ts
performance.mark('pf:boot-start');       // ngay đầu bundle
// sau khi mount App và IPC handshake xong:
performance.mark('pf:interactive');
performance.measure('pf:startup', 'pf:boot-start', 'pf:interactive');
```

e2e harness đọc `performance.getEntriesByName('pf:startup')` để chấm NFR-PERF-1/2/3.

---

# 4. Testing strategy

## 4.1 Kim tự tháp test & phạm vi

```
                 ┌───────────────────────┐
                 │   e2e (tauri-driver)  │   ~30 flows, chậm, cross-platform
                 ├───────────────────────┤
                 │  integration (Rust +  │   IPC command, project I/O, autosave
                 │  Vitest store tests)  │
                 ├───────────────────────┤
                 │      unit tests       │   Rust fn, TS util, golden image
                 └───────────────────────┘
                 │      bench (criterion)│   perf gate (§3.6)
```

Coverage gate:

| Lớp | Công cụ | Coverage tối thiểu | Gate |
|-----|---------|--------------------|------|
| Rust core (`pf-core`, `pf-image`) | `cargo nextest` + `cargo llvm-cov` | line ≥ 80%, branch ≥ 70% | hard |
| Rust command layer | integration | mọi command có ≥ 1 happy + 1 error test | hard |
| Frontend stores/util | Vitest + `@vitest/coverage-v8` | line ≥ 75% | hard |
| Vue components | Vitest + `@vue/test-utils` | smoke render + interaction | soft |
| e2e | `tauri-driver` + WebdriverIO | mọi roadmap-flow của version hiện tại | hard |

## 4.2 Rust unit + integration

```rust
// Ví dụ invariant test cho INV-CMD-1 (round-trip bit-perfect) — 00-foundation §5.11
#[test]
fn draw_pixels_apply_undo_roundtrip() {
    let mut doc = Document::fixture_1layer(64, 36);
    let snapshot = doc.hash_cels();                    // blake3 của toàn bộ cel buffers
    let cmd = DrawPixelsCommand::pencil_line(/* ... */);
    cmd.apply(&mut doc).unwrap();
    assert_ne!(snapshot, doc.hash_cels());
    cmd.undo(&mut doc).unwrap();
    assert_eq!(snapshot, doc.hash_cels(), "INV-CMD-1 violated");
}

// Ví dụ limit test cho INV-LIMIT-1 — 00-foundation §9.3
#[test]
fn reject_oversized_canvas() {
    let err = validate_canvas(MAX_CANVAS_DIM + 1, 10).unwrap_err();
    assert!(matches!(err, PfError::Limit(LimitError::CanvasDim { .. })));
}
```

Yêu cầu:

- **NFR-TEST-1**: mỗi invariant `INV-*` trong `00-foundation §9.2` PHẢI có ≥ 1 test được đặt tên tham chiếu chính invariant đó (grep-able: comment `// INV-XXX`). CI kiểm tra mọi INV có test qua script `check-invariant-coverage`.
- **NFR-TEST-2**: mỗi biến thể `PfError`/`ErrorKind` có ≥ 1 test khẳng định `code()`/`kind()` ổn định (chống breaking change mã lỗi — hợp đồng ở `00-foundation §8.2`).
- Dùng `cargo nextest` (chạy song song, phân vùng test), `insta` cho snapshot JSON của `ProjectFile`/`ErrorDto`.

## 4.3 Golden image tests (quantize / dither / resize)

Đây là loại test quan trọng nhất cho chất lượng ảnh và chống regression thuật toán.

**Cấu trúc fixtures**:

```
crates/pf-image/tests/golden/
├── inputs/
│   ├── gradient_512.png        # gradient mượt → lộ banding/dither
│   ├── photo_1920.png          # ảnh thực → quantize/palette
│   ├── flat_colors_16.png      # màu phẳng → nearest resize
│   └── alpha_edges.png         # rìa alpha → straight-alpha handling
├── expected/
│   ├── resize_lanczos__gradient_512__256x144.png
│   ├── quantize_mediancut_16__photo_1920.png
│   ├── dither_floyd__gradient_512__8c.png
│   └── ...
└── manifest.json               # (input, op, params) → expected + tolerance
```

**Manifest** khai báo case:

```json
{
  "cases": [
    {
      "id": "dither_floyd_gradient_8c",
      "input": "inputs/gradient_512.png",
      "op": "dither",
      "params": { "algorithm": "floyd-steinberg", "colorCount": 8, "seed": 1 },
      "expected": "expected/dither_floyd__gradient_512__8c.png",
      "match": { "mode": "exact" }
    },
    {
      "id": "quantize_photo_16",
      "input": "inputs/photo_1920.png",
      "op": "quantize",
      "params": { "colorCount": 16, "space": "oklab" },
      "expected": "expected/quantize_mediancut_16__photo_1920.png",
      "match": { "mode": "perceptual", "maxMeanDeltaEOk": 0.5, "maxPixelDeltaEOk": 3.0 }
    }
  ]
}
```

**Chiến lược so khớp** (hai chế độ):

| Mode | Khi dùng | Tiêu chí pass |
|------|----------|---------------|
| `exact` | Thuật toán deterministic, số nguyên (nearest resize, Bayer, Floyd-Steinberg với seed cố định, indexed quantize deterministic) | `blake3(actual) == blake3(expected)` |
| `perceptual` | Thuật toán có float (Lanczos, Bicubic, k-means quantize) — sai khác nhỏ giữa CPU/version cho phép | `mean(ΔE_OK) ≤ maxMean` **và** `max(ΔE_OK) ≤ maxPixel` |

`ΔE_OK` dùng `Oklab::distance` từ `00-foundation §5.2` — tái dùng đúng công thức là bắt buộc để test khớp với runtime.

```rust
fn compare_perceptual(a: &PixelBuffer, b: &PixelBuffer, tol: &Tolerance) -> Result<(), GoldenDiff> {
    assert_eq!((a.width(), a.height()), (b.width(), b.height()));
    let (mut sum, mut max) = (0.0f64, 0.0f32);
    for y in 0..a.height() { for x in 0..a.width() {
        let d = a.get(x, y).to_oklab().distance(b.get(x, y).to_oklab());
        sum += d as f64; max = max.max(d);
    }}
    let mean = sum / (a.width() as f64 * a.height() as f64);
    if mean <= tol.max_mean && max <= tol.max_pixel { Ok(()) }
    else { Err(GoldenDiff { mean, max, /* + PNG diff artifact */ }) }
}
```

Quy tắc vận hành:

- **NFR-GOLD-1**: khi test fail, harness ghi **diff artifact** (`actual.png`, `expected.png`, `diff.png` với pixel lệch tô đỏ) vào thư mục CI artifacts để review trực quan.
- **NFR-GOLD-2**: cập nhật golden CHỈ qua lệnh chủ đích `UPDATE_GOLDEN=1 cargo test` và **bắt buộc review** diff trong PR (không auto-accept). Đây là cổng bảo vệ chất lượng ảnh.
- **NFR-GOLD-3**: mọi thuật toán ngẫu nhiên (dither với nhiễu, k-means init) PHẢI nhận `seed` để deterministic trong test; runtime dùng seed cố định mặc định.

## 4.4 Frontend (Vitest)

Trọng tâm: **stores (Pinia)**, **coordinate math**, **serialization mirror** (TS type khớp JSON từ Rust).

```ts
import { describe, it, expect } from 'vitest';
import { screenToCell } from '@/engine/coords';

describe('coords: screen ⇄ pixel-grid (00-foundation §3.2)', () => {
  it('maps screen point to cell via floor()', () => {
    const vp: Viewport = { zoom: 8, panX: 0, panY: 0, gridVisible: true, pixelPreview: false };
    // dpr=2 → effective zoom 16; screen (40,40) → grid 2.5 → cell (2,2)
    expect(screenToCell(40, 40, vp, /*dpr*/2)).toEqual({ px: 2, py: 2 });
  });
});

describe('serialization mirror', () => {
  it('round-trips a Rust-emitted ErrorDto without loss', () => {
    const dto: ErrorDto = JSON.parse(fixtures.errorLimitCanvasDim);
    expect(dto.code).toBe('limit-canvas-dim');   // NFR-TEST-2 hợp đồng code ổn định
    expect(dto.kind).toBe('limit');
  });
});
```

- IPC được **mock** ở tầng Vitest (`vi.mock('@tauri-apps/api/core')`) để test store không cần backend thật.
- **NFR-TEST-3**: có "contract fixtures" — JSON mẫu do Rust sinh (qua `insta` snapshot) được copy sang `frontend/tests/fixtures/` và Vitest assert TS interface parse được. Bảo đảm serde ⇄ TS không drift (`00-foundation §4`).

## 4.5 e2e (`tauri-driver` + WebdriverIO)

```
┌──────────────┐   WebDriver   ┌───────────────┐   spawns   ┌──────────────┐
│ WebdriverIO  │ ───────────▶  │  tauri-driver │ ─────────▶ │ PixelForge   │
│ spec (TS)    │  (W3C proto)  │  (native shim)│            │ (real build) │
└──────────────┘               └───────────────┘            └──────────────┘
```

Flow bắt buộc theo version (roadmap README §16) — ví dụ v0.1:

| Flow | Bước | Assertion |
|------|------|-----------|
| Import → Convert → Export | drag PNG, chọn 256×144 + 16 màu + Floyd, export PNG | file PNG tồn tại, kích thước đúng, hash ổn định |
| Draw + Undo/Redo | pencil vẽ, undo, redo | canvas hash khớp trạng thái mong đợi |
| Zoom/Pan/Grid | zoom 800%, pan, toggle grid | viewport state đúng, fps probe ≥ 60 |
| Boot probe | mở app | đọc `pf:startup` mark ≤ NFR-PERF-1 |

- **NFR-TEST-4**: e2e chạy trên cả macOS và Linux trong CI (tauri-driver: `WebKitWebDriver` trên Linux, `safaridriver`-tương đương/embedded trên macOS). Linux e2e chạy dưới `xvfb` (headless) hoặc runner có display.
- e2e đọc pixel qua screenshot region + so hash, hoặc qua command debug `debug_hash_canvas` (chỉ bật ở build test).

## 4.6 Benchmark tests trong CI

- Chạy `criterion` ở job riêng, **không** block PR thường (chậm), nhưng chạy nightly + trên nhánh release. Trên PR thường chỉ chạy tập bench "smoke" (T1/T2) để chấm NFR-PERF-4.
- Kết quả push vào `bench-history/` (JSON) và render biểu đồ xu hướng; regression > 10% mở issue tự động.

## 4.7 Fault-injection (reliability)

Để chấm NFR-REL-2/3:

```rust
/// Test harness: chèn "kill point" giả lập crash giữa write.
#[test]
fn project_write_is_atomic_under_crash() {
    let dir = tempdir();
    write_project_with_killpoint(&dir, KillPoint::AfterTempBeforeRename).unwrap_err();
    // project.json cũ (nếu có) còn nguyên vẹn; không có file rác *.tmp bị coi là hợp lệ
    assert!(load_project(&dir).is_ok_or_absent());  // INV-FS-1
}
```

---

# 5. Error handling, logging, crash recovery & autosave

## 5.1 Structured logging với `tracing`

Backend dùng `tracing` + `tracing-subscriber`; mọi lỗi đi qua `PfError` (`00-foundation §8`). Log **không** chứa PII/nội dung ảnh; chỉ metadata (kích thước, thời gian, mã lỗi).

```rust
pub struct LogConfig {
    pub level: tracing::Level,              // mặc định INFO; DEBUG khi PF_LOG=debug
    pub dir: std::path::PathBuf,            // §5.4 vị trí
    pub max_files: usize,                   // rolling, giữ N ngày
    pub json: bool,                         // JSON lines ở prod để dễ parse
}

pub fn init_tracing(cfg: &LogConfig) -> PfResult<tracing_appender::non_blocking::WorkerGuard> {
    use tracing_subscriber::{fmt, prelude::*, EnvFilter};
    let file = tracing_appender::rolling::daily(&cfg.dir, "pixelforge.log");
    let (nb, guard) = tracing_appender::non_blocking(file);
    let filter = EnvFilter::try_from_env("PF_LOG").unwrap_or_else(|_| EnvFilter::new(cfg.level.as_str()));
    let layer = if cfg.json { fmt::layer().json().with_writer(nb).boxed() }
                else        { fmt::layer().with_writer(nb).boxed() };
    tracing_subscriber::registry().with(filter).with(layer).try_init()
        .map_err(|e| PfError::Internal(format!("tracing init: {e}")))?;
    Ok(guard) // giữ guard sống suốt đời app để flush
}
```

Convention:

- **NFR-LOG-1**: mỗi command layer tạo một `#[tracing::instrument(skip(large_args))]` span; ghi `command`, `duration_ms`, `result_code`. `skip` bytes/buffer để không log dữ liệu ảnh.
- **NFR-LOG-2**: mọi `PfError` trả về FE cũng được `tracing::warn!/error!` với `code`+`kind` (không log `message` chứa path người dùng ở level > INFO nếu path là PII-sensitive; path được rút gọn về basename ở prod).
- **NFR-LOG-3**: frontend lỗi (Vue errorHandler, unhandled rejection) gửi qua command `log_frontend_error(dto: ErrorDto)` để hợp nhất log một chỗ.
- **INV-LOG-1**: level mặc định INFO; `PF_LOG` env override; log rolling daily, giữ `max_files` (mặc định 7). Không log ở stdout của app đóng gói (chỉ file) trừ dev.

## 5.2 Autosave

```rust
#[derive(Debug, Clone)]
pub struct AutosaveConfig {
    pub enabled: bool,               // mặc định true (v1.0)
    pub interval: std::time::Duration,   // NFR-REL-1: 60s
    pub idle_debounce: std::time::Duration, // chỉ save khi >= 2s không có edit
    pub keep_snapshots: usize,       // số autosave giữ (vòng), mặc định 3
}
impl Default for AutosaveConfig {
    fn default() -> Self {
        Self { enabled: true, interval: std::time::Duration::from_secs(60),
               idle_debounce: std::time::Duration::from_secs(2), keep_snapshots: 3 }
    }
}
```

Cơ chế:

```
 tick mỗi `interval`  ──▶  document dirty & idle >= debounce?
                              │ yes
                              ▼
              write autosave bundle (atomic, §5.4) vào recovery dir
                              │
                              ▼
              rotate: giữ `keep_snapshots` bản mới nhất
```

- **NFR-REL-1**: autosave 60s, chỉ khi document `dirty` và đã idle ≥ 2s (tránh save giữa stroke). Autosave **không** ghi đè project của user; nó ghi vào **recovery dir** riêng (§5.4). "Save" thủ công mới ghi vào bundle chính.
- Autosave state phát event `pf:autosave` (`{ status: 'saving'|'saved'|'error', at }`) để UI hiển thị chỉ báo, đọc bởi FE.
- Autosave tái dùng đúng serialization của `ProjectFile` (`00-foundation §7.4`) — không có format riêng.

## 5.3 Crash recovery

- Khi khởi động, engine quét recovery dir; nếu có autosave **mới hơn** lần save chính hoặc có "dirty marker" chưa clear (app bị kill) → hiện dialog "Recover unsaved changes?".
- **NFR-REL-2**: ≥ 99% phiên bị crash phải khôi phục được tới autosave gần nhất (mất tối đa `interval` = 60s công việc). Đo bằng fault-injection (§4.7) + telemetry crash (opt-in, §8.4).

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecoveryState {
    Clean,
    /// Có autosave chưa được xác nhận (app đóng bất thường).
    Recoverable { autosave_path: String, saved_at: String, base_project: Option<String> },
}

pub fn scan_recovery(recovery_dir: &Path) -> PfResult<RecoveryState> { /* ... */ }
```

- Dirty marker: file `session.lock` (chứa pid + timestamp) tạo khi mở doc, xoá sạch khi close bình thường. Nếu tồn tại lúc khởi động và pid không còn sống → coi là crash.

## 5.4 Vị trí lưu (per-OS) & atomic write

```rust
/// Theo `dirs`/`tauri::api::path`. Không hardcode.
pub struct AppPaths {
    pub config_dir: PathBuf,    // macOS: ~/Library/Application Support/app.pixelforge
                                // Linux: ~/.config/pixelforge
    pub log_dir: PathBuf,       // .../logs
    pub recovery_dir: PathBuf,  // .../recovery
    pub cache_dir: PathBuf,     // macOS: ~/Library/Caches/... ; Linux: ~/.cache/pixelforge
}
```

| Loại | macOS | Linux |
|------|-------|-------|
| Config | `~/Library/Application Support/app.pixelforge/` | `$XDG_CONFIG_HOME/pixelforge/` (`~/.config/...`) |
| Logs | `.../app.pixelforge/logs/` | `.../pixelforge/logs/` |
| Recovery/autosave | `.../app.pixelforge/recovery/` | `.../pixelforge/recovery/` |
| Cache/thumbnails | `~/Library/Caches/app.pixelforge/` | `$XDG_CACHE_HOME/pixelforge/` |

**Atomic write** (INV-FS-1/2 từ `00-foundation §7.1`):

```rust
/// Ghi bytes atomic: temp cùng thư mục (cùng filesystem để rename atomic) → fsync → rename.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> PfResult<()> {
    let dir = path.parent().ok_or_else(|| PfError::InvalidArg("no parent".into()))?;
    let tmp = dir.join(format!(".{}.tmp-{}", file_name(path), std::process::id()));
    {
        let mut f = std::fs::File::create(&tmp)?;
        use std::io::Write;
        f.write_all(bytes)?;
        f.sync_all()?;                 // fsync trước rename
    }
    std::fs::rename(&tmp, path)?;      // rename atomic trên cùng filesystem (POSIX)
    // (khuyến nghị) fsync thư mục cha để bền vững metadata rename
    if let Ok(d) = std::fs::File::open(dir) { let _ = d.sync_all(); }
    Ok(())
}
```

Thứ tự ghi bundle (INV-FS-2): **assets (`working/*.png`) ghi trước, `project.json` ghi sau cùng** — manifest chỉ trỏ tới asset đã tồn tại → không bao giờ có manifest trỏ file thiếu.

- **NFR-REL-3**: kill tiến trình tại bất kỳ điểm nào giữa write PHẢI để lại: hoặc bundle cũ nguyên vẹn, hoặc bundle mới hoàn chỉnh — không bao giờ hỏng. Kiểm bằng test §4.7.

## 5.5 Hợp đồng lỗi tới người dùng

Tái khẳng định `00-foundation §8.2`: FE **không** parse `message`; chỉ dùng `code`/`kind`/`retryable`. UI map `code` → chuỗi i18n (§6.2). Lỗi `retryable` hiển thị nút "Try again". Lỗi `internal` kèm nút "Copy log" (đường dẫn log dir).

---

# 6. Accessibility (a11y) & Internationalization (i18n/l10n)

## 6.1 Accessibility

Ràng buộc nền: pixel canvas KHÔNG dùng DOM (INV-ARCH-2) → **canvas không thể screen-reader theo cách thông thường**. Do đó a11y tập trung vào **UI chrome** (toolbar, panels, dialogs, menus) và **keyboard-first workflow** cho canvas.

| Yêu cầu | Chi tiết | ID |
|---------|----------|-----|
| Keyboard reachability | 100% core action (tool select, brush, undo/redo, zoom, pan, save, export) có phím tắt và focus-navigable | NFR-A11Y-1 |
| Focus management | Focus ring hiển thị rõ (`:focus-visible`), trap trong modal, trả focus khi đóng | — |
| Contrast | UI text ≥ 4.5:1, thành phần UI ≥ 3:1 (WCAG 2.1 AA); có theme high-contrast | NFR-A11Y-2 |
| ARIA | Mọi control tương tác có `role`/`aria-label`/`aria-pressed`; live region cho status (convert progress, autosave) | — |
| Canvas alt-path | Có "keyboard cursor" mode: di chuyển con trỏ pixel bằng phím mũi tên, vẽ bằng Space; tọa độ đọc qua live region | NFR-A11Y-3 |
| Reduced motion | Tôn trọng `prefers-reduced-motion` (tắt animation marching-ants nếu đặt) | — |

**Keybinding registry** (khai báo tập trung, có thể rebind — cũng phục vụ plugin đăng ký action):

```ts
export interface KeyBinding {
  actionId: string;            // 'tool.pencil', 'edit.undo', 'view.zoomIn'
  keys: string;                // 'p' | 'mod+z' | 'shift+mod+z'  (mod = Cmd/ Ctrl)
  when?: string;               // context guard: 'canvasFocused', 'hasSelection'
  labelKey: string;            // i18n key cho command palette
}
export const DEFAULT_BINDINGS: KeyBinding[] = [
  { actionId: 'tool.pencil', keys: 'b',        labelKey: 'tool.pencil' },
  { actionId: 'edit.undo',   keys: 'mod+z',    labelKey: 'edit.undo' },
  { actionId: 'edit.redo',   keys: 'shift+mod+z', labelKey: 'edit.redo' },
  { actionId: 'view.zoomIn', keys: 'mod+=',    labelKey: 'view.zoomIn' },
  // ...
];
```

- **NFR-A11Y-4**: focus order tuân theo thứ tự đọc; không có bẫy focus ngoài modal. e2e a11y suite chạy `axe-core` trên các màn hình chính, fail khi có violation mức `serious`/`critical`.
- Contrast được lint tĩnh: token màu Tailwind định nghĩa cặp fg/bg đã tính contrast, có test đơn vị assert ratio.

## 6.2 i18n / l10n

Khung dịch: **`vue-i18n`** ở frontend; ngôn ngữ khởi điểm **`en`** (fallback) và **`vi`**. Backend `PfError.message` là tiếng Anh; **FE dịch theo `code`** (không dịch `message`).

```ts
// i18n/index.ts
import { createI18n } from 'vue-i18n';
export type Locale = 'en' | 'vi';
export const i18n = createI18n({
  legacy: false, locale: detectLocale(), fallbackLocale: 'en',
  messages: { en, vi },
});

/** Map ErrorDto.code → chuỗi hiển thị; fallback về message của backend. */
export function humanizeError(dto: ErrorDto): string {
  const key = `error.${dto.code}`;                       // vd 'error.limit-canvas-dim'
  return i18n.global.te(key)
    ? i18n.global.t(key, (dto.details ?? {}) as Record<string, unknown>)
    : dto.message;                                        // fallback an toàn
}
```

Cấu trúc message (JSON per-locale, key phân cấp theo domain):

```json
{
  "tool": { "pencil": "Pencil", "eraser": "Eraser" },
  "convert": { "colorCount": "Color count", "dithering": "Dithering" },
  "error": {
    "limit-canvas-dim": "Canvas {w}×{h} exceeds the {max}px limit.",
    "decode-unsupported-format": "Unsupported image format: {format}."
  }
}
```

Ràng buộc:

- **NFR-I18N-1**: 100% chuỗi UI qua i18n; lint gate `eslint-plugin-vue-i18n` (`no-raw-text`) chặn chuỗi hardcode trong template. Chỉ định danh kỹ thuật/format (English) được whitelist.
- **NFR-I18N-2**: mọi `PfError.code` có key `error.<code>` ở cả `en` và `vi`; test đối chiếu tập `code` (từ Rust, xuất qua `insta`) với key file locale — thiếu key thì fail.
- **NFR-I18N-3**: locale files phải **cùng tập key** (không key nào chỉ có ở một locale); script `check-i18n-parity` gate.
- Number/date format qua `Intl`; RFC 3339 timestamp (`00-foundation §5.10`) hiển thị theo locale bằng `Intl.DateTimeFormat`.
- Persist locale ưa thích trong config dir (§5.4); mặc định detect từ OS locale, fallback `en`.

---

# 7. Security

Mô hình đe doạ chính: (a) file ảnh/project **không tin cậy** (decode-bomb, malformed), (b) plugin bên thứ ba, (c) bề mặt IPC/WebView. PixelForge là app **local-first, offline-first**: không có mạng ở core.

## 7.1 Tauri capabilities / allowlist tối thiểu

Nguyên tắc **least privilege**: chỉ bật đúng permission cần; không bật `fs:default` rộng. Capability khai báo theo Tauri v2 (`src-tauri/capabilities/`).

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "main-capability",
  "description": "Minimal surface for PixelForge main window.",
  "windows": ["main"],
  "permissions": [
    "core:event:default",
    "core:window:allow-set-title",
    { "identifier": "dialog:allow-open",  "allow": [{ "name": "*", "recursive": false }] },
    { "identifier": "dialog:allow-save" },
    { "identifier": "fs:allow-read-file",  "allow": [{ "path": "$APPDATA/**" }, { "path": "$RESOURCE/**" }] },
    { "identifier": "fs:allow-write-file", "allow": [{ "path": "$APPDATA/**" }] },
    "updater:default"
  ]
}
```

- **NFR-SEC-1**: **không** bật `shell`, `http`, `process`-spawn, `fs` scope toàn hệ thống. Mọi truy cập file người dùng đi qua **dialog** (user chọn) → cấp quyền theo phiên cho đúng path đó (Tauri scope động), không mở rộng ambient.
- CSP nghiêm ngặt trong `tauri.conf.json`: `default-src 'self'`; không `unsafe-inline` script; không remote origin. Asset tự chứa.
- `withGlobalTauri` tắt; chỉ expose command đã đăng ký (allowlist command). Không expose `eval`/dynamic import từ nội dung project.
- **NFR-SEC-AUDIT**: có test "capability audit" liệt kê permission thực tế và so với whitelist đã review; thêm permission mới phải cập nhật whitelist (review bắt buộc).

## 7.2 Giới hạn truy cập filesystem

| Vùng | Quyền | Ghi chú |
|------|-------|---------|
| App config/recovery/cache (`$APPDATA`, cache dir) | read/write | do app quản lý |
| Project bundle do user mở/tạo | read/write, scope theo path đã chọn | cấp qua dialog |
| Ảnh import | read-only, path do user chọn | copy vào `original/` của bundle |
| Export target | write, path do user chọn | dialog save |
| Mọi path khác | **cấm** | — |

- Command backend nhận path **luôn canonicalize + kiểm tra nằm trong scope cho phép**; từ chối path traversal (`..`) và symlink escape.

```rust
/// Chuẩn hoá & kiểm tra path nằm trong một root cho phép. Chống traversal/symlink escape.
pub fn resolve_within(root: &Path, requested: &Path) -> PfResult<PathBuf> {
    let canon = std::fs::canonicalize(requested)
        .map_err(|_| PfError::InvalidArg("path not resolvable".into()))?;
    let root = std::fs::canonicalize(root)?;
    if !canon.starts_with(&root) {
        return Err(PfError::InvalidArg("path escapes allowed scope".into()));
    }
    Ok(canon)
}
```

## 7.3 Xử lý file không tin cậy (decode ảnh)

Tận dụng limit từ `00-foundation §9` (`MAX_IMPORT_DIM`, `MAX_IMPORT_PIXELS`) và API limits của crate `image`.

```rust
use image::io::Reader as ImageReader;
use image::Limits;

pub fn decode_untrusted(bytes: &[u8]) -> PfResult<PixelBuffer> {
    let mut reader = ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| PfError::Decode(DecodeError::Corrupt))?;

    // 1) Guard KÍCH THƯỚC trước khi cấp phát (chống decode-bomb).
    let mut limits = Limits::default();
    limits.max_image_width  = Some(MAX_IMPORT_DIM);
    limits.max_image_height = Some(MAX_IMPORT_DIM);
    limits.max_alloc = Some(MAX_IMPORT_PIXELS * 4); // bytes
    reader.limits(limits);

    // 2) Đọc dimension trước khi decode toàn bộ (nếu format hỗ trợ).
    if let Some((w, h)) = reader.into_dimensions().ok() { // đọc lại nếu cần
        let pixels = w as u64 * h as u64;
        if w > MAX_IMPORT_DIM || h > MAX_IMPORT_DIM || pixels > MAX_IMPORT_PIXELS {
            return Err(PfError::Decode(DecodeError::TooLarge { w, h }));
        }
    }
    // 3) Decode; map mọi panic/err của crate về PfError (không unwind qua FFI).
    let img = /* decode với limits */ decode_with_limits(bytes)?;
    Ok(to_pixel_buffer(img))
}
```

- **NFR-SEC-2**: mọi ảnh vượt `MAX_IMPORT_DIM`/`MAX_IMPORT_PIXELS` bị **từ chối trước khi cấp phát**. Chống decode-bomb (ảnh header nhỏ khai báo kích thước khổng lồ).
- Decode chạy trong `catch_unwind` (hoặc thread cô lập) để panic của decoder không hạ cả engine.
- **Fuzzing** (`cargo-fuzz`, libFuzzer) trên `decode_untrusted` với corpus PNG/JPEG malformed; chạy nightly. Gate: không crash/OOM/hang trên corpus hồi quy.
- File project (`project.json`) không tin cậy: validate qua JSON Schema (`00-foundation §7.3`) + `validate_document` (dangling refs, `00-foundation §9.3`) trước khi dựng Document. Reject `schemaVersion` lạ (§`00-foundation §7.4`).

## 7.4 Plugin sandbox

Theo INV-ARCH-3, plugin là first-class nhưng KHÔNG được có quyền ambient. Cơ chế: plugin chạy dưới **WASM** (`wasmtime`) với capability tường minh — không fs/net mặc định.

```rust
pub struct PluginSandbox {
    engine: wasmtime::Engine,        // fuel + epoch interruption bật
    limits: PluginLimits,
}

#[derive(Debug, Clone)]
pub struct PluginLimits {
    pub max_memory_bytes: usize,     // vd 256 MB
    pub max_fuel: u64,               // trần CPU (fuel) mỗi lời gọi
    pub wall_timeout: std::time::Duration, // epoch-based deadline, vd 10s
    pub allow_fs: bool,              // mặc định false
    pub allow_net: bool,             // mặc định false
}
```

| Cơ chế | Enforce | ID |
|--------|---------|-----|
| Không ambient fs/net | WASM không có WASI fs/socket trừ khi cấp | NFR-SEC-3 |
| Giới hạn CPU | `wasmtime` fuel + epoch interruption (timeout) | — |
| Giới hạn bộ nhớ | `StoreLimits` max_memory | — |
| Trao đổi dữ liệu | chỉ qua `PixelBuffer` copy-in/out + `CommandRecord` (`00-foundation §5.11`) — plugin không chạm Document trực tiếp | — |
| ID | plugin xin ID qua host callback `alloc_id` (`IdAllocator`), không tự sinh (INV-ID-1) | — |

- Plugin lỗi → `PfError::Plugin(PluginError)` (`00-foundation §8.1`), không hạ engine; `retryable=true` cho `PluginError::Failed`.
- Thao tác plugin đi qua cùng Command pipeline → tự động undoable, không cần thay core (như `00-foundation §10` yêu cầu).
- Chi tiết contract API version, capability manifest: `07-plugin-system`.

## 7.5 Auto-update security

- Update manifest và artifact **ký số** (minisign / Tauri updater signature). Client verify chữ ký bằng public key nhúng trong app trước khi cài. Không cài artifact không ký.
- Update qua HTTPS, endpoint cố định; không thực thi code tải về ngoài quy trình updater đã ký.

---

# 8. Cross-platform packaging, auto-update, telemetry

## 8.1 Targets & bundler

Dùng `tauri build` (tauri-bundler). Ma trận artifact:

| OS | Định dạng | Ký/Notarize | Ghi chú |
|----|-----------|-------------|---------|
| macOS (universal `aarch64` + `x86_64`) | `.dmg`, `.app` | codesign (Developer ID) + notarytool + staple | Hardened Runtime + entitlements |
| Linux | `.AppImage` | (tuỳ chọn) GPG sign | portable, tự chứa |
| Linux | `.deb` | dpkg-sig/GPG | Debian/Ubuntu |
| Linux | Flatpak (`.flatpak`/Flathub) | Flatpak signing | sandbox mạnh (khuyến nghị phát hành cộng đồng) |

## 8.2 macOS codesign & notarization

```
build universal ──▶ codesign (Hardened Runtime, entitlements) ──▶
  create .dmg ──▶ notarytool submit --wait ──▶ stapler staple ──▶ verify (spctl)
```

- **NFR-BUILD-2**: artifact macOS phải pass `spctl -a -vvv` (Gatekeeper) và `codesign --verify --deep --strict`. CI release fail nếu notarization không thành công.
- Entitlements tối thiểu: KHÔNG bật `com.apple.security.cs.allow-unsigned-executable-memory` trừ khi WASM JIT bắt buộc (nếu dùng `wasmtime` Cranelift JIT → cân nhắc bật, hoặc dùng interpreter/AOT để tránh). Ưu tiên **wasmtime with pre-compiled (AOT) modules** để không cần allow-jit entitlement.
- Secrets (Developer ID cert `.p12`, App Store Connect API key) lưu ở CI secret store, inject lúc build; không commit.

## 8.3 Auto-update

- `tauri-plugin-updater`; kiểm tra định kỳ (khi khởi động + mỗi 24h), tôn trọng opt-out.
- Update **staged**: tải nền, verify chữ ký (§7.5), apply khi user đồng ý (không silent forced).
- Manifest phiên bản:

```json
{
  "version": "1.1.0",
  "notes": "…",
  "pub_date": "2026-07-15T00:00:00Z",
  "platforms": {
    "darwin-universal": { "signature": "<minisign>", "url": "https://…/PixelForge_1.1.0_universal.app.tar.gz" },
    "linux-x86_64":     { "signature": "<minisign>", "url": "https://…/pixel-forge_1.1.0_amd64.AppImage" }
  }
}
```

- Rollback: giữ bản trước; nếu bản mới không khởi động (crash loop phát hiện qua session marker §5.3), đề nghị quay lại bản cũ.

## 8.4 Telemetry & privacy

- **NFR-PRIV-1**: telemetry **opt-in mặc định TẮT**. App không gửi dữ liệu khi chưa có consent tường minh (dialog lần đầu, có nút "No thanks").
- Khi opt-in: chỉ gửi **anonymous, aggregate** — không PII, không nội dung ảnh/project, không path người dùng. Có `installId` ngẫu nhiên (không liên kết danh tính), reset được.

```ts
export interface TelemetryEvent {
  name: 'convert' | 'export' | 'crash' | 'startup';
  props: Record<string, number | string | boolean>; // whitelist keys, không free-form PII
  ts: string;                                        // RFC 3339
}
// Whitelist ví dụ: convert → { colorCount, algorithm, inputMpixBucket, durationMsBucket }
```

- Crash telemetry (opt-in): stack hash + `PfError.code`, KHÔNG kèm file path đầy đủ (rút gọn) và KHÔNG kèm pixel data.
- Dữ liệu telemetry gửi qua HTTPS tới endpoint cố định; có nút "Delete my data" (xoá theo `installId`).
- **NFR-PRIV-2**: privacy policy hiển thị được trong app; consent state lưu ở config dir (§5.4), tôn trọng qua các bản update.

---

# 9. CI/CD pipeline

## 9.1 Tổng quan pipeline

```
        ┌────────── on: pull_request ──────────┐          ┌──── on: tag v* ────┐
        ▼                                        ▼          ▼                    ▼
   [lint & typecheck]  [rust test+cov]  [frontend test]  [e2e matrix]     [release build matrix]
        │  clippy -Dwarnings  nextest+llvm-cov  vitest    tauri-driver      codesign/notarize
        │  eslint/prettier    golden tests      cov gate  mac+linux         sign artifacts
        │  vue-i18n no-raw    invariant cov                                 upload + updater manifest
        └──────────────── all green = merge gate ──────────────┘
                                                                 nightly: [bench] [fuzz]
```

## 9.2 Jobs & gates

| Job | Chạy khi | Lệnh chính | Gate |
|-----|----------|------------|------|
| **lint-rust** | PR, push | `cargo clippy --all-targets --all-features -- -D warnings`, `cargo fmt --check` | hard |
| **lint-fe** | PR, push | `eslint . --max-warnings 0`, `prettier --check`, `vue-tsc --noEmit`, `vue-i18n no-raw-text` | hard |
| **i18n-parity** | PR | `node scripts/check-i18n-parity.mjs` (NFR-I18N-3), `check error.<code>` (NFR-I18N-2) | hard |
| **test-rust** | PR | `cargo nextest run`, `cargo llvm-cov --fail-under-lines 80` | hard |
| **invariant-cov** | PR | `scripts/check-invariant-coverage` (NFR-TEST-1) | hard |
| **golden** | PR | `cargo test -p pf-image --test golden` (NFR-GOLD-1) | hard |
| **test-fe** | PR | `vitest run --coverage` (line ≥ 75%) | hard |
| **contract-fixtures** | PR | Rust `insta` snapshots ↔ FE fixtures không drift (NFR-TEST-3) | hard |
| **e2e** | PR (mac+linux) | `tauri-driver` + WebdriverIO, Linux dưới `xvfb` | hard |
| **capability-audit** | PR | so allowlist thực tế vs whitelist (NFR-SEC-AUDIT) | hard |
| **bench-smoke** | PR | criterion T1/T2, compare baseline (NFR-PERF-4) | soft |
| **bench-full** | nightly, release | criterion đầy đủ, push `bench-history/` | track |
| **fuzz** | nightly | `cargo fuzz run decode` (thời lượng cố định) | track |
| **security-audit** | PR, nightly | `cargo audit`, `cargo deny`, `npm audit` | soft |
| **release** | tag `v*` | build matrix + sign + notarize + updater manifest | hard |

## 9.3 Build matrix

```yaml
# .github/workflows/ci.yml (rút gọn)
jobs:
  test:
    strategy:
      fail-fast: false
      matrix:
        os: [macos-14, ubuntu-22.04]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
        with: { components: clippy, rustfmt, llvm-tools-preview }
      - uses: Swatinem/rust-cache@v2
      - name: Linux system deps (WebKitGTK, etc.)
        if: runner.os == 'Linux'
        run: sudo apt-get update && sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev patchelf
      - run: cargo clippy --all-targets -- -D warnings
      - run: cargo nextest run
      - run: cargo llvm-cov --fail-under-lines 80
      - name: Frontend
        run: pnpm install --frozen-lockfile && pnpm lint && pnpm test:unit --coverage
```

Release workflow (tag) dùng `tauri-apps/tauri-action` cho từng OS; macOS job set secrets codesign + `notarytool`; Linux job xuất AppImage/.deb (+ Flatpak build tách nếu Flathub).

## 9.4 Release artifacts & tính tái lập

- **NFR-BUILD-2**: mọi artifact release ký số và verify được (§8.2, §7.5). Release fail nếu bất kỳ target nào không ký/không notarize.
- Version bump theo SemVer; `appVersion` (`00-foundation §5.10`) và `updater` manifest cùng nguồn (single source: `Cargo.toml`/`tauri.conf.json`).
- Changelog + SBOM (`cargo cyclonedx` / `syft`) đính kèm release để minh bạch phụ thuộc.
- **NFR-BUILD-1**: full matrix ≤ 25 phút nhờ cache (`rust-cache`, pnpm store, sccache tuỳ chọn).

---

# 10. Traceability & invariants NFR

## 10.1 Danh mục invariant NFR

| ID | Invariant | Nơi enforce | Kiểm bằng |
|----|-----------|-------------|-----------|
| INV-NFR-PERF-1 | Không có công việc > 8 ms trên WebView main thread (NFR-PRIN-1) | frontend/renderer | long-frame probe (§3.6.2) |
| INV-NFR-PERF-2 | Pixel data lớn không đi qua JSON (NFR-PRIN-2) | IPC layer | code review + IPC probe |
| INV-NFR-MEM-1 | History ≤ `HISTORY_MEM_BUDGET`; cắt entry cũ khi vượt | `History` (tái dùng INV-CMD-2) | test §4 |
| INV-NFR-REL-1 | `project.json` ghi atomic (temp+fsync+rename), assets trước manifest sau (INV-FS-1/2) | persistence | fault-injection §4.7 |
| INV-NFR-REL-2 | Có `session.lock`; crash phát hiện & recovery từ autosave ≤ 60s công việc | recovery | §4.7 + §5.3 |
| INV-NFR-SEC-1 | FS command canonicalize + scope-check; từ chối traversal/symlink escape | command layer | unit + e2e |
| INV-NFR-SEC-2 | Decode guard kích thước trước cấp phát | image decode | fuzz §7.3 |
| INV-NFR-SEC-3 | Plugin không có ambient fs/net; ID qua host `IdAllocator` | plugin sandbox | integration §7.4 |
| INV-NFR-I18N-1 | Không chuỗi UI hardcode; error dịch theo `code` không theo `message` | frontend | lint gate §9.2 |
| INV-NFR-A11Y-1 | 100% core action reachable bằng keyboard | frontend | e2e a11y §4.5 |
| INV-NFR-LOG-1 | Log không chứa PII/pixel data; buffer args `skip` trong span | backend | code review + test |

## 10.2 Ma trận NFR → cách đo → gate (tóm tắt)

| Nhóm | Requirement chính | Đo bằng | CI job | Gate |
|------|-------------------|---------|--------|------|
| Performance | NFR-PERF-4/5/6/7 | criterion + rAF/e2e probe | bench-smoke, e2e | hard (4/6/7), hard (5) |
| Memory | NFR-MEM-3/4/5 | RSS probe, invariant test | test-rust, e2e | hard |
| Testing | coverage, golden, invariant-cov | nextest/llvm-cov, vitest, insta | test-* | hard |
| Reliability | NFR-REL-1/2/3 | fault-injection | test-rust | hard |
| A11y | NFR-A11Y-1/2 | axe-core, e2e | e2e | hard/soft |
| i18n | NFR-I18N-1/2/3 | lint + parity script | lint-fe, i18n-parity | hard |
| Security | NFR-SEC-1/2/3 | capability audit, fuzz, integration | capability-audit, fuzz, test | hard |
| Packaging | NFR-BUILD-2, NFR-PRIV-1 | sign/notarize verify, consent test | release | hard |
| CI/CD | NFR-BUILD-1 | CI report | (meta) | soft |

## 10.3 Ghi chú về ràng buộc & giới hạn của NFR spec này

- Các con số budget (§2, §3) là **mục tiêu ban đầu** dựa trên máy tham chiếu; sau khi có bench-baseline thực tế (v0.1), cập nhật `bench-baseline.json` và điều chỉnh ngưỡng qua review — regression gate dùng **% so baseline**, nên spec không cần đổi khi hardware runner thay đổi.
- A11y bị giới hạn bản chất bởi INV-ARCH-2 (canvas không DOM); NFR-A11Y-3 (keyboard cursor + live region) là biện pháp bù, không thay thế được screen-reader đọc từng pixel — đây là trade-off chấp nhận được cho công cụ pixel art.
- Telemetry/crash-report chỉ hữu ích khi opt-in; do đó NFR-REL-2 (99% recovery) chủ yếu kiểm bằng fault-injection nội bộ, telemetry chỉ bổ trợ số liệu thực địa.
- Khi chuyển storage sang SQLite (README §4, `00-foundation §10`): atomic-write (§5.4) chuyển sang transaction ACID của SQLite (WAL mode); autosave/recovery tái dùng cùng cơ chế snapshot; các NFR reliability giữ nguyên ngữ nghĩa, chỉ đổi tầng thực thi.
