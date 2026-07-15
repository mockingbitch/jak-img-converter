# CLAUDE.md — PixelForge

> Quy tắc dự án cho Claude Code. File này được nạp tự động mỗi phiên. Đọc kỹ trước khi sửa code.

## 1. Dự án là gì

**PixelForge** — ứng dụng desktop (macOS + Linux) chuyển ảnh thường thành **pixel art** chất lượng cao, biên tập từng pixel, và xuất **tileset / sprite sheet** cho game engine (Godot, Unity, RPG Maker).

- Tài liệu sản phẩm: [README.md](README.md)
- **Kế hoạch phát triển (roadmap theo Phase):** [PLAN.md](PLAN.md) — Phase 0→10, performance goals, release plan.
- **Đặc tả kỹ thuật (nguồn sự thật):** thư mục [docs/](docs/). Trước khi implement bất kỳ tính năng nào, đọc tài liệu tương ứng trong `docs/`. Bắt đầu từ [docs/README.md](docs/README.md).

## 2. Tech stack

| Tầng | Công nghệ |
|------|-----------|
| Desktop shell | Tauri 2 |
| Frontend | Vue 3 (`<script setup>` + Composition API) · TypeScript · Pinia · TailwindCSS |
| Backend native | Rust |
| Image processing | crate `image`, `png`, `rayon` (song song hoá) |
| Lưu trữ | JSON Project (`.pixelforge`); SQLite (tương lai) |
| Build FE | Vite |

Package manager: dùng **`npm`** (mặc định môi trường hiện tại). Nếu `pnpm` được cài, ưu tiên `pnpm` — nhưng đừng tự đổi lockfile khi chưa được yêu cầu.

## 3. Nguyên tắc kiến trúc — BẤT BIẾN, không vi phạm

Đây là các ràng buộc cốt lõi. Mọi thay đổi phải tôn trọng chúng:

1. **Rust xử lý ảnh, Vue chỉ làm UI.** Mọi thao tác decode / encode / resize / quantize / dither / export **phải** nằm ở Rust (`src-tauri`). Frontend không tự xử lý pixel bằng thuật toán nặng.
2. **Canvas là renderer duy nhất.** KHÔNG render pixel bằng DOM (không `<div>`/`<span>` cho từng pixel). Ảnh vẽ trên `<canvas>` từ một pixel buffer.
3. **Pixel buffer nằm NGOÀI hệ reactivity.** Không đặt `ImageData` / `Uint8ClampedArray` lớn vào `ref`/`reactive` của Vue/Pinia — dùng `shallowRef` / `markRaw`; chỉ metadata mới reactive. (Xem [docs/06-state-management.md](docs/06-state-management.md).)
4. **Undo bằng Command Pattern, chỉ lưu delta.** Không snapshot toàn bộ ảnh sau mỗi thao tác — chỉ lưu pixel thay đổi. (Xem [docs/05-undo-redo.md](docs/05-undo-redo.md).)
5. **Mọi tính năng phải plugin-hoá được.** Tính năng mới (đặc biệt AI, terrain, animation) phải cắm qua extension point, không sửa Core Engine. (Xem [docs/08-plugin-system.md](docs/08-plugin-system.md).)
6. **IPC là hợp đồng có kiểu.** Command Tauri và event phải khớp đúng type định nghĩa trong [docs/02-tauri-api.md](docs/02-tauri-api.md). Frontend gọi Rust qua lớp wrapper type-safe, không gọi `invoke()` rải rác.

Nếu một yêu cầu buộc phải phá một bất biến, **dừng lại và nêu rõ trade-off cho người dùng** trước khi làm.

## 4. Cấu trúc source (mục tiêu)

```
pixelforge/
├── src/                      # Frontend (Vue)
│   ├── components/           # canvas/ toolbar/ palette/ tileset/ export/
│   ├── stores/               # Pinia stores
│   ├── engine/               # renderer/ history/ (logic phía FE, KHÔNG xử lý ảnh nặng)
│   └── api/                  # wrapper type-safe quanh Tauri invoke + events
├── crates/core/              # Engine THUẦN Rust (không phụ thuộc Tauri/GUI)
│   └── src/                  #   → test độc lập: `cargo test -p pixelforge-core` (không cần webkit)
│       ├── convert.rs        # pipeline decode→resize→quantize→dither
│       ├── resize.rs · quantize.rs · dither.rs · color.rs (OKLab) · types.rs · error.rs
├── src-tauri/                # App shell Tauri (mỏng): IPC + registry, gọi pixelforge-core
│   └── src/
│       ├── commands/         # #[tauri::command] (image_import, image_convert_preview)
│       ├── state.rs          # registry ảnh nguồn (Rust sở hữu buffer)
│       └── error.rs          # AppError (From<CoreError>, serialize ErrorDto)
├── Cargo.toml                # workspace [members: crates/core, src-tauri]
├── docs/                     # Đặc tả kỹ thuật (nguồn sự thật)
└── .claude/                  # Agents, skills, commands, settings
```

