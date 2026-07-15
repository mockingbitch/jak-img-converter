# PixelForge — IMPLEMENTATION.md

> Tài liệu điều phối triển khai (implementation playbook) cho PixelForge.
> Version: 1.0 · Cập nhật: 2026-07-15
> Liên quan: [README.md](README.md) · [PLAN.md](PLAN.md) · [CLAUDE.md](CLAUDE.md) · [docs/](docs/) · [.claude/](.claude/) (agents/skills/commands).

---

## 1. Mục đích & cách dùng tài liệu

### 1.1 Tài liệu này là gì

`IMPLEMENTATION.md` là **bản đồ thi công**: nó nói *ai làm gì, theo thứ tự nào, xong khi nào, verify ra sao* để đi từ trạng thái repo hiện tại tới `v1.0 / Stable`. Nó **KHÔNG** đặc tả lại thiết kế kỹ thuật (thuật toán, schema, kernel, kiểu dữ liệu) — những thứ đó là nguồn sự thật trong `docs/`.

### 1.2 Quan hệ với các tài liệu khác (thứ bậc nguồn sự thật)

| Tài liệu | Vai trò | Khi mâu thuẫn |
|----------|---------|---------------|
| [`docs/01`…`docs/11`](docs/) | **Nguồn sự thật kỹ thuật** (types, IPC contract, thuật toán, state, NFR). | **Thắng tất cả.** Mọi task bám tên command/kiểu/thuật toán trong `docs/`. |
| [`docs/11-gap-analysis-roadmap.md`](docs/11-gap-analysis-roadmap.md) | **Thẩm quyền acceptance criteria** theo version (CLAUDE.md §9). | Định nghĩa MVP/DoD/AC per-version thắng cách hiểu hẹp của PLAN/README. |
| [`docs/10-non-functional.md`](docs/10-non-functional.md) | **Thẩm quyền performance budget & test gate** (các `NFR-*`). | Số NFR chặt hơn PLAN.md → NFR thắng (xem §7). |
| [`PLAN.md`](PLAN.md) | Roadmap theo Phase 0→10, release Alpha/Beta/RC/Stable. | Cung cấp *khung milestone*; khi số/scope lệch docs → docs thắng. |
| [`README.md`](README.md) | Tầm nhìn sản phẩm, danh mục tính năng. | Là *ý định*; chi tiết theo docs. |
| [`CLAUDE.md`](CLAUDE.md) | 6 bất biến kiến trúc + DoD + quy tắc code. | Ràng buộc bắt buộc mọi task. |

> **Sửa lỗi giả định cũ (critic: completeness/planning-accuracy).** Toàn bộ `docs/01..11` + `docs/README.md` **đã tồn tại** và là nguồn sự thật. Mọi bước trong tài liệu này ghi *"đọc mục docs tương ứng"* — **không** còn bước *"tạo docs nếu thiếu"*. Nếu thực sự phát hiện docs thiếu/sai, đó là việc của người viết docs (không phải `spec-reviewer` — agent read-only).

### 1.3 Trạng thái repo hiện tại (đã kiểm chứng 2026-07-15) — QUAN TRỌNG

> Đây là điểm sửa **blocker** của cả 3 critic (sequencing / completeness / risk): repo **không** phải greenfield, cũng **không** phải đã scaffold đủ. Nó ở giữa.

**Đã có (FE, một phần):**
- `package.json` (name `pixelforge`, v0.1.0) với **đầy đủ** dependency: `vue`, `pinia`, `@tauri-apps/api`, và devDeps `@tailwindcss/vite`, `tailwindcss`, `@tauri-apps/cli`, `@vitejs/plugin-vue`, `eslint`, `typescript-eslint`, `@vue/eslint-config-typescript`, `eslint-plugin-vue`, `@vue/test-utils`, `vitest`, `jsdom`, `vue-tsc`. Scripts: `dev/build/preview/typecheck/lint/test/tauri`.
- `src/` custom (không còn `HelloWorld.vue`): `App.vue`, `main.ts`, `style.css`, `api/{index.ts,types.ts}`, `stores/{documentStore,viewportStore,uiStore}.ts`, `engine/{imageDecode.ts,renderer/CanvasRenderer.ts,history/}`, `composables/useImport.ts`, `components/{canvas/CanvasView.vue,toolbar/AppToolbar.vue,palette/PalettePanel.vue,export/,tileset/}`.
- `docs/`, `.claude/` (6 agents, 3 commands, 5 skills), `index.html`, `vite.config.ts`, `tsconfig*.json`, `node_modules/`, `.gitignore`.

**CHƯA có / lệch chuẩn (nợ kỹ thuật phải xử lý ngay ở M0):**
1. `src-tauri/` chỉ có **thư mục rỗng** (`capabilities/ icons/ src/{image,export,commands,tileset,palette}`) — **không** có `Cargo.toml`, `tauri.conf.json`, `lib.rs/main.rs`, `build.rs`.
2. **Không** có file cấu hình ESLint (dù có script `lint` + deps) → `npm run lint` fail hôm nay. Chưa có Prettier config.
3. **Không** phải git repo (`.git` không tồn tại) → mọi acceptance dựa PR/Actions chưa khả thi.
4. `src/api/index.ts` gọi command **sai hợp đồng** `convert_image` và truyền pixel dạng `Array.from(bytes)` → `number[]` (`types.ts` `RgbaImage.data: number[]`). Vi phạm INV-6 + phá performance budget (xem M0-T4, M2-T12).
5. Store hiện tại **lệch danh mục canonical** (`docs/06 §2.1`): `viewportStore` (canonical là `canvasStore`), `documentStore` đang **sở hữu pixel buffer** trong `shallowRef` (canonical: buffer sống ở Rust, FE chỉ giữ `pixelCache` trong `canvasStore`). Xem M1a-T1.
6. **Chưa có** Rust/cargo/rustc/tauri toolchain trong máy (Linux còn cần `webkit2gtk`).

### 1.4 Cách đọc bảng task

Mỗi milestone có một bảng: **`id | task | owner (agent/skill) | phụ thuộc | acceptance | verify`**.

- **OWNER** — agent (giao việc theo tầng) + skill (quy trình lặp lại):

| Ký hiệu | Loại | Vai trò |
|---------|------|---------|
| `rust-image-engine` | agent | Rust nặng: `src-tauri/src/{image,palette,tileset,export,ai,batch,plugin}` |
| `tauri-bridge` | agent | IPC có kiểu: `#[tauri::command]`, event, `src/api` |
| `vue-frontend` | agent | UI Vue + Pinia store: `src/components`, `src/stores` |
| `canvas-renderer` | agent | Hot-path render: `src/engine/renderer`, `src/components/canvas` |
| `pixelforge-tester` | agent | Vitest / `cargo test` / golden-image / e2e / bench |
| `spec-reviewer` | agent | Gác 6 bất biến + đối chiếu `docs/` (read-only) |
| `scaffold-project`, `add-tauri-command`, `add-pinia-store`, `add-editor-tool`, `add-image-algorithm` | skill | Quy trình chuẩn hoá |

- **VERIFY** — command/skill sẵn có: `/check` (typecheck+lint+fmt+clippy+test), `/dev` (chạy app; UI-only nếu chưa có Rust), `/verify` (drive luồng end-to-end), `/ship <feature>` (chốt: `/check` + `spec-reviewer` + kiểm bất biến + DoD).

---

## 2. Nguyên tắc triển khai

### 2.1 Bám 6 bất biến (CLAUDE.md §3 · ánh xạ `docs/01 §9.2`)

| # | Bất biến (CLAUDE.md) | INV-* liên quan (`docs/01`) | Điểm canh khi review |
|---|----------------------|------------------------------|----------------------|
| 1 | Rust xử lý ảnh, Vue chỉ UI | `INV-ARCH-1` | Không tính pixel ở JS. Điểm xám: flood-fill (M3-T5), transform (M3-T9) → **luôn Rust**. |
| 2 | Canvas là renderer duy nhất | `INV-ARCH-2` | Không `<div>`/`<span>` cho pixel; panel plugin dùng `PanelCanvas`. |
| 3 | Pixel buffer NGOÀI reactivity | `INV-STATE-1`, `docs/06 §3` | `shallowRef`/`markRaw`; buffer canonical ở Rust, FE giữ `pixelCache` non-reactive + `revision`. |
| 4 | Undo Command Pattern, chỉ delta | `INV-CMD-1/2`, `INV-HIST-*` | **Stack undo ở Rust** (`edit_apply/undo/redo`); FE là `HistoryView` mirror. Không snapshot toàn ảnh. |
| 5 | Mọi tính năng plugin-hoá được | `INV-ARCH-3`, `INV-PLUG-1..8` | Core types đóng/versioned; mutation qua cửa hẹp `edit_apply(CommandRecord)`. |
| 6 | IPC là hợp đồng có kiểu | `INV-6`, `docs/02` | Tên command **verbatim** theo `docs/02 §8`; chỉ gọi qua `src/api`; không `invoke()` rải rác. |

Nếu một yêu cầu buộc phá bất biến → **dừng, nêu trade-off cho người dùng** trước khi làm.

### 2.2 Quy tắc chống-lệch-docs (bổ sung từ critics — bắt buộc)

- **Tên command verbatim theo `docs/02 §8`** (critic:risk blocker/major). Dùng: `image_import`, `image_import_folder_start`, `image_convert_start`, `image_convert_preview`, `image_crop`, `edit_apply`, `edit_undo`, `edit_redo`, `edit_stroke_begin/push/commit/cancel`, `project_new/open/save/save_as`, `palette_*`, `tileset_*`, `spritesheet_*`, `export_*_start`, `plugin_*`. **KHÔNG** dùng tên tự chế `load_image`/`convert_image`/`export_png`/`create_project`/`flood_fill`.
- **Buffer pixel qua binary channel** (`docs/02 §6`, `NFR-PRIN-2`): raw bytes → `tauri::ipc::Response`/`ArrayBuffer` (hot) hoặc `asset://` (cold). **Cấm** `number[]`/base64 cho pixel data (base64 chỉ cho payload nhỏ: selection mask, swatch).
- **Danh mục 12 store canonical** (`docs/06 §2.1`, `INV-STATE-2` disjoint ownership): `documentStore, canvasStore, toolStore, paletteStore, tilesetStore, selectionStore, historyStore, uiStore, settingsStore, projectStore, exportStore, pluginStore`. Không tạo store ngoài danh mục (`imageStore`/`convertStore`/`recentStore`/`themeStore`/`viewportStore` → ánh xạ về canonical, xem M1a-T1).
- **Command nặng dùng `Channel<TaskEvent>` + `TaskHandle` + cancel (AtomicBool)** (`docs/02 §5.3, §11.1`), **không** `window.emit` per-task (global emit chỉ cho cross-cutting).
- **Golden-image theo chế độ determinism** (`docs/10 §4.3`, `NFR-GOLD-1/2/3`): `exact` (blake3) chỉ cho thuật toán nguyên/deterministic (Nearest, Bayer, Floyd-Steinberg seed cố định, indexed quantize); `perceptual` (ΔE_OK/SSIM tolerance) cho float (Bicubic, Lanczos, OKLab quantize, k-means). Thuật toán ngẫu nhiên **bắt buộc** nhận `seed`.

### 2.3 Definition of Done (chung — CLAUDE.md §7 + `docs/11 §4.1`)

Một thay đổi "xong" khi **tất cả**:
1. Biên dịch: `cargo build` (nếu chạm Rust) + `npm run typecheck` sạch.
2. Lint/format: `clippy -D warnings`, `eslint`, `cargo fmt`, `prettier`.
3. Test liên quan xanh; thuật toán mới có golden/unit test; **mỗi `INV-*` chạm tới có ≥1 test đặt tên `// INV-XXX`** (`NFR-TEST-1`).
4. Không phá 6 bất biến (§2.1); `spec-reviewer` đạt.
5. Error contract: command mới trả `Result<T, PfError>`; `code`/`kind` có test ổn định (`NFR-TEST-2`) + key i18n `error.<code>` cho vi+en (`NFR-I18N-2`).
6. Đã `/verify` luồng runtime (hoặc `npm run tauri dev`).
7. **Trung thực về Rust gate:** nếu chưa có toolchain, các cổng `cargo *`/perf native ghi **`PENDING (native)`**, **không** được coi là PASS (CLAUDE.md §7).

### 2.4 Quy trình mỗi task (bắt buộc)

```
1. branch        →  feature branch (Feature Branch Workflow, Conventional Commits)
2. code          →  agent/skill owner thực thi, đọc docs/ liên quan trước
3. /check        →  typecheck + lint + fmt + clippy + test (+ invariant-cov, i18n no-raw)
4. spec-reviewer →  đối chiếu 6 bất biến + docs/ (read-only)
5. /verify       →  drive luồng end-to-end, quan sát hành vi runtime
   (task chốt milestone: /ship <feature> gói cả 4 bước trên + tổng kết DoD)
```

