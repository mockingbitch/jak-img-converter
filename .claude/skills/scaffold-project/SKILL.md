---
name: scaffold-project
description: >-
  Khởi tạo bộ khung dự án PixelForge (Tauri 2 + Vue 3 + TS + Pinia + Tailwind +
  Vite, backend Rust) đúng cấu trúc thư mục trong CLAUDE.md. Dùng khi repo chưa
  có package.json / src-tauri (chưa scaffold), hoặc khi người dùng nói "khởi tạo
  dự án", "scaffold", "dựng khung", "setup project".
---

# Skill: Scaffold dự án PixelForge

Mục tiêu: dựng khung chạy được (Vite + Vue + Tauri) theo đúng cấu trúc và bất biến trong [CLAUDE.md](../../../CLAUDE.md).

## Bước 0 — Kiểm tra tiền đề
- Nếu đã có `package.json` và `src-tauri/` thì DỪNG: dự án đã scaffold, đừng ghi đè.
- Kiểm toolchain: `node --version`, `npm --version`. Rust: `cargo --version`. Nếu thiếu `cargo`/`rustc`, báo người dùng cài Rust (`rustup`) và Tauri prerequisites (webkit2gtk, v.v. trên Linux) trước — nêu link chính thức, không tự cài hệ thống.

## Bước 1 — Frontend (Vite + Vue + TS)
1. `npm create vite@latest . -- --template vue-ts` (trong thư mục dự án; giữ README.md, docs/, .claude/).
2. Cài: `npm install`, rồi `npm install pinia`, `npm install -D tailwindcss @tailwindcss/vite vue-tsc vitest @vue/test-utils eslint`.
3. Cấu hình Tailwind (v4: plugin `@tailwindcss/vite` trong `vite.config.ts` + `@import "tailwindcss"` trong CSS gốc).
4. Khởi tạo Pinia trong `main.ts`.

## Bước 2 — Tauri 2
1. `npm install -D @tauri-apps/cli@latest` và `npm install @tauri-apps/api@latest`.
2. `npm exec tauri init` — điền: frontend dev command `npm run dev`, build command `npm run build`, dist `../dist`, devUrl `http://localhost:5173`.
3. Thêm crate xử lý ảnh vào `src-tauri/Cargo.toml`: `image`, `png`, `rayon`, `serde`, `serde_json`, `thiserror`.

## Bước 3 — Cấu trúc thư mục (theo CLAUDE.md mục 4)
Tạo các thư mục rỗng + file `.gitkeep` hoặc file khởi tạo:
```
src/components/{canvas,toolbar,palette,tileset,export}/
src/stores/
src/engine/{renderer,history}/
src/api/            # wrapper type-safe quanh invoke + event
src-tauri/src/commands/
src-tauri/src/image/
src-tauri/src/palette/
src-tauri/src/tileset/
src-tauri/src/export/
```
Tạo `src/api/index.ts` (khung wrapper) và `src-tauri/src/error.rs` (enum `AppError` theo [docs/01-foundation-data-models.md](../../../docs/01-foundation-data-models.md)).

## Bước 4 — Scripts trong package.json
Bổ sung: `dev`, `build`, `preview`, `tauri`, `typecheck` (`vue-tsc --noEmit`), `lint` (`eslint .`), `test` (`vitest`).

## Bước 5 — Git & verify
1. Nếu chưa là git repo: `git init`, thêm `.gitignore` (node_modules, dist, `src-tauri/target`, `*.pixelforge` tạm).
2. Chạy `npm run typecheck` và `cargo check --manifest-path src-tauri/Cargo.toml`. Nếu cargo có sẵn, chạy `npm run tauri dev` thử mở app rồi tắt.
3. Báo cáo trung thực: cái gì chạy được, cái gì còn thiếu (vd chưa cài Rust).

## Lưu ý
- Ưu tiên `pnpm` nếu người dùng có; mặc định `npm`.
- Đừng cài phụ thuộc hệ thống thay người dùng; chỉ hướng dẫn.
- Sau khi scaffold, đề xuất bắt tay Version 0.1 theo [docs/11-gap-analysis-roadmap.md](../../../docs/11-gap-analysis-roadmap.md).