## 5. Lệnh thường dùng

> Nếu file cấu hình (`package.json`, `src-tauri/Cargo.toml`) chưa tồn tại, dự án chưa được scaffold — dùng skill `scaffold-project` trước.

```bash
# Dev
npm run tauri dev        # chạy app desktop (Vite + Tauri)
npm run dev              # chỉ frontend trong trình duyệt (debug UI nhanh)

# Build
npm run tauri build      # đóng gói app release

# Chất lượng — CHẠY TRƯỚC KHI COI LÀ XONG
npm run lint             # eslint
npm run typecheck        # vue-tsc --noEmit
cargo fmt --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test  --manifest-path src-tauri/Cargo.toml
npm run test             # vitest (frontend)
```

## 6. Quy tắc code

- **Rust:** chạy `cargo fmt` + `cargo clippy -D warnings` sau khi sửa. Không `unwrap()`/`panic!` trong đường xử lý command — trả `Result<T, AppError>` (xem error taxonomy trong [docs/01-foundation-data-models.md](docs/01-foundation-data-models.md)). Dùng `rayon` cho vòng lặp pixel nặng.
- **TypeScript/Vue:** strict mode, không `any` trừ khi có lý do ghi chú. Component dùng `<script setup lang="ts">`. Không truy cập DOM cho pixel. Tailwind cho style, tránh CSS rời trừ khi cần.
- **Kiểu dùng chung:** kiểu qua IPC phải khớp giữa Rust (`serde`) và TS. Khi đổi một bên, đổi cả hai + lớp wrapper `src/api`.
- **Đặt tên & altitude:** code mới đọc phải giống code xung quanh (naming, mật độ comment, idiom). Không thêm comment thừa.
- **Test cho code có logic:** thuật toán ảnh (quantize/dither/resize) phải có golden-image test hoặc unit test. (Xem [docs/10-non-functional.md](docs/10-non-functional.md).)

## 7. Định nghĩa "Xong" (Definition of Done)

Một thay đổi chỉ coi là xong khi:
1. Biên dịch được: `cargo build` (nếu chạm Rust) + `npm run typecheck` sạch.
2. Lint/format sạch: `clippy -D warnings`, `eslint`, `fmt`.
3. Test liên quan xanh; thuật toán mới có test mới.
4. Không phá bất biến ở mục 3.
5. Đã chạy thử luồng thực tế bằng skill `/verify` hoặc `npm run tauri dev` khi thay đổi có mặt runtime.
Báo cáo trung thực: nếu test đỏ hoặc bước nào bị bỏ, nói rõ — đừng khẳng định "đã xong" khi chưa kiểm chứng.

## 8. Agents & Skills sẵn có

**Agents** (giao việc theo tầng): `rust-image-engine`, `tauri-bridge`, `vue-frontend`, `canvas-renderer`, `pixelforge-tester`, `spec-reviewer`.

**Skills** (quy trình lặp lại): `scaffold-project`, `add-tauri-command`, `add-editor-tool`, `add-image-algorithm`, `add-pinia-store`.

**Commands:** `/dev`, `/check`, `/ship`.

## 9. Roadmap hiện tại

Kế hoạch tổng thể theo Phase ở [PLAN.md](PLAN.md); acceptance criteria chi tiết theo Version ở [docs/11-gap-analysis-roadmap.md](docs/11-gap-analysis-roadmap.md).

Đang ở **Phase 0→1 (pre-0.1)**: mới có README + PLAN + docs, **chưa scaffold**. Việc kế tiếp:
1. `scaffold-project` — dựng khung Tauri + Vue + Rust (Phase 1 Foundation).
2. Version 0.1 / Alpha MVP: Import PNG → Convert → Zoom/Grid → Pencil/Eraser → Undo → Export PNG.

**Performance budget (từ PLAN.md, bắt buộc bám khi tối ưu):** Startup < 2s · Import PNG < 1s · Convert 4K < 5s · Undo < 50ms · Zoom 60 FPS · Export < 2s · Memory < 500MB.