### 2.5 Ràng buộc môi trường & chiến lược 2 nhánh

Máy hiện có `node/npm/git-binary` nhưng **chưa có** `cargo/rustc/tauri` (Linux thiếu `webkit2gtk`). Do đó:
- **Nhánh FE-verifiable (chạy được NGAY):** App Shell, Canvas Core, store, theme, i18n, a11y, shortcut, toolStore → verify bằng `npm run typecheck/lint/test` + `/dev` UI-only. Đây là **đường thực thi ngắn hạn ưu tiên**.
- **Nhánh Rust-gated (chờ toolchain):** Document model Rust, mọi command, Project I/O, convert, editor undo-window, export. Verify đầy đủ chỉ sau **M0-T0** (người dùng cài Rust) hoặc qua **CI** (`M0-T6`). Trước đó đánh dấu `PENDING (native)`.

---

## 3. Bản đồ Milestone M0..M11

> Khung theo PLAN.md (Phase 0→10) nhưng **điều chỉnh theo critics**: M1 tách theo "vết verify" thành **M1a (FE-only)** / **M1b (Rust-gated)**; bổ sung **M11 — Reliability & Distribution (Stable)** để nhận các hạng mục *bắt buộc* mà bản thảo bỏ sót (autosave/crash-recovery hoàn chỉnh, auto-update, packaging/signing, i18n/a11y completion — critic:completeness major).

### 3.1 Bảng tổng quan

| Milestone | Mục tiêu | Phase (PLAN) | Version (`docs/11`) | Release | Trạng thái |
|-----------|----------|--------------|----------------------|---------|-----------|
| **M0** | Setup + CI/CD + git + e2e/perf harness + IPC contract | Phase 1 | v0.1 | pre-Alpha | Đang làm (scaffold một phần) |
| **M1a** | Foundation FE-only: shell, canvas core, store canonical, theme, i18n, a11y, shortcut, tool framework | Phase 1 | v0.1 | Alpha | Chưa bắt đầu |
| **M1b** | Foundation Rust-gated: Document model (Layer/Cel), bundle `.pixelforge`, project I/O, hydrate, native menu, round-trip | Phase 1 | v0.1 | Alpha | Chưa bắt đầu (chờ M0-T0) |
| **M2** | Image Engine: decode/resize/pixelize/palette/quantize/dither/crop/bg-removal/convert/export PNG | Phase 2 | v0.1 | **Alpha MVP** | Chưa bắt đầu |
| **M3** | Pixel Editor: tools qua Rust edit-window, undo delta, selection, transform, clipboard, snap, a11y cursor | Phase 3 | v0.1→v0.2 | Beta | Chưa bắt đầu |
| **M4** | Palette System | Phase 4 | v0.2 | Beta | Chưa bắt đầu |
| **M5** | Tileset Editor (Grid/Tools/Seamless/Properties) | Phase 5 | v0.2→v0.3 | Beta | Chưa bắt đầu |
| **M6** | Sprite Sheet (slice/pack/rename) | Phase 6 | v0.3 | Beta→RC | Chưa bắt đầu |
| **M7** | Export System (điểm hội tụ: PNG/Tileset/Godot/Unity/Generic/Package) | Phase 7 | v0.1(subset)→v0.3 | Beta→RC | Chưa bắt đầu |
| **M8** | Batch Processing + Preset Pipeline | Phase 8 | v0.4 | RC | Chưa bắt đầu |
| **M9** | Plugin System (ADR 3-tier → API freeze → host → security → loaders → SDK) | Phase 9 | v0.3→v1.0 | RC→Stable | Chưa bắt đầu |
| **M10** | AI Features (mỗi feature = 1 plugin, local/offline-first) | Phase 10 | v0.3+ | Future | Chưa bắt đầu |
| **M11** | Reliability & Distribution: autosave/recovery, auto-update, packaging/signing, i18n/a11y completion, telemetry | (bổ sung) | v1.0 | **Stable** | Chưa bắt đầu |

> **Reconcile Alpha vs v0.1 (critic:risk major).** "Alpha MVP" (chốt ở **M2-T15**) là *lát cắt dọc hẹp* Import→Convert→Export PNG dùng làm **cột mốc tích hợp nội bộ**. **v0.1 thực-sự-ship-được** theo `docs/11 §4.0` rộng hơn (foundation data model + IPC v1.0 + engine + undo delta + palette cơ bản + **layer cơ bản** + export **4 target** + persistence bundle) và trải dài **M1a+M1b+M2+M3(subset)+M7(subset)**. Vì thế mô hình **Layer/Cel/Frame là CORE ngay từ M1b** (không để flat `width/height/buffer`), để tool editor (M3) có nền tảng đúng.

### 3.2 Đường găng (critical path) — M0→M1 (đã vẽ lại đầy đủ theo critic:sequencing)

```mermaid
graph LR
  T0["M0-T0 USER: install Rust+webkit2gtk"] --> T2["M0-T2 complete scaffold (src-tauri, eslint)"]
  T2 --> T3["M0-T3 git+GitHub bootstrap"]
  T2 --> T4["M0-T4 IPC contract + rewrite src/api (docs/02)"]
  T4 --> B1["M1b-T1 Rust Document model (Layer/Cel)"]
  B1 --> B2["M1b-T2 bundle .pixelforge schema"]
  B2 --> B3["M1b-T3 project_new/open/save + hydrate (ArrayBuffer)"]
  B3 --> B4["M1b-T4 projectStore (isDirty owner) + documentStore hydrate"]
  B4 --> B6["M1b-T6 Home/Recents"]
  B6 --> B7["M1b-T7 round-trip New→render→Save→Open + e2e"]
  B7 --> B8["M1b-T8 perf baseline (startup, zoom 60fps)"]

  subgraph near["Nhánh CẬN-GĂNG (FE-only, chạy được NGAY, đồng-cấp-cung M1b-T7)"]
    A2["M1a-T2 documentStore projection"] --> A4["M1a-T4 PixelRenderer+Viewport+overlay"]
    A4 --> A5["M1a-T5 pointer + CanvasView"]
    A5 --> A6["M1a-T6 App Shell"]
  end
  A6 -. co-feeder .-> B7
```

- **Đường găng đầy đủ (đã sửa):** `M0-T0 → M0-T2 → M0-T4 → M1b-T1 → M1b-T2 → M1b-T3 → M1b-T4 → M1b-T6 → M1b-T7 → M1b-T8`. Không dừng ở round-trip: kéo tới **perf baseline** (M1b-T8) vì DoD M1 gồm số đo hiệu năng.
- **Nhánh cận-găng (không chỉ "song song"):** `M1a-T2 → M1a-T4 → M1a-T5 → M1a-T6` đồng-cấp-cung cho `M1b-T7`; round-trip không khởi động tới khi **nhánh chậm hơn trong hai nhánh** xong.
- **Gỡ chặn sớm:** vì đường găng chạy xuyên các task Rust-gated, **M0-T0 (người dùng cài Rust) là item được xếp lịch đầu M0**, không phải footnote. Trong lúc chờ, dồn lực nhánh FE-only (M1a) — verify được ngay bằng `npm`.

### 3.3 Track song song (Rust engine vs FE/UI)

| | **Track A — Rust engine** | **Track B — FE/UI** | **Cross-cutting** |
|---|---|---|---|
| Agent chính | `rust-image-engine`, `tauri-bridge` | `vue-frontend`, `canvas-renderer` | `pixelforge-tester`, `spec-reviewer` |
| Verify | `cargo *`, `/check` (Rust), CI | `npm run typecheck/lint/test`, `/dev` UI-only | golden/e2e/bench, `/ship` |
| Chặn bởi | **M0-T0 (Rust toolchain)** | không (chạy ngay) | theo track được test |

**Quy tắc thực-tế về throughput song song (sửa critic:sequencing minor "M4-M7 parallelism").** "M4/M5/M6 song song 3x" là *ước lượng theo miền dữ liệu*, không đúng theo **năng lực track**: ba core (`M4-T1`, `M5-T1`, `M6-T1`) đều thuộc **một agent `rust-image-engine`** và IPC đều qua `tauri-bridge`. Track A là **nút cổ chai một-agent**: ba core phải **interleave tuần tự** (trừ khi được cấp thêm người). **Ưu tiên `M5-T1` trước** vì nó là tiền đề cứng của `M7-T1` (export bake tileset). Track B (UI ba miền) song song thật sự hơn vì tách component, nhưng vẫn giới hạn bởi `vue-frontend`/`canvas-renderer`.

---

## 4. Chi tiết từng Milestone (bảng task)

### M0 — Project Setup & CI/CD

> Sửa **blocker** greenfield (cả 3 critic): M0-T1 = *kiểm kê trạng thái hiện có*, M0-T2 = *hoàn thiện scaffold một phần* (không re-run `npm create vite`). Bổ sung git/GitHub (blocker completeness), e2e harness (major NFR-TEST-4), perf harness + invariant-cov (major NFR-PERF/TEST), và sửa IPC contract (blocker risk).

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M0-T0** | **[USER]** Cài `rustup` + Rust stable + `rustfmt`/`clippy` + Tauri prereqs (Linux: `webkit2gtk`, `libgtk`). | người dùng (blocker) | — | `cargo --version`, `rustc --version` chạy; `tauri` khả dụng. | Chạy tay lệnh version; là **gate cho mọi task Rust**. |
| **M0-T1** | Preflight **kiểm kê** scaffold hiện có (có gì / thiếu gì) — KHÔNG khẳng định greenfield. | `spec-reviewer` | — | Báo cáo liệt kê đúng §1.3: FE có, `src-tauri` rỗng file, thiếu eslint/prettier config, không git, `src/api` sai hợp đồng, store lệch canonical. | Đọc báo cáo; `ls -R src src-tauri`, `git status`. |
| **M0-T2** | **Hoàn thiện** scaffold (guard `scaffold-project` Buoc 0 đổi AND→OR: dừng nếu `package.json` **hoặc** `src-tauri/Cargo.toml` có). Chỉ bổ sung phần thiếu: `tauri init` tạo `src-tauri/{Cargo.toml,tauri.conf.json,build.rs,src/{lib.rs,main.rs}}` + module tree (`commands,image,palette,tileset,export`); thêm ESLint flat config + Prettier + `tsconfig strict`; Cargo deps `image,png,rayon,serde,serde_json,thiserror`. **Không** re-run `npm create vite`. | `scaffold-project` | M0-T1; (bước `tauri`/`cargo` cần M0-T0) | `npm run lint` **chạy được** (hết lỗi cấu hình); `src-tauri/Cargo.toml` + `tauri.conf.json` tồn tại; cây thư mục khớp CLAUDE.md §4; `npm run dev` mở Vite `:5173`. | `/dev` UI-only; `/check` (FE PASS, Rust `PENDING` nếu chưa M0-T0). |
| **M0-T3** | **git + GitHub bootstrap:** `git init`, hoàn thiện `.gitignore` (`node_modules,dist,src-tauri/target,*.pixelforge` tạm), commit Conventional đầu tiên, `gh repo create`, push, đặt default branch + branch protection. | `tauri-bridge` (điều phối) | M0-T2 | Repo git khởi tạo; remote GitHub tồn tại; branch protection bật; commit theo Conventional Commits. | `git log`, `gh repo view`; là gate cho M0-T6. |
| **M0-T4** | **IPC contract chuẩn hoá + viết lại `src/api`** theo `docs/02`: `error.rs` (`PfError`/`AppError` `thiserror`, taxonomy `docs/01 §8.2`); `src/api/{index,types,invoke}.ts` — helper bọc `invoke`/`Channel<TaskEvent>`/`TaskHandle` (**nơi duy nhất** gọi `invoke()`); **gỡ** `convert_image` + `Array.from(bytes)`→`number[]`; đặt helper `ArrayBuffer` cho pixel; ESLint rule cấm `invoke()` ngoài `src/api`. | `tauri-bridge` | M0-T2 | `grep -rn "invoke(" src --include=*.ts --include=*.vue \| grep -v src/api` **rỗng**; không còn `number[]` cho pixel trong `types.ts`; tên command khớp catalog `docs/02 §8`; `typecheck` sạch. | `/check`; grep; `cargo check` khi có Rust. |
| **M0-T5** | **Quality gates + cổng bất biến:** `package.json` scripts đủ 6 cổng `/check`; **script `check-invariant-coverage`** (mỗi `INV-*` phải có test `// INV-XXX`, `NFR-TEST-1`); **lint gate i18n no-raw** (vue-i18n) cắm vào `/check`. | `vue-frontend` + `pixelforge-tester` | M0-T2 | 6 cổng `/check` chạy (Rust ghi rõ `PENDING` nếu chưa M0-T0); `check-invariant-coverage` chạy (khởi tạo danh sách INV); no-raw rule active. | `/check` bảng PASS/FAIL/PENDING. |
| **M0-T6** | **CI/CD GitHub Actions** matrix `ubuntu-latest`+`macos-latest`: job FE (`npm ci`, typecheck, lint, test, i18n gate, `check-invariant-coverage`) + job Rust (`dtolnay/rust-toolchain`, cache `Swatinem/rust-cache`, `webkit2gtk` trên Ubuntu, `cargo fmt --check`, `clippy -D warnings`, `cargo test`) + job e2e (M0-T7) + bench-smoke (M0-T8). | `tauri-bridge` + `pixelforge-tester` | M0-T3, M0-T4, M0-T5 | CI xanh **cả 2 OS**; cache hit lần 2; PR **đỏ** khi cố tình vi phạm lint/clippy/typecheck/test; **CI là nơi verify Rust khi local chưa có cargo**. | Mở PR nháp → Actions xanh; đẩy commit vi phạm → xác nhận đỏ → revert. |
| **M0-T7** | **e2e harness** (`NFR-TEST-4`): `tauri-driver` + WebdriverIO, hook `debug_hash_canvas` (screenshot-hash) cho pixel verification; chạy CI trên mac + Linux (Linux dưới `xvfb`); flow boot đầu tiên. | `pixelforge-tester` | M0-T6 | e2e boot flow xanh trên cả 2 OS (khi có Rust); harness sẵn để mở rộng ~30 flow theo milestone. | CI e2e job; `/verify` cục bộ khi có Rust. |
| **M0-T8** | **Perf harness** (`docs/10 §3.6`): `criterion` micro-bench per stage (decode/resize/quantize/dither/convert) + `bench-baseline.json` commit; cổng CI **p95 chậm hơn baseline > 10% → fail** (`NFR-PERF-4/5`); e2e input-latency probe (`pf:pixel-painted`, `NFR-PERF-7`); startup mark (`pf:startup`). | `pixelforge-tester` | M0-T6; (số liệu native cần M0-T0) | Harness + baseline tồn tại; cổng regression active; **cho tới khi có Rust, ghi `PENDING (native)`** — không PASS. | Chạy bench nightly/branch; đọc `getEntriesByName`. |
| **M0-T9** | Smoke verify + chốt DoD M0. | `spec-reviewer` + điều phối | M0-T2..T8 | App dev khởi động (native hoặc UI-only) không lỗi console nghiêm trọng; `/check` FE xanh; CI xanh; cấu trúc khớp CLAUDE.md §4. | `/dev` + `/check`; Actions xanh. |

---

### M1a — Foundation (FE-only, ship qua `npm`)

> Tách theo "vết verify" (critic:sequencing/completeness major): M1a **không** cần native/perf-startup, hoàn thành độc lập trong lúc chờ Rust. Gồm sửa **blocker state-ownership** (docs/06) + bổ sung **major i18n/a11y/error-surface**.

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M1a-T1** | **Reconcile store về danh mục 12 canonical** (`docs/06 §2.1`, `INV-STATE-2`): đổi `viewportStore`(`'viewport'`)→`canvasStore`(`'canvas'`); giữ `uiStore`; **bỏ** ý định `imageStore/convertStore/recentStore/themeStore`; `projectStore` là **chủ sở hữu duy nhất** `isDirty`. Ghi bảng ownership đối chiếu `docs/06 §3.1`. | `vue-frontend` + `spec-reviewer` (gate) | M0-T2 | Không store nào ngoài 12 canonical; không trùng ownership; `spec-reviewer` xác nhận disjoint. | `/check`; review đối chiếu docs/06. |
| **M1a-T2** | `documentStore` **là projection** (không sở hữu buffer): metadata reactive (`canvas`, `layers/frames/cels` metadata, `activeLayerId/FrameId`, `isHydrated`) + `revision` counter; buffer để `canvasStore.pixelCache` (`shallowRef`/`markRaw`, non-reactive); `ensureCelSnapshot(l,f)` (stub kéo `ArrayBuffer` từ Rust ở M1b). | `add-pinia-store` | M1a-T1 | `isReactive(pixelCache)===false`; metadata reactive; store shape khớp `docs/06 §4.1`. | Vitest (`// INV-STATE-1`); `/check`. |
| **M1a-T3** | `canvasStore`: `Viewport` slice (`zoom/pan/grid/pixelPreview`), `dpr`, `viewportSize`, `revision`, dirty-rects, `pixelCache` non-reactive; action `zoomAt/panBy/reset/toggleGrid`, clamp zoom theo `docs/04`. | `add-pinia-store` | M1a-T1 | Action đúng; buffer/pixelCache non-reactive; clamp min/max. | Vitest; `/check`. |
| **M1a-T4** | `PixelRenderer` + `Viewport` transform + overlay (grid/checkerboard): 3-canvas stack (`docs/04`), nearest-neighbor, DPR, `screenToImage/imageToScreen`, zoom quanh con trỏ, dirty-rect; overlay tách layer nội dung. Không cấp phát trong vòng vẽ; coalesce rAF. | `canvas-renderer` | M1a-T2, M1a-T3 | Vẽ checker 4×4 pixel-perfect ở 1x/8x; zoom quanh con trỏ đúng; toggle grid không redraw content; không render pixel bằng DOM. | `/dev` nạp buffer mẫu; unit test toán transform; `spec-reviewer` (INV-ARCH-2). |
| **M1a-T5** | Pointer interaction + `CanvasView.vue` integration: pointer→toạ độ image, hover pixel→status bar, wheel-zoom, space/middle-drag pan; `ResizeObserver`+DPR; mount/unmount renderer không leak. | `canvas-renderer` + `vue-frontend` | M1a-T4 | Toạ độ chính xác mọi zoom/pan; HiDPI sắc nét; không rò listener. | `/verify` (di chuột/cuộn/kéo, đổi kích thước); `/check`. |
| **M1a-T6** | App Shell layout: `AppShell.vue` + `MenuBar/ToolbarHost/Sidebar/DockPanel/StatusBar` + dock scaffolding (collapse/expand), CSS grid/flex + Tailwind; `CanvasView` vùng trung tâm. | `vue-frontend` | M1a-T5 | Layout responsive, không tràn ngang; status bar bind toạ độ + zoom. | `/dev`; `/check`. |
| **M1a-T7** | `uiStore` (theme + **FE error surface**): `theme: light\|dark\|high-contrast` (áp `data-theme`, CSS var, persist localStorage); **toasts/errors** — component global tiêu thụ `ErrorDto{code,kind,retryable}` (`docs/10 §5.6`, **không parse `message`**), map `code`→i18n, nút "Try again" (retryable) + "Copy log" (internal). | `add-pinia-store` + `vue-frontend` | M1a-T1, M1a-T6, M1a-T8 | Đổi theme tức thì, nhớ sau reload; mọi lỗi hiển thị theo code→i18n; retry/copy-log hoạt động. | `/verify`; Vitest error surface; `/check`. |
| **M1a-T8** | **i18n foundation** (`NFR-I18N-1` hard): `vue-i18n` + catalog `vi`/`en`; wire no-raw lint (M0-T5) vào `/check`+CI; helper `error.<code>` key. | `vue-frontend` | M0-T5 | 100% string UI qua i18n key (no hardcoded); no-raw gate pass; vi+en catalog tồn tại. | `/check` (i18n gate); `/dev` đổi ngôn ngữ. |
| **M1a-T9** | **a11y foundation** (`NFR-A11Y-1/2` hard): quy ước ARIA role/label/`aria-pressed`, focus management, live-region cho status; **high-contrast theme**; WCAG AA contrast lint (`axe`) vào `/check`. | `vue-frontend` | M1a-T6, M1a-T7 | Core action reachable bằng bàn phím; ARIA đầy đủ shell; axe contrast pass; high-contrast theme dùng được. | `/verify` (tab/keyboard); axe trong `/check`. |
| **M1a-T10** | Keyboard shortcut system (`docs/09`): `useShortcuts.ts` + registry action→phím, scope, tránh xung đột khi focus input; bindings mặc định `docs/09`. | `vue-frontend` | M1a-T6 | Phím nền tảng hoạt động (zoom/grid/new/open/save); không kích hoạt trong text field; huỷ khi unmount. | `/verify`; Vitest registry; `/check`. |
| **M1a-T11** | `toolStore` + Toolbar framework (chỉ chọn tool, chưa vẽ): `activeTool`, `options`, `primaryColor/secondaryColor`, `isDrawing`; nút toolbar + phím tắt; placeholder Pencil/Eraser/Pan/Zoom. | `vue-frontend` + `add-pinia-store` | M1a-T6, M1a-T10 | Chọn tool cập nhật `activeTool` + highlight + phím tắt; chưa cần logic vẽ. | `/verify`; Vitest `toolStore`; `/check`. |
| **M1a-T12** | Bộ test FE nền tảng + invariant-named: Vitest cho `documentStore`(projection), `canvasStore`, `toolStore`, `uiStore`, registry shortcut; test toạ độ `screenToImage`/`imageToScreen` (zoom≠1, pan≠0); test `// INV-STATE-1/2`, `// INV-ARCH-2`. | `pixelforge-tester` | M1a-T2..T11 | `npm run test` xanh; `check-invariant-coverage` phủ INV FE chạm tới. | `/check`; CI FE xanh 2 OS. |

---

### M1b — Foundation (Rust-gated)

> Sửa **blocker canonical-buffer & Layer/Cel** (risk/completeness): Document canonical ở Rust; FE là projection; mô hình Layer/Cel/Frame ngay từ đây. Autosave/crash-recovery **đã dời** sang M11 (critic:risk minor — v1.0 scope, không thuộc Foundation).

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M1b-T1** | **Document canonical (Rust in-memory)** `docs/01 §5`: `Document{canvas, layers[], frames[], cels[], idAllocator, colorMode}`, `PixelBuffer` RGBA8, `Layer/Cel/Frame`. Ngay v0.1 = **1 Layer + 1 Cel** (`INV-DOC-1/2`). Buffer canonical sống ở Rust (`INV-ARCH-1`). | `rust-image-engine` | M0-T0, M0-T4 | Compile; `INV-DOC-1` (`layers.len()≥1 && frames.len()≥1`); không `unwrap/panic` đường command. | `cargo test` (`// INV-DOC-1`); `/check` (Rust). |
| **M1b-T2** | Bundle `.pixelforge` schema `docs/01 §7` (`project.json` + `original/working/palette/thumbnails/export`) **gồm layer/cel/frame + idAllocator**; `serde(rename_all="camelCase")`; kiểu TS song song `src/api/types.ts`. | `rust-image-engine` + `tauri-bridge` | M1b-T1 | Field camelCase khớp 1-1 Rust↔TS; round-trip `serde` bằng nhau; bao ca tên unicode. | `cargo test` round-trip (`insta`); contract-fixtures FE (`NFR-TEST-3`); `/check`. |
| **M1b-T3** | Commands `project_new/project_open/project_save/project_save_as` (`docs/02 §8.2`) + `create_document`/hydrate; **buffer trả FE qua `ArrayBuffer`** (`image_layer_snapshot`/`image_source_snapshot`, `docs/02 §6.3`); `Result<T, PfError>`; đăng ký `generate_handler!`; wrapper `src/api/project.ts`. | `add-tauri-command` + `tauri-bridge` | M1b-T2 | save→open khôi phục đúng meta+layer+cel; lỗi trả `PfError` (không rò string thô); **không `number[]`/base64 cho pixel**; handler đã đăng ký. | `cargo test` round-trip; grep no-`invoke` ngoài api; `/check`. |
| **M1b-T4** | `projectStore` (`docs/06 §4.10`): `path`, `recentProjects`, **`isDirty` (owner duy nhất)**, `isSaving`; action `newProject/open/save/saveAs` gọi `src/api/project`; sau open → `documentStore` **hydrate** từ Rust qua `revision` + `ensureCelSnapshot` (pixelCache non-reactive). Recent nằm trong `projectStore` (không `recentStore`). | `add-pinia-store` | M1b-T3, M1a-T2 | new/open/save cập nhật đúng; `isDirty` true sau đổi, false sau save; buffer không reactive; recent loại trùng, giới hạn N, còn sau reload. | Vitest (mock api, `// INV-STATE-1`); `/verify`; `/check`. |
| **M1b-T5** | Native menu (Tauri 2) File/Edit/View/Help → phát event menu → `src/api` lắng nghe (không listener rải rác) → action `projectStore`/`canvasStore`. | `tauri-bridge` + `vue-frontend` | M1a-T10, M1b-T4 | Menu đúng trên mac/Linux; click kích hoạt action; event qua `src/api`. | `/dev` (cần Rust); `spec-reviewer` (INV-6). |
| **M1b-T6** | Home/start screen: New (dialog kích thước → `newProject`), Open (file dialog → `open`), Recents (`projectStore`); chuyển sang App Shell sau khi có project. | `vue-frontend` | M1b-T4 | New→canvas hiển thị; Open nạp; Recent mở đúng file; chuyển view mượt. | `/verify`; `/check`. |
| **M1b-T7** | **Round-trip integration** New→(hydrate từ Rust)→render zoom/pan/grid→Save→đóng/mở→Open khôi phục y hệt + e2e flow (M0-T7). | `pixelforge-tester` + `/ship` | M1a-T5, M1b-T5, M1b-T6 | Round-trip không mất dữ liệu (meta+kích thước+nội dung); không lỗi console; 6 bất biến đạt (spec-reviewer). | `/ship "M1 Foundation"`; e2e round-trip 2 OS. |
| **M1b-T8** | Baseline hiệu năng: Startup (`pf:startup`, `NFR-PERF-1` p95 ≤ 2000/2500ms) + Zoom 60fps (`NFR-PERF-6`) đo qua e2e/criterion (M0-T8). | `pixelforge-tester` + `canvas-renderer` | M1b-T7 | Số đo ghi lại vs baseline; nếu chưa có Rust → **`PENDING (native)`**, không PASS. | `/verify` + rAF/DevTools; bench CI. |

---

### M2 — Image Engine (Alpha MVP)

> Bổ sung theo critics: **binary transfer** (risk blocker), **tên command đúng** (risk major), **Sierra** (completeness minor), **Crop** + **basic Background Removal** + **Paste/Import Folder** (completeness minor), **golden determinism modes** (risk major), **convert → documentStore qua `ReplaceDocumentCommand` undoable** (risk major layer-aware). Tách node UI khổng lồ `M2-T11` cũ thành hiển thị-sớm (M2-T13) + dialog-sau (M2-T14) (sequencing major).

Sơ đồ phụ thuộc:

```mermaid
graph LR
  T1[M2-T1 types+traits] --> T2[T2 decode image_import]
  T1 --> T3[T3 resize]; T3 --> T4[T4 pixelize]
  T1 --> T5[T5 palette]; T5 --> T6[T6 quantize]; T6 --> T7[T7 dither 5]
  T2 --> T8[T8 convert_start]; T4 --> T8; T7 --> T8
  T1 --> T11[T11 export_png_start]
  T8 --> T9[T9 crop]; T8 --> T10[T10 bg-removal]
  T2 --> T13[T13 doc hydrate + canvas display]
  T2 --> T12[T12 binary transfer enforce]
  T8 --> T14[T14 Convert/Export UI]; T11 --> T14; T13 --> T14
  T14 --> T15[T15 Alpha gate]
```

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M2-T1** | Core types + 3 trait plugin (`Resampler/Quantizer/Ditherer`) + registry/factory + `PfError` taxonomy (`docs/01 §8.2`, `docs/03`). | `rust-image-engine` (`add-image-algorithm`) | M1b-T1 | Trait + registry compile; không `unwrap/panic`; biến thể đăng ký qua registry (`INV-ARCH-3`); `clippy -D warnings`. | `/check` (Rust). |
| **M2-T2** | Decoder PNG/JPG + `image_import` (`docs/02 §8.3`) + `image_import_folder_start` (async) + nguồn **Clipboard** (`ImportRequest`); guard `decode-too-large` (`NFR-SEC-2`); alpha→a=255. | `rust-image-engine` + `tauri-bridge` | M2-T1 | Load PNG+JPG đúng WxH; file hỏng/quá lớn → `PfError` (không panic); Import PNG đo trên đường `ArrayBuffer`; ca 1×1 + alpha đúng. | `cargo test` fixture; `/dev` khi có UI. |
| **M2-T3** | Resize 4 kernel Nearest/Bilinear/Bicubic/Lanczos (`impl Resampler`, `rayon`). Golden **theo chế độ**: Nearest = `exact`; Bicubic/Lanczos = `perceptual` (ΔE_OK/SSIM tolerance). | `add-image-algorithm` | M2-T1 | 4 thuật toán chọn qua option; Nearest byte-exact, Bicubic/Lanczos trong tolerance; ca 1×1/up/down. | `cargo test` golden; `/check`. |
| **M2-T4** | Pixelization (target resolution + pixel size 2/4/8/16/32) `docs/03`; block nearest, không nội suy nhoè trong block. | `rust-image-engine` | M2-T3 | Output kích thước+block đúng; pixel-perfect; golden. | `cargo test`; `/check`. |
| **M2-T5** | Palette extract & reduce (OKLab ΔE, bỏ pixel alpha==0, sub-sample >100k) `docs/03`. | `rust-image-engine` | M2-T1 | Extract ≤ giới hạn; reduce về đúng N; unit test 2-màu + nhiều màu. | `cargo test`; `/check`. |
| **M2-T6** | Quantize `Wu`/`MedianCut`/`K-Means` (`impl Quantizer`, seed cố định). Golden: indexed = `exact`; k-means = `perceptual`+seed (`NFR-GOLD-3`). | `add-image-algorithm` | M2-T5 | ≤ N màu; indexed byte-exact, k-means trong tolerance với seed; `clippy`. | `cargo test`; `/check`. |
| **M2-T7** | Dithering **None/Floyd-Steinberg/Bayer/Atkinson/Sierra** (`impl Ditherer`). Error-diffusion **serpentine tuần tự**; Bayer ordered có thể `rayon`. Golden: FS/Bayer = `exact`(seed); Sierra/Atkinson theo docs. **Sierra bổ sung** (reconcile README §6.2 + `docs/03` vs PLAN.md thiếu). | `add-image-algorithm` | M2-T6 | 5 chế độ chọn được; không đảo thứ tự pixel; golden đúng chế độ; `clippy`. | `cargo test`; `/check`. |
| **M2-T8** | Convert pipeline + `image_convert_start` + `image_convert_preview` (≤64² sync) `docs/02 §8.3`: `Channel<TaskEvent>` + `TaskHandle` + cancel (AtomicBool), **KHÔNG** `window.emit`. Kết quả **hydrate `documentStore` qua `ReplaceDocumentCommand` (undoable, `INV-CMD-1`)**, layer-aware (ghi vào layer, giữ `original/`). | `rust-image-engine` + `tauri-bridge` | M2-T2, M2-T4, M2-T7 | Progress ≥1 lần + kết 100%; cancel → `PfError::Cancelled` sạch (không leak); convert-result đi vào history (re-run undoable); kiểu camelCase khớp. | `cargo test` (Instant, cancel); `/dev` convert thật. |
| **M2-T9** | **Crop** `image_crop` (sync-bounded, undoable Command) `docs/02`/`docs/03` (README v0.2). | `rust-image-engine` | M2-T8 | Cắt đúng rect; 1 undo step; ngoài biên → `PfError`. | `cargo test`; `/verify`. |
| **M2-T10** | **Basic (non-AI) Background Removal** `docs/03` (README v0.2, FloodFromEdges 3 chế độ) — undoable. (Bản AI ở M10-T3.) | `rust-image-engine` | M2-T8 | Không đục thủng subject cùng màu nền; undoable; golden. | `cargo test`; `/verify`. |
| **M2-T11** | Export PNG `export_png_start` (`RenderTarget=document/layer/selection`, scale nearest, transparent_bg) `docs/02 §8.7`. (Tileset/Godot/Unity đầy đủ ở M7; Alpha chỉ cần PNG.) | `rust-image-engine` + `tauri-bridge` | M2-T1 | PNG mở lại được, pixel khớp buffer (round-trip); path sai → `PfError`. | round-trip `cargo test`; `/dev`. |
| **M2-T12** | **Binary transfer enforcement** (sửa risk blocker): mọi pixel data vào/ra Rust chỉ qua `ArrayBuffer` (`image_layer_snapshot`/`image_source_snapshot`) hoặc `asset://` (original/thumbnail); base64 chỉ payload nhỏ; xác nhận `src/api` đã gỡ `number[]` (M0-T4). | `tauri-bridge` | M2-T2, M0-T4 | `grep` không còn `number[]`/base64 cho pixel; mỗi acceptance chạm buffer trong M2 assert điều này; đo budget trên đường `ArrayBuffer`. | grep + `/check`; bench (M0-T8). |
| **M2-T13** | **[tách sớm]** `documentStore` hydrate + hiển thị ảnh import/convert trên canvas (chỉ cần M2-T2 + canvas M1a). **Đây là node M3-T1/T2/T3 trỏ vào** — không phải toàn bộ UI convert. | `vue-frontend` + `canvas-renderer` | M2-T2, M1a-T5 | Import → thấy trên canvas; buffer non-reactive; typecheck sạch. | `/dev`; `/check`. |
| **M2-T14** | Convert/Export UI: dialog convert (options + progress + cancel), `ExportDialog`, drop-zone + Browse + **Paste Clipboard** + **Import Folder** (README §6.1 đủ 4 phương thức; folder nối `image_import_folder_start`). Progress qua Channel; convert options là state component/transient (không `convertStore`). | `vue-frontend` | M2-T8, M2-T11, M2-T13 | Import(4 cách)→canvas→đổi option→kết quả→export file; buffer không reactive; Vitest action (mock api). | `/verify` luồng thật; `/check`. |
| **M2-T15** | **Chốt Alpha MVP** (Import→Convert→Export PNG). | `/ship` + `spec-reviewer` + `pixelforge-tester` | M2-T1..T14 | Vòng chạy ổn định; perf liên quan đạt (xem §7, hoặc `PENDING native`); `spec-reviewer` hết blocker; `/check` PASS. | `/ship "Alpha MVP"` — checklist DoD. |

---

### M3 — Pixel Editor (Beta)

> **Sửa blocker risk (History ở sai phía IPC):** kiến trúc lại quanh **Rust edit-window** (`docs/05 §4.2`, `docs/02 §8.3.3`). Tool stream **điểm** (không pixel), commit qua `edit_apply(CommandRecord)`; undo/redo là `edit_undo/edit_redo` ở Rust; FE `historyStore` chỉ là `HistoryView` mirror. Chỉ stroke đang-vẽ mới giữ pixel ở overlay FE (optimistic paint, `NFR-PERF-7`). **Bỏ escape-hatch flood-fill ở FE** (risk minor). Bổ sung snap (completeness minor) + a11y keyboard-cursor (completeness major).

```mermaid
graph LR
  H1[T1 Rust edit-window + HistoryView] --> Tools
  R2[T2 overlay + dirty-rect + optimistic] --> Tools
  F3[T3 toolStore state machine] --> Tools
  subgraph Tools[T4 Pencil/Eraser = pattern chuẩn]
    P4[T4]
  end
  P4 --> P5[T5 Picker+Bucket Rust flood_fill]
  P4 --> P6[T6 Brush]
  P4 --> P7[T7 Line/Rect/Ellipse]
  P4 --> S8[T8 Selection]
  S8 --> X9[T9 Move/Flip/Rotate]
  P4 --> M10[T10 Mirror/Symmetry]
  S8 --> C11[T11 Clipboard]; H1 --> C11
  P7 --> SN[T12 Snap]; X9 --> SN
  R2 --> A13[T13 keyboard-cursor a11y]
  X9 --> G14[T14 Beta gate]; M10 --> G14; C11 --> G14; A13 --> G14
```
> **Ghi chú serialize (sequencing minor):** `T4` là điểm chốt — `T5/T6/T7/T8` đều chờ `T4` thiết lập pattern *stroke → CommandRecord*. Đồ thị vẽ rõ cạnh `T4→{T5,T6,T7,T8}`.

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M3-T1** | **Rust edit-window + FE HistoryView:** `edit_apply(CommandRecord)`, `edit_undo`, `edit_redo`, `edit_stroke_begin/push/commit/cancel` (`docs/02 §8.3.3`, `docs/05 §4.2`); stack undo **ở Rust** (delta `PixelPatch`); FE `historyStore` = mirror (labels + `canUndo/Redo` + `transactionDepth`). Tool **stream điểm**, không gửi pixel MB qua JSON. | `rust-image-engine` + `tauri-bridge` + `add-pinia-store` | M2-T13, M1b-T3 | apply→undo round-trip **bit-perfect** (`INV-CMD-1`); Undo đo ở Rust; FE chỉ giữ mirror; delta chỉ theo vùng đổi (`NFR-MEM-4`). | `cargo test` round-trip (`// INV-CMD-1`); Vitest HistoryView; `/verify`. |
| **M3-T2** | Edit canvas overlay + dirty-rect commit + **optimistic local paint** (chỉ stroke đang vẽ giữ pixel FE, `NFR-PERF-7/8`); công thức screen↔image (`INV-COORD-1/2`). | `canvas-renderer` | M2-T13 | Preview không dơ content buffer; commit chỉ redraw dirty-rect; zoom 60fps giữ nguyên; không cấp phát thừa. | `/dev` fps; bench dirty-rect (`NFR-PERF-8`). |
| **M3-T3** | `toolStore` state machine (`onPointerDown/Move/Up`) + shortcut map (mở rộng M1a-T11, chống trùng, `docs/09`). | `vue-frontend` | M2-T13 | Chọn tool đổi active+cursor; shortcut không trùng; khung sẵn cho tool. | Vitest; `/dev`. |
| **M3-T4** | **Pencil + Eraser (pattern chuẩn)**: `edit_stroke_begin`→push điểm→`edit_stroke_commit` = **một `CommandRecord::DrawPixels`**; preview overlay; nút+phím. | `add-editor-tool` | M3-T1, M3-T2, M3-T3 | Vẽ/erase đúng pixel; một stroke = một Command; undo/redo phục hồi; preview không dơ content. | Vitest Command; `/verify` vẽ→undo→redo; `/check`. |
| **M3-T5** | Color Picker + Bucket: **flood fill LUÔN ở Rust** (`src-tauri/src/image/fill.rs` + command trả `CommandRecord`/delta → `edit_apply`); FE chỉ cursor/preview. **Không** nhánh FE-fill (INV-1). | `add-editor-tool` + `add-tauri-command` + `rust-image-engine` | M3-T4 | Picker đúng màu (kể cả alpha); bucket đúng vùng theo tolerance; fill = một Command; fill 4K trong ngân sách bộ nhớ; golden. | `cargo test` golden; Vitest Command; `/verify`. |
| **M3-T6** | Brush (size/shape) trên pattern Pencil. | `add-editor-tool` | M3-T4 | Đổi size/shape đúng vùng; một stroke = một Command; dirty-rect bao đúng. | Vitest; `/verify`. |
| **M3-T7** | Line + Rectangle + Ellipse (preview realtime, Shift constrain, Alt từ tâm `docs/09`); **rasterize dùng chung `raster_ts==raster_rust`** (`INV-RASTER-1`, `docs/11 R9`). | `add-editor-tool` | M3-T4, M3-T2 | Hình rasterize đúng; modifier đúng; mỗi hình = một Command; property test raster khớp. | Vitest raster + property test; `/verify`. |
| **M3-T8** | Selection (Beta = Marquee rect) + `selectionStore` (`docs/06 §4.6`; mask non-reactive nếu lớn). (Lasso/Magic Wand → v0.2/sau.) | `add-editor-tool` + `add-pinia-store` | M3-T4 | Chọn đúng bounds; marquee trên overlay không dơ content; tool tôn trọng selection. | Vitest; `/verify`. |
| **M3-T9** | Move/Flip/Rotate: transform **ở Rust** (`src-tauri/src/image/transform.rs` + command), `GeomOp` **undoable không lưu pixel** (`docs/11 AC-0.2-2`); Move preview overlay. Golden flip/rotate = `exact` (nguyên). | `rust-image-engine` + `add-editor-tool` | M3-T8 | flip H/V + rotate 90/180/270 đúng pixel; move đúng offset; mỗi thao tác 1 Command; transform 4K trong ngân sách. | `cargo test` golden; Vitest Command; `/verify`. |
| **M3-T10** | Mirror + Symmetry (`docs/09 §9`): orbit N-fold → **một Command** gộp; mirror là involution; trục vẽ overlay. | `add-editor-tool` | M3-T4, M3-T2 | Stroke phản chiếu đúng; toàn orbit vào 1 Command; undo phục hồi cả cụm. | Vitest Command; `/verify`. |
| **M3-T11** | Clipboard Copy/Cut/Paste/Duplicate (`clipboardStore` buffer non-reactive); Cut/Paste/Duplicate qua `edit_apply` = Command; paste ngoài biên clip đúng; phím `docs/09`. | `add-pinia-store` + `vue-frontend` | M3-T8, M3-T1 | copy→paste tái tạo đúng; mỗi thao tác undoable; Vitest round-trip. | Vitest; `/verify`. |
| **M3-T12** | **Snap-to-grid/pixel** (README §7) toggle, cắm vào shape/move/selection. | `vue-frontend` | M3-T7, M3-T9 | Bật snap → endpoint/move bám lưới/pixel; tắt = tự do. | `/verify`; Vitest. |
| **M3-T13** | **Canvas keyboard-cursor mode** (`NFR-A11Y-3`): arrow-move con trỏ pixel + Space-draw + live-region đọc toạ độ. | `canvas-renderer` + `vue-frontend` | M3-T2 | Điều khiển bàn phím vẽ được; live-region đọc toạ độ; e2e a11y. | `/verify` bàn phím; e2e a11y (M0-T7). |
| **M3-T14** | **Chốt Beta Editor.** | `/ship` + `spec-reviewer` + `pixelforge-tester` | M3-T1..T13 | Mọi tool end-to-end; Undo (Rust) + Zoom 60fps + Memory trong budget; `spec-reviewer` hết blocker (nhấn: một stroke = một Command; undo ở Rust; buffer non-reactive; canvas-only). | `/ship "Beta Editor"`. |

---

### M4 — Palette System

> Tham chiếu `docs/02 §8.4` (13 command), `docs/03 §6/§9`. Store canonical = `paletteStore` (`'palette'`). Track A nút cổ chai — xem §3.3.

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M4-T1** | Palette core Rust ops (`add/remove/set_entry`, `sort`+remap, `merge_similar` ΔE_OK, `replace_color`) — op đụng pixel trả `CommandRecord`/`EditResult` (delta, INV-4). | `rust-image-engine` (`add-image-algorithm`) | M2-T5, M3-T1 | merge giảm entry+remap đúng; sort giữ màu hiển thị; replace chỉ đổi pixel trong tolerance; `Result<_, PfError>`. | `cargo test` golden; `/check`. |
| **M4-T2** | `palette_extract_start` async (`Quantizer::build_palette`, `Channel`+cancel). | `rust-image-engine` | M4-T1, M0-T8 | ≤ `MAX_PALETTE_COLORS(256)`; extract 4K trong budget (§7); cancel sạch. | `cargo test` (seed); bench; `/check`. |
| **M4-T3** | Import/Export GPL/HEX/JSON (`palette/io.rs`), lỗi `palette-unsupported-format`/`io`. | `rust-image-engine` | M4-T1 | round-trip 3 định dạng giữ màu+thứ tự; file rác → `PfError`. | `cargo test` fixtures. |
| **M4-T4** | 13 command `palette_*` (`docs/02 §8.4`) + wrapper `src/api/palette.ts` (kiểu 2 chiều). | `tauri-bridge` (`add-tauri-command`) | M4-T1..T3 | Gọi được từ FE; `_start` trả `TaskHandle`; INV-6 (không `invoke` ngoài api). | `typecheck`; integration; `/check`. |
| **M4-T5** | `paletteStore` (`docs/06 §4.4`): `palettes`, `activePaletteId`, favorite; entries nhỏ reactive an toàn; **không** buffer lớn vào reactive. | `add-pinia-store` | M4-T4 | State khớp command; cập nhật qua `EditResult`; không `Uint8ClampedArray` lớn vào reactive. | Vitest; `typecheck`. |
| **M4-T6** | Palette panel UI (`SwatchGrid/SortMenu/MergeDialog/ReplaceColorDialog/ExtractDialog`) — i18n keys. | `vue-frontend` | M4-T5, M1a-T8 | add/remove/sort/merge/replace/favorite/extract qua store; progress+cancel extract. | `/dev`; `/verify`. |
| **M4-T7** | Palette Library + Favorite persistence (`palette/library.rs` app-data JSON). | `rust-image-engine` + `vue-frontend` | M4-T4, M4-T6 | favorite → còn sau restart; áp từ Library vào document. | `/verify` restart; test persistence. |
| **M4-T8** | Test M4 (golden extract seed, merge/sort/replace; round-trip io; vitest store/component; invariant-named). | `pixelforge-tester` | M4-T1..T7 | Thuật toán có test; suite xanh; `check-invariant-coverage` phủ INV-PAL. | `/check`. |
| **M4-T9** | **Ship M4.** | `spec-reviewer` (`/ship`) | M4-T1..T8 | DoD PASS; INV-1/3/4/6 giữ; undo palette op < 50ms (`NFR`, hoặc `PENDING native`). | `/ship palette-system`. |

---

### M5 — Tileset Editor

> Tham chiếu `docs/07 §2,§3,§4,§6`, `docs/02 §8.5`. **Terrain/Autotile (bitmask) = PLUGIN**, hoãn v0.3/M9-M10 (không phá plugin-hoá). **Ưu tiên M5-T1** (tiền đề M7-T1).

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M5-T1** | Tileset core: `GridSpec` (origin/spacing), `columns/rows/tile_rect`, stable `TileId` (`IdAllocator`), `create/set_grid`, tile tools (`duplicate/delete/rename/set_transform/move`) — phân biệt metadata-only (flip/rotate = tham chiếu, **không đụng pixel**) vs pixel-affecting; phát `CommandRecord`. | `rust-image-engine` | M1b-T1, M3-T1 | `columns/rows` khớp `INV-TILE-2`; TileId không tái dùng (`INV-TS-ID-1`); flip/rotate không cham pixel; tool round-trip bit-perfect (`INV-CMD-1`). | `cargo test` (grid edge, do-undo-redo); `/check`. |
| **M5-T2** | Seamless/Wraparound (`sample_wrapped` toroidal, `seam_report` ΔE_OK) + buffer NxN cho `tileset_seamless_preview`. | `rust-image-engine` | M5-T1, M2-T5 | tile tileable → `seamless==true`; lệch → false + hotspot; buffer NxN đúng `repeat`. | `cargo test` (2 fixture). |
| **M5-T3** | 10 command `tileset_*` (`docs/02 §8.5`) + wrapper `src/api/tileset.ts`; `seamless_preview` trả `ArrayBuffer`. | `tauri-bridge` (`add-tauri-command`) | M5-T1, M5-T2 | Kiểu 2 chiều; `tileset-non-divisible`/`out-of-grid` map đúng TS; INV-6. | `typecheck`; integration; `/check`. |
| **M5-T4** | Mở rộng undo cho tileset (`CommandRecord::{AddTile/RemoveTile/SetGrid/RenameTile/SetTileTransform/MoveTile}`, `GridSnapshot`) `docs/07 §6.2`; pixel-affecting gộp meta+`DrawPixels` trong 1 transaction. | `rust-image-engine` + `tauri-bridge` | M5-T1, M5-T3, M3-T1 | undo/redo khôi phục meta+pixel; duplicate/move = 1 undo; không snapshot cả tile (INV-4). | `cargo test` do-undo-redo; `/verify`. |
| **M5-T5** | `tilesetStore` (`docs/06 §4.5`): tilesets, selection, grid, tags/properties/search (metadata reactive); atlas/buffer `shallowRef`/`markRaw`. | `add-pinia-store` | M5-T3 | State khớp command; buffer non-reactive. | Vitest; `typecheck`. |
| **M5-T6** | Tileset panel UI (`GridConfig/TileList/TileProperties/TileSearch/SeamlessPreviewPanel`, Tile Replace) — i18n. | `vue-frontend` | M5-T5, M5-T2 | select/rename/flip/rotate/duplicate/delete/move chạy; tags+search lọc; seam report hiện. | `/dev`; `/verify`. |
| **M5-T7** | Canvas render tileset (grid overlay theo `GridSpec`, highlight tile, blit NxN toroidal) — chỉ `<canvas>` (INV-2). | `canvas-renderer` | M5-T2, M5-T5 | overlay khớp `tile_rect`; seamless lát liền mạch; zoom/pan 60fps. | `/dev` (visual+fps). |
| **M5-T8** | Test M5 (golden grid/tools/seam; vitest store/component; invariant-named INV-TILE-1/2',INV-SEAM-1). | `pixelforge-tester` | M5-T1..T7 | Có test; suite xanh; invariant-cov. | `/check`. |
| **M5-T9** | **Ship M5.** | `spec-reviewer` (`/ship`) | M5-T1..T8 | DoD PASS; INV-1/2/3/4/5/6; undo tile < 50ms, zoom 60fps (hoặc `PENDING native`). | `/ship tileset-editor`. |

---

### M6 — Sprite Sheet

> Tham chiếu `docs/07 §5`, `docs/02 §8.6`. Độc lập M4/M5 về dữ liệu nhưng chia sẻ Track A/tauri-bridge (xem §3.3).

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M6-T1** | Slice core: connected-components union-find (4/8-conn) trên alpha, bounding box, `merge_overlapping`, `sort_reading_order`, `min_area`. | `rust-image-engine` (`add-image-algorithm`) | M1b-T1 | N sprite rời → N `Rect`; conn 8 gộp chéo/4 tách; reading order ổn định; guard `MAX_SLICE_COMPONENTS`. | `cargo test` fixture; `/check`. |
| **M6-T2** | Manual slice + detect transparent/bbox + dedup (`content_hash`, memcmp verify, `docs/11 R19`) + `pack_shelf`/atlas (padding/extrude). | `rust-image-engine` | M6-T1 | manual grid đúng cell; dedup gộp trùng y hệt; atlas ≤ `MAX_ATLAS_DIM(4096)` else `PfError::Limit`. | `cargo test` (dedup, pack không chồng). |
| **M6-T3** | Command `spritesheet_*` (`docs/02 §8.6`, auto async) + wrapper `src/api/spritesheet.ts`. | `tauri-bridge` (`add-tauri-command`) | M6-T1, M6-T2 | Gọi được; auto slice async+progress+cancel; INV-6. | `typecheck`; integration; `/check`. |
| **M6-T4** | `spritesheet` store + rename/batch-rename (pattern token, thuần metadata FE). | `vue-frontend` (`add-pinia-store`) | M6-T3 | batch rename theo index đúng; rename đơn. | Vitest; `typecheck`. |
| **M6-T5** | UI panel (`SlicePanel/RegionList/SlicePreview`) — i18n. | `vue-frontend` | M6-T4 | auto/manual + rename + preview qua store; progress auto slice. | `/dev`; `/verify`. |
| **M6-T6** | Canvas overlay slice (khung `Rect` + index, highlight) — INV-2. | `canvas-renderer` | M6-T3, M6-T5 | khung khớp slice; redraw 60fps. | `/dev` (visual). |
| **M6-T7** | Test M6 (golden CC/pack; vitest batch-rename; invariant INV-SLICE/PACK/DEDUP). | `pixelforge-tester` | M6-T1..T6 | Có test; suite xanh. | `/check`. |
| **M6-T8** | **Ship M6.** | `spec-reviewer` (`/ship`) | M6-T1..T7 | DoD PASS; INV-1/2/6; auto slice 4K ≤ 300ms (`docs/11`, hoặc `PENDING native`). | `/ship sprite-sheet`. |

---

### M7 — Export System (điểm hội tụ)

> Tham chiếu `docs/02 §8.7`, `docs/07 §8`. Phụ thuộc M5 (tileset bake), M6 (atlas), M4 (palette). Làm **sau cùng** trong dải Beta→RC.

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M7-T1** | Export core: PNG (`RenderTarget`, scale nearest) + bake tileset atlas + `TilesetMetadata` (`docs/07 §8`) — **bake `TileTransform` chỉ ở export** (`INV-COORD-1`). | `rust-image-engine` | M5-T1, M2-T11 | PNG đúng scale; transform bake đúng (R90/R270 hoán cạnh); metadata hợp schema; y-flip chỉ ở export. | `cargo test` (golden PNG, JSON schema, bake vs sample). |
| **M7-T2** | Godot + Unity metadata writers (`GodotJson`/`UnityJson`). `.tres/.meta` = future. | `rust-image-engine` | M7-T1 | JSON đủ field engine cần; nạp thử engine mẫu không lỗi. | `cargo test` schema; `/verify` (Godot/Unity mẫu). |
| **M7-T3** | Generic: sprite sheet atlas (M6 placements) + palette export (dùng M4-T3) + project package `.pxf` (bundle). | `rust-image-engine` + `tauri-bridge` | M7-T1, M6-T2, M4-T3 | atlas+metadata khớp placements; palette byte-identical M4-T3; `.pxf` mở lại được. | `cargo test` + round-trip. |
| **M7-T4** | Command `export_*_start` (async, progress+cancel) `docs/02 §8.7` + wrapper `src/api/export.ts`. | `tauri-bridge` (`add-tauri-command`) | M7-T1..T3 | Kiểu 2 chiều; `TaskHandle`+progress+cancel; `ExportResult.files` đúng; INV-6. | `typecheck`; integration; `/check`. |
| **M7-T5** | `exportStore` (`docs/06 §4.11`, progress/isExporting) + Export UI (`ExportDialog/BatchExportPanel`) — i18n. | `vue-frontend` | M7-T4 | xuất từng target; progress+cancel; lỗi `io/encode-*` rõ (qua error surface M1a-T7). | `/dev`; `/verify` xuất thật. |
| **M7-T6** | Test + perf M7 (golden PNG, JSON schema, round-trip `.pxf`, bench export). | `pixelforge-tester` | M7-T1..T5 | Có test; suite xanh; Export ≤ 2s (`NFR`, §7); Memory trong budget. | `/check` + bench. |
| **M7-T7** | **Ship M7.** | `spec-reviewer` (`/ship`) | M7-T1..T6 | DoD PASS; INV-1/6 + INV-COORD-1 (flip chỉ export); perf đạt (hoặc `PENDING native`). | `/ship export-system`. |

---

### M8 — Batch Processing (RC)

> **Sửa sequencing major:** `M8-T5/T6/T7` **đều thêm phụ thuộc `M8-T3`** (Preset Pipeline) đồng bộ với `M8-T4`.

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M8-T1** | Batch job model + queue engine Rust (`batch/{mod,job,queue}.rs`), `rayon` bounded concurrency, progress+cancel, `JobId` via IdAllocator. | `rust-image-engine` | pipeline M2 | 100 file mock; item lỗi cô lập; cancel < 500ms; test queue/cancel/partial-fail. | `cargo test batch::`; `/check`. |
| **M8-T2** | Batch IPC (`batch_start/cancel/status`) + event có kiểu (`docs/02`) + `src/api/batch.ts`. | `tauri-bridge` (`add-tauri-command`) | M8-T1 | Kiểu Rust↔TS 1-1; FE nhận đủ event; INV-6. | `/check`; `/dev` devtools. |
| **M8-T3** | Preset Pipeline (`batch/preset.rs`, `.pfpreset` versioned/migrate `docs/01 §7.4`) — tiền thân `registerConvertStage`(M9)/AI stage(M10-T5). | `rust-image-engine` + `spec-reviewer` | M8-T1 | round-trip save→load→run byte-identical với thủ công; migrate v1→v2. | golden pipeline; `cargo test`. |
| **M8-T4** | Batch Convert (queue+preset → convert stage). | `rust-image-engine` | M8-T2, **M8-T3** | 50 ảnh 4K xong; mỗi ảnh không tệ hơn single-file; output nhất quán. | perf test (p50/p95)+golden. |
| **M8-T5** | Batch Resize (stage preset). | `rust-image-engine` | M8-T2, **M8-T3** | đủ 4 thuật toán; kích thước đúng; golden. | `cargo test`; `/verify`. |
| **M8-T6** | Batch Palette (apply/extract per-image, lock chung). | `rust-image-engine` | M8-T2, **M8-T3** | 1 palette chung → màu nhất quán; ≤ `MAX_PALETTE_COLORS`. | golden; `/check`. |
| **M8-T7** | Batch Export (đa định dạng, template thư mục, dùng M7). | `rust-image-engine` + `tauri-bridge` | M8-T2, **M8-T3**, M7 | export N/định dạng ≤ 2s/ảnh; file mở được Godot/Unity mock. | integration; `/verify`. |
| **M8-T8** | Batch Rename (`batch/rename.rs`, token `{name}/{index}/{w}x{h}`, chống trùng/ghi đè). | `rust-image-engine` | M8-T2 | không trùng/ghi đè ngoài scope; test token+collision. | `cargo test`; `/check`. |
| **M8-T9** | Batch UI (`batch` store metadata-only + `BatchPanel.vue`) — i18n, INV-3. | `vue-frontend` (`add-pinia-store`) | M8-T2 + ≥1 op | progress realtime; cancel; không `ImageData` lớn vào reactive. | `/dev`; Vitest; `/check`. |
| **M8-T10** | Perf & memory validation (200 ảnh, streaming, leak test). | `pixelforge-tester` | M8-T4..T9 | Memory peak trong budget (§7); không leak sau 3 lần (`NFR-MEM-5`); p50/p95. | perf/memory suite; baseline. |

---

### M9 — Plugin System (RC → Stable)

> **Sửa risk minor:** `M9-T0` = **phê chuẩn ADR 3-tier có sẵn `docs/08`** (native cdylib = Tier FirstParty-signed; WASM = default third-party compute; JS Worker = UI), **không** tái tranh luận. Thêm **ABI + cross-platform loader spike** trước M9-T6.

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M9-T0** | Ratify ADR 3-tier (`docs/08 §5.2, §11.3`), ghi ma trận "loại plugin → trust tier → capability"; đồng bộ PLAN.md ("Rust Dynamic Library" = kênh FirstParty). | `spec-reviewer` | — | ADR duyệt; hết mâu thuẫn PLAN↔docs/08; INV-PLUG-* không vi phạm. | review chéo; checklist INV. |
| **M9-T1** | Freeze Host API v1.0 (`PluginContext`, `register*`, `EngineApi` `docs/08 §6`) + kiểu Rust↔TS `@pixelforge/plugin-api`; `SUPPORTED_PLUGIN_API=">=1.0.0 <2.0.0"`. | `spec-reviewer` + `tauri-bridge` | M9-T0 | mọi extension point có kiểu 2 bên; API đóng băng (bump theo §10.2); snapshot d.ts baseline. | `/check` typecheck; contract review. |
| **M9-T2** | Manifest schema + validation + IdAllocator + `is_compatible()` (`docs/08 §3,§10.1`). | `rust-image-engine` + `tauri-bridge` | M9-T1 | manifest sai bị từ chối error-code miền plugin; apiVersion 2.x reject; compat matrix. | `cargo test plugin::manifest/compat`. |
| **M9-T3** | Plugin host + lifecycle FSM + watchdog (`PLUGIN_*_TIMEOUT_MS`, `docs/08 §4,§5.5`). | `tauri-bridge` | M9-T2 | activate quá timeout huỷ+log; deactivate giải phóng 100% contribution. | `cargo test plugin::lifecycle`; `/verify`. |
| **M9-T4** | Capability model + `CapabilityGuard` + Tauri mapping (deny-by-default, no ambient authority, `docs/08 §5.3-5.4`, `NFR-SEC-3`). | `tauri-bridge` + `spec-reviewer` | M9-T3 | truy cập ngoài scope bị chặn (path traversal, host ngoài allowlist); cap ⊆ quyền webview; negative test. | `cargo test plugin::capability`; security review. |
| **M9-T5** | Signature Ed25519 + trust tiers (`docs/08 §11.2`). | `rust-image-engine` | M9-T4 | tamper→fail; no-sig→ThirdParty; app key→FirstParty. | `cargo test plugin::signature`. |
| **M9-T5b** | **ABI + cross-platform loader spike** (C-ABI/versioned struct; macOS sign/notarize dylib; per-target fragility) trước khi build loader. | `rust-image-engine` + `spec-reviewer` | M9-T4, M9-T5 | tài liệu ABI + rủi ro per-OS; quyết định phạm vi loader. | spike report; review. |
| **M9-T6** | Native cdylib loader (dlopen) — **chỉ** FirstParty + `allow_native_plugins`; ThirdParty native → `plugin-native-forbidden`. | `rust-image-engine` | M9-T5b | first-party ký load được; third-party chặn; crash cô lập/log. | `cargo test plugin::native`; `/verify`. |
| **M9-T7** | WASM compute host (wasmtime, fuel/epoch/memory cap) — kênh compute chuẩn third-party (`docs/08 §7.2`). | `rust-image-engine` | M9-T4 | vượt fuel→trap `PfError::Plugin` (không treo); mem ≤ cap; deterministic. | `cargo test plugin::wasm`. |
| **M9-T8** | JS/TS Web Worker host + `register*` (`docs/08 §6`): `registerTool` (qua Command, INV-4/INV-PLUG-1), `registerPanel` (`PanelCanvas`, INV-2), `registerCommand`, hooks; auto-dispose. | `vue-frontend` + `tauri-bridge` + `canvas-renderer` | M9-T1, M9-T3 | tool plugin vẽ qua `CommandRecord` (undo); panel không pixel-DOM; worker off-main-thread. | Vitest worker; `/verify`. |
| **M9-T9** | `EngineApi` (tập con IPC an toàn, allowlist message, không raw `invoke`) `docs/08 §6.7`. | `tauri-bridge` | M9-T4, M9-T8 | plugin không gọi command ngoài allowlist; ghi buffer qua Command (INV-PLUG-1). | `cargo test`+Vitest; security review. |
| **M9-T10** | Plugin SDK `@pixelforge/plugin-api` (d.ts + template + quickstart `docs/08 §9`). | `vue-frontend` + `spec-reviewer` | M9-T1, M9-T8 | dev ngoài dựng "hello tool" chạy; d.ts khớp `HOST_API_VERSION`; `@deprecated` đúng §10.3. | build template→load `/dev`; typecheck. |
| **M9-T11** | Dogfood: viết lại 1 core feature thành internal plugin (INV-5, `docs/08 §8`). | `rust-image-engine` + `vue-frontend` | M9-T8, (M9-T6\|M9-T7) | output plugin == core (byte-identical golden); không sửa Core Engine. | golden core vs plugin; `/check`. |
| **M9-T12** | Plugin Manager UI (`plugins` store + `PluginManager.vue`, consent capability theo tier). | `vue-frontend` | M9-T3, M9-T4, M9-T5 | ThirdParty cảnh báo + prompt từng cap nhạy cảm; bật/tắt đúng lifecycle. | `/dev` consent flow; Vitest. |
| **M9-T13** | Security + versioning + fuzz gate (`docs/08 §10.2,§11`, `docs/11 §6`). | `spec-reviewer` + `pixelforge-tester` | M9-T1..T12 | INV-PLUG-1..8 có test enforce; fuzz không ra path traversal/RCE; traceability rủi ro→test. | `/check` full + fuzz; sign-off; `/ship`. |

---

### M10 — AI Features (Future)

> **Sửa sequencing major (thiếu dep host extension-point):** MỌI feature AI kế thừa phụ thuộc **M9-T1 (API freeze) + M9-T4 (capability) + M9-T8 (register* host) + M10-T0 (infer)**; feature dùng convert-stage/palette-op/generator còn cần đúng host tương ứng (M9-T7/T8). Local/offline-first mặc định (`PLAN.md`, `docs/08 §9.1`).

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M10-T0** | AI runtime host `infer` (`ort`/`candle`, EP CPU/GPU, model từ `plugin://<id>/models/**` cap `model`, offline-first). | `rust-image-engine` | M9-T4, (M9-T6\|M9-T7) | model ONNX chạy offline; GPU EP khi cap bật, fallback CPU; **0 egress khi không cấp `network`**. | `cargo test ai::infer`; network sandbox test. |
| **M10-T1** | Pixel Cleanup (`registerConvertStage`/filter; áp qua Command). | `rust-image-engine` | M10-T0, **M9-T8** | giảm nhiễu không phá edge; undoable (INV-4); local. | golden before/after; `/verify`. |
| **M10-T2** | Smart Palette (`registerPaletteOp`, ≤ `MAX_PALETTE_COLORS`). | `rust-image-engine` | M10-T0, **M9-T8**, palette (M4) | palette hợp lệ, tái lập với seed; local. | determinism+validity; `/verify`. |
| **M10-T3** | Background Removal AI (segmentation filter; alpha mask; Command). | `rust-image-engine` | M10-T0, **M9-T8** | mask IoU ≥ ngưỡng; undoable; offline. | golden mask IoU; `/verify`. |
| **M10-T4** | AI Upscale (super-resolution; compute nặng ở host `infer`; cap `model`/`gpu`). | `rust-image-engine` + `vue-frontend` | M10-T0, **M9-T8** | upscale Nx đúng kích thước; progress+cancel; offline khi có model local. | `/verify`+cancel; perf. |
| **M10-T5** | AI Pixel Conversion (`registerConvertStage`, tích hợp Preset M8-T3). | `rust-image-engine` | M10-T0, M8-T3, M9-T8/T7 | stage chạy đơn lẻ + trong batch; deterministic seed; xử lý ở Rust host. | golden; batch e2e; `/verify`. |
| **M10-T6** | Auto Tile Generator (`registerCommand`/generator; ghi tileset qua `EngineApi` IdAllocator; seamless). | `rust-image-engine` + `canvas-renderer` | M10-T0, **M9-T8**, tileset (M5) | tileset seamless; TileId qua IdAllocator; không phá Tileset core. | `/verify`+seamless; golden tileset. |
| **M10-T7** | Privacy/offline-first audit + batch integration gate. | `spec-reviewer` + `pixelforge-tester` | M10-T1..T6, M8-T10 | 0 egress ngoài allowlist đã consent; AI trong batch trong Memory budget; báo cáo ranh giới local/remote. | network sandbox+memory; `/ship`. |

---

### M11 — Reliability & Distribution (Stable) — bổ sung theo critic:completeness

> Nhận các deliverable v1.0 **bắt buộc** mà bản thảo bỏ sót: autosave/crash-recovery **hoàn chỉnh** (không chỉ scaffold), auto-update, packaging/signing, i18n/a11y completion, telemetry. (M1-T18 autosave-scaffold cũ **đã bỏ khỏi M1** — dời về đây, `docs/11 §4.0` nói MVP chưa cần.)

| id | task | owner | phụ thuộc | acceptance | verify |
|----|------|-------|-----------|------------|--------|
| **M11-T1** | Autosave (`NFR-REL-1`): 60s idle-debounced ≥2s, ghi vào **recovery dir riêng** (không đè project user); tích hợp history autosave (`docs/05 §11`). | `rust-image-engine` + `vue-frontend` | M1b-T3 | autosave đúng interval khi dirty+idle; không đè bundle chính; không chặn UI. | integration test; `/verify`. |
| **M11-T2** | Atomic bundle write (`INV-FS-1/2`): assets trước, `project.json` temp+rename sau; fault-injection kill-during-write (`NFR-REL-3`). | `rust-image-engine` + `pixelforge-tester` | M1b-T2 | kill giữa write → bundle nguyên vẹn, không file rác (100%). | fault-injection (`docs/10 §4.7`). |
| **M11-T3** | Crash recovery (`session.lock` + journal + recovery dialog, `NFR-REL-2`). | `rust-image-engine` + `vue-frontend` | M11-T1, M11-T2 | ≥ 99% phiên khôi phục tới autosave gần nhất; dialog phục hồi. | fault-injection + telemetry test. |
| **M11-T4** | Auto-update (`tauri-plugin-updater`, `docs/10 §7.5,§8.3`): embed pubkey, manifest ký (minisign/Tauri), check startup + 24h, opt-out, verify chữ ký trước cài. | `tauri-bridge` + `spec-reviewer` | M0-T6 | update giả mạo bị từ chối; check 24h/startup + opt-out; test signature. | integration; release job. |
| **M11-T5** | Packaging/signing (`docs/10 §8.1-8.2`): mac universal `.dmg/.app` codesign(Developer ID)+notarytool+staple (gate `NFR-BUILD-2` spctl/codesign); Linux `.AppImage/.deb`; upload updater manifest. | `tauri-bridge` | M11-T4 | artifact pass Gatekeeper spctl + `codesign --verify --deep --strict`; else release fail; Linux packages build. | release workflow gate `NFR-BUILD-2`. |
| **M11-T6** | i18n/a11y **completion**: full vi/en, WCAG AA toàn app, keyboard-cursor verified, axe e2e (`NFR-A11Y-1/2/3`, `NFR-I18N-1/2`). | `vue-frontend` + `pixelforge-tester` | M1a-T8, M1a-T9, M3-T13 | 100% string i18n; axe pass; e2e a11y core-action keyboard. | axe e2e; i18n coverage. |
| **M11-T7** | Telemetry opt-in (tắt mặc định, anonymous aggregate) (`docs/11 Q8`). | `spec-reviewer` | M11-T3 | tắt mặc định; opt-in rõ ràng; anonymous. | privacy review. |
| **M11-T8** | **Stable gate `/ship`.** | `spec-reviewer` + `pixelforge-tester` | M11-T1..T7 | **Toàn bộ `hard` NFR gate xanh**; 6 bất biến; release ký + verify. | `/ship "v1.0 Stable"`. |

---

## 5. SPRINT 1 (2 tuần) — checklist hành động NGAY

> Mục tiêu: **scaffold chạy được + import PNG hiện lên canvas + convert cơ bản**. Ưu tiên nhánh FE-verifiable (chạy bằng `npm` ngay), song song đề nghị người dùng cài Rust để mở khoá nhánh native. Mỗi dòng tick được.

### Tuần 1 — Nền tảng chạy được (M0 + đầu M1a)

- [ ] **(M0-T0, USER)** Cài `rustup` + Rust stable + `webkit2gtk` (Linux). Xác nhận `cargo --version`.
- [ ] **(M0-T1)** `spec-reviewer` kiểm kê scaffold, xác nhận đúng §1.3 (không giả định greenfield).
- [ ] **(M0-T2)** `tauri init` tạo `src-tauri/{Cargo.toml,tauri.conf.json,build.rs,src/{lib.rs,main.rs}}` + module tree; **không** re-run `npm create vite`.
- [ ] **(M0-T2)** Thêm **ESLint flat config + Prettier**; xác nhận `npm run lint` chạy hết lỗi cấu hình.
- [ ] **(M0-T3)** `git init` + `.gitignore` + commit Conventional đầu tiên + `gh repo create` + push + branch protection.
- [ ] **(M0-T4)** Viết lại `src/api`: **gỡ `convert_image` + `Array.from(bytes)`→`number[]`**; đổi sang tên/hợp đồng `docs/02` (`image_import`, `image_convert_start`) + helper `Channel`/`ArrayBuffer`; ESLint cấm `invoke()` ngoài `src/api`.
- [ ] **(M0-T5)** Script `check-invariant-coverage` + i18n no-raw lint cắm vào `/check`.
- [ ] **(M0-T6)** CI GitHub Actions matrix mac+Linux (FE + Rust jobs) xanh; PR vi phạm → đỏ.
- [ ] **(M1a-T1)** Đổi `viewportStore`→`canvasStore` (`'canvas'`); `documentStore` bỏ sở hữu buffer (chuyển pixelCache sang `canvasStore` non-reactive). `spec-reviewer` xác nhận 12-store disjoint.
- [ ] **(M1a-T8)** Cài `vue-i18n` + catalog `vi/en` khởi tạo; no-raw gate xanh.

### Tuần 2 — Import PNG lên canvas + convert cơ bản

- [ ] **(M1a-T2/T3)** `documentStore` projection (metadata+revision) + `canvasStore` (viewport+pixelCache non-reactive) + Vitest `// INV-STATE-1`.
- [ ] **(M1a-T4/T5)** `PixelRenderer` (nearest, DPR, overlay grid/checker) + pointer + `CanvasView.vue`; checker 4×4 pixel-perfect 1x/8x.
- [ ] **(M1a-T6)** App Shell layout tối thiểu (toolbar/canvas/sidebar/status).
- [ ] **(M2-T1)** `rust-image-engine`: types + 3 trait + registry + `PfError` (compile, clippy sạch).
- [ ] **(M2-T2)** `image_import` decode PNG/JPG + guard `decode-too-large`; trả buffer qua `ArrayBuffer`.
- [ ] **(M2-T13)** Nối `image_import` → `documentStore` hydrate → **PNG hiện lên canvas** (drop-zone/browse). *(Mốc demo Sprint 1.)*
- [ ] **(M2-T3/T7 tối thiểu)** Resize Nearest + dither None/Floyd; đủ cho convert cơ bản.
- [ ] **(M2-T8 tối thiểu)** `image_convert_start` (resize→quantize→dither) + `Channel` progress → **convert cơ bản chạy**, kết quả hiện trên canvas.
- [ ] **(M2-T12)** Xác nhận `grep` không còn `number[]`/base64 cho pixel.
- [ ] **Chốt Sprint 1:** `/dev` (native nếu có Rust, hoặc UI-only), `/check` FE xanh, CI xanh 2 OS. Ghi rõ mục nào `PENDING (native)`.

> **Nếu Rust chưa sẵn cuối Sprint 1:** demo import+convert bằng `/dev` UI-only với mock `src/api` (trả `ArrayBuffer` tĩnh); đánh dấu decode/convert thật + perf là `PENDING (native)`; các phần Rust verify qua CI khi M0-T0 xong.

---

## 6. Risk Register

> Gồm rủi ro triển khai, rủi ro từ critics (issue minor xử-lý-hoặc-ghi-nhận), và trích rủi ro kỹ thuật `docs/11 §3.1`.

| # | Rủi ro | Ảnh hưởng | Xác suất | Giảm thiểu | Milestone |
|---|--------|-----------|----------|------------|-----------|
| RR-1 | **Chưa có Rust/tauri toolchain** → đường găng Rust-gated chặn, phát hiện muộn | Cao | Cao | M0-T0 xếp đầu lịch (owner=user); dồn nhánh FE-only; verify Rust qua CI | M0, M1b |
| RR-2 | **Scaffold một phần** re-scaffold gây xung đột/clobber (`npm create vite`) | Cao | Trung | Guard `scaffold-project` AND→OR; M0-T2 chỉ *bổ sung* phần thiếu, không re-init | M0-T2 |
| RR-3 | **`number[]`/base64 cho pixel** phá budget (Import<1s, Convert4K, Mem<500MB) | Cao | Cao (đang có trong code) | M0-T4 gỡ ngay; M2-T12 enforce `ArrayBuffer`; acceptance assert no-`number[]` | M0-T4, M2 |
| RR-4 | **Undo/History đặt sai phía IPC** (FE giữ delta) vi phạm INV-1/ARCH-1 | Cao | Cao (bản thảo cũ) | Kiến trúc M3 quanh Rust edit-window; FE = HistoryView mirror | M3-T1 |
| RR-5 | **State ownership lệch docs/06** (buffer trong documentStore, viewportStore) | Cao | Cao (đang có) | M1a-T1 remap 12-store canonical; spec-reviewer gate M1 | M1a-T1 |
| RR-6 | **Thiếu Layer/Cel model** → tool editor không có nền tảng | Cao | Trung | M1b-T1 Document canonical Rust (1 layer/1 cel ngay v0.1) | M1b, M3 |
| RR-7 | **git/GitHub chưa có** → CI/PR acceptance bất khả thi | Cao | Cao (đang có) | M0-T3 bootstrap git+remote+branch protection trước M0-T6 | M0-T3 |
| RR-8 | **i18n/a11y hard-gate bỏ sót** → retrofit tốn kém, fail CI | Cao | Trung | M1a-T8/T9 foundation + no-raw/axe gate từ đầu; M11-T6 completion | M1a, M11 |
| RR-9 | **Perf đo tay, không gate CI** → regression lọt | Trung | Cao | M0-T8 criterion + bench-baseline.json + p95>10% gate; `PENDING native` cho tới khi có Rust | M0-T8 |
| RR-10 | **Autosave/recovery + auto-update + packaging bỏ sót** khỏi mọi milestone | Cao | Cao (bản thảo cũ) | Thêm M11 (Reliability & Distribution) đầy đủ NFR-REL/BUILD | M11 |
| RR-11 | **Golden-image float không ổn định** giữa mac/Linux (Lanczos/Bicubic/k-means) — `docs/11 R5` | Trung | Cao | Chế độ `exact` chỉ cho nguyên/deterministic; `perceptual` tolerance cho float; seed cố định | M2, M3 |
| RR-12 | **Canvas2D không đạt 60fps WebKitGTK** ảnh lớn — `docs/11 R1` | Cao | Trung | dirty-rect, composite cache, viewport culling, `IRenderer` để lắp WebGL2; gate NFR-PERF-6 REF-LNX | M1a, M3 |
| RR-13 | **Plugin native cdylib cross-platform** (ABI, notarization) — `docs/11 R2`; *(critic:risk minor)* | Cao | Trung | M9-T0 ratify 3-tier; M9-T5b ABI spike; native chỉ FirstParty-signed; WASM default | M9 |
| RR-14 | **M2-T11 cũ node UI khổng lồ** serialize M3 foundation *(critic:sequencing major)* | Trung | — | Đã tách: M2-T13 (hiển thị sớm) ≠ M2-T14 (dialog); M3-T1/2/3 trỏ M2-T13 | M2, M3 |
| RR-15 | **M8 stage ops thiếu dep Preset** *(critic:sequencing major)* | Trung | — | Đã thêm M8-T3 vào phụ thuộc M8-T5/T6/T7 | M8 |
| RR-16 | **M10 AI thiếu dep M9-T8** host extension-point *(critic:sequencing major)* | Trung | — | Đã thêm M9-T8 vào M10-T1/2/3/6; header M10 nêu deps kế thừa | M10 |
| RR-17 | **Wave-1 M1-T9 theme phụ thuộc shell** *(critic:sequencing minor)* | Thấp | — | Theme gộp `uiStore` (M1a-T7) sau shell (M1a-T6) — hết mâu thuẫn wave | M1a |
| RR-18 | **M3 tool parallelism quá lời** (T4 là chokepoint) *(critic:sequencing minor)* | Thấp | — | Đồ thị M3 vẽ cạnh `T4→{T5,T6,T7,T8}`; T4 là điểm serialize | M3 |
| RR-19 | **Dep under-declared** (M1a-T12 test cần toolStore/shortcut; M3-T5 Rust dep) *(minor)* | Thấp | — | M1a-T12 phụ thuộc M1a-T10/T11; M3-T5 khai dep Rust `add-tauri-command`+`rust-image-engine` up-front | M1a, M3 |
| RR-20 | **Track A một-agent** làm "3x song song M4/M5/M6" quá lời *(minor)* | Trung | Trung | §3.3: interleave tuần tự core Rust, ưu tiên M5-T1 (feed M7) | M4-M6 |
| RR-21 | **Re-run convert đè chỉnh sửa tay** — `docs/11 R8` | Trung | Trung | `original/` bất biến; convert = `ReplaceDocumentCommand` undoable; cảnh báo UX | M2-T8 |
| RR-22 | **Re-grid tileset dangling TileId** — `docs/11 R7` | Trung | Trung | `SetGrid` snapshot; terrain assignment lỗi-mềm; `validate_document` | M5, M7 |
| RR-23 | **Indexed remap chưa phủ hết palette op** — `docs/11 R11` | Trung | Trung | `CompositeCommand{Reorder+RemapIndices}`; property test round-trip index | M4 |
| RR-24 | **Binary channel 1.5GB/s chưa kiểm chứng** — `docs/11 R15` | Thấp | Trung | IPC throughput probe (M0-T8) gate sớm v0.1 | M0, M2 |
| RR-25 | **Sierra/Crop/basic-BG/Paste/Folder-import bỏ sót** *(critic:completeness minor)* | Thấp | — | Đã thêm: M2-T7 (Sierra), M2-T9 (Crop), M2-T10 (BG), M2-T14 (Paste/Folder) | M2 |

---

## 7. Definition of Done + Performance Gate theo Milestone

> **Nguồn budget:** `docs/10 §2/§3` (NFR-*) là **thẩm quyền** và chặt hơn PLAN.md. PLAN.md (Startup<2s, Import<1s, Convert4K<5s, Undo<50ms, Zoom 60fps, Export<2s, Mem<500MB) là **trần lỏng**; khi lệch, **NFR thắng**. Cho tới khi có Rust (M0-T0), mọi gate native ghi **`PENDING (native)`**, không PASS.

| Milestone | Definition of Done (tóm tắt) | Performance Gate (NFR ID · ngưỡng REF-MAC/REF-LNX) |
|-----------|------------------------------|----------------------------------------------------|
| **M0** | Scaffold hoàn thiện chạy (`/dev`); `/check` FE xanh; CI xanh 2 OS (lint/clippy/typecheck/test + invariant-cov + i18n gate); git+remote+branch protection; `src/api` đúng `docs/02` (no `number[]`); e2e+perf harness dựng. | `NFR-BUILD-1` CI ≤ 25min (soft); bench-baseline.json commit; cổng regression p95>10% active (số liệu `PENDING native`). |
| **M1a** | 12-store canonical disjoint; documentStore projection + buffer non-reactive; canvas render nearest/DPR/overlay; App Shell; theme(+high-contrast)+error-surface; i18n vi/en no-raw pass; a11y ARIA+axe; shortcut; toolStore; Vitest+invariant-cov FE xanh. Ships qua `npm` **không** cần native. | `NFR-PERF-6` pan/zoom ≥ 60fps (p95 frame ≤16.6ms) đo UI-only; `NFR-PERF-3` TTFF p95 ≤ 500/700ms. |
| **M1b** | Document canonical Rust (Layer/Cel, INV-DOC-1); bundle `.pixelforge`; `project_new/open/save` + hydrate ArrayBuffer; projectStore (isDirty owner)+recent; native menu; round-trip e2e; 6 bất biến (spec-reviewer). | `NFR-PERF-1` cold start p95 ≤ 2000/2500ms; `NFR-REL-3` atomic write 100% (sơ bộ); `NFR-PERF-10` binary throughput ≥ 1.5GB/s (track). |
| **M2 (Alpha)** | Import(4 cách)→Convert(5 dither, 4 resize, quantize)→Export PNG; Crop+BG-removal; convert=ReplaceDocumentCommand undoable; golden theo chế độ determinism; no `number[]`; `spec-reviewer` hết blocker. | `NFR-PERF-4` convert 2MPix p95 ≤ 220/320ms; `NFR-PERF-5` 4K ≤ 650/950ms; Import trên đường ArrayBuffer; `NFR-SEC-2` decode guard 100%; Mem `NFR-MEM-2` ≤ 450MB. |
| **M3 (Beta)** | Mọi tool qua Rust edit-window; một stroke = một Command (bit-perfect); undo/redo ở Rust; selection/transform/clipboard/mirror/snap; keyboard-cursor a11y; flood-fill+transform ở Rust. | `NFR-PERF-7` input latency p95 ≤ 16/25ms; **Undo (edit_undo) < 50ms** (`docs/10` sync-bounded); `NFR-PERF-8` dirty-rect ≤ 2ms; `NFR-MEM-4` history ≤ 256MB; `NFR-PERF-6` 60fps giữ. |
| **M4** | 13 command palette; store canonical; UI extract/sort/merge/replace/library; golden+round-trip io; INV-PAL test. | palette op undo < 50ms; extract 4K trong `NFR-PERF-5` band; magic-wand/seam nếu có ≤ ngưỡng `docs/11 §4.2`. |
| **M5** | Tileset core (grid/TileId/tools, flip-rotate no-pixel); seamless+seam report; 10 command; undo mở rộng; UI; canvas overlay; INV-TILE test. | seam report O(w+h) ≤ 5ms; undo tile < 50ms; zoom 60fps (`NFR-PERF-6`). |
| **M6** | Slice (CC/bbox/reading-order/dedup memcmp/pack) ≤ MAX_ATLAS_DIM; command async; store+batch-rename; overlay; INV-SLICE/PACK/DEDUP test. | auto-slice 4MPix ≤ 300ms (`docs/11 §4.3`); redraw 60fps. |
| **M7** | Export PNG/Tileset/Godot/Unity/Generic/`.pxf`; bake transform chỉ ở export (INV-COORD-1); metadata hợp schema; round-trip. | **Export < 2s** (`NFR`, trên tileset/sprite thực tế); Mem export ≤ budget. |
| **M8 (RC)** | Queue bounded+cancel; Preset versioned; Batch Convert/Resize/Palette/Export/Rename (đều qua Preset); UI progress+cancel; leak test. | mỗi ảnh không tệ hơn single-file; Mem peak ≤ 500MB / `NFR-MEM-3`; `NFR-MEM-5` no-leak 200 chu kỳ; batch scale gần tuyến tính. |
| **M9 (RC→Stable)** | ADR 3-tier; API freeze v1.0; manifest/lifecycle/capability/signature; loaders (native FirstParty / WASM / JS worker); EngineApi; SDK; dogfood byte-identical; security+fuzz gate. | `NFR-SEC-1` capability minimal; `NFR-SEC-3` no ambient fs/net (WASM); plugin activate ≤ 5s; sandbox overhead < 15%. |
| **M10 (Future)** | Mỗi AI feature = 1 plugin qua extension-point; `infer` local offline-first; áp qua Command undoable; tích hợp batch. | 0 egress khi không cấp `network`; AI trong batch Mem ≤ 500MB; determinism theo seed. |
| **M11 (Stable)** | Autosave (recovery-dir, không đè) + atomic write + crash recovery ≥99%; auto-update ký+verify; packaging mac notarized + Linux; i18n/a11y completion; telemetry opt-in. **Toàn bộ `hard` NFR gate xanh.** | `NFR-REL-1` 60s idle-debounce; `NFR-REL-2` ≥99% recovery; `NFR-REL-3` 100% atomic; `NFR-BUILD-2` artifact ký+verify 100% target (spctl/codesign gate). |

---

### Phụ lục A — Bảng phụ thuộc rút gọn (điểm chặn cần quyết định sớm)

| Task | Phụ thuộc chính | Gate mở khoá |
|------|-----------------|--------------|
| M0-T0 (USER Rust) | — | mọi task Rust-gated |
| M0-T4 (IPC contract) | M0-T2 | M1b, M2, toàn bộ command |
| M1a-T1 (store canonical) | M0-T2 | M1a-*, M2 FE, M3 |
| M1b-T1 (Document Rust) | M0-T0, M0-T4 | M2, M3, M5, M6 |
| M2-T13 (hiển thị sớm) | M2-T2, M1a-T5 | M3-T1/T2/T3 |
| M3-T1 (Rust edit-window) | M2-T13, M1b-T3 | mọi tool M3, M4-T1, M5-T4 |
| M5-T1 (Tileset core) | M1b-T1, M3-T1 | M7-T1 (ưu tiên Track A) |
| M8-T3 (Preset) | M8-T1 | M8-T4/T5/T6/T7, M10-T5 |
| M9-T0 (ADR) | — | toàn bộ M9 |
| M9-T1 (API freeze) | M9-T0 | M9-T2/T8/T10, M10 |
| M9-T4 (Capability) | M9-T3 | M9-T6/T7/T9, M10-T0 |
| M9-T8 (register* host) | M9-T1, M9-T3 | M10-T1/T2/T3/T5/T6 |
| M10-T0 (infer) | M9-T4 + (T6\|T7) | toàn bộ M10 |
| M11-T5 (packaging) | M11-T4 | release Stable |

**Lời nhắc môi trường (áp toàn tài liệu):** mọi verify có `cargo *`, `/dev` full-desktop, `/verify` native, `/ship`, và số perf native chỉ hoàn tất **sau M0-T0** (cài Rust + tauri; Linux cần `webkit2gtk` — chỉ hướng dẫn, không tự cài). Trước đó chỉ ký được phần FE qua `npm run typecheck/lint/test` + `/dev` UI-only; phần Rust verify qua CI (M0-T6) và ghi `PENDING (native)` — tuyệt đối không tuyên bố PASS khi chưa kiểm chứng.
