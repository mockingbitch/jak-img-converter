---
name: add-tauri-command
description: >-
  Thêm một Tauri command end-to-end xuyên suốt các tầng của PixelForge: hàm
  #[tauri::command] ở Rust, đăng ký handler, kiểu serde khớp TS, wrapper
  type-safe trong src/api, và (nếu cần) action Pinia gọi nó. Dùng khi cần một
  khả năng backend mới lộ ra cho frontend, hoặc khi thêm/sửa IPC.
---

# Skill: Thêm Tauri command (end-to-end)

Đảm bảo IPC là hợp đồng có kiểu, khớp cả hai đầu. Đối chiếu [docs/02-tauri-api.md](../../../docs/02-tauri-api.md) và [docs/01-foundation-data-models.md](../../../docs/01-foundation-data-models.md).

## Đầu vào cần xác định
- Tên command (snake_case), module (image/palette/tileset/export/project/system).
- Tham số vào + kiểu trả về. Có phải tác vụ nặng (cần progress event + cancel) không?

## Các bước (đi theo thứ tự, không bỏ tầng)

**1. Kiểu dùng chung (Rust).** Trong module tương ứng của `src-tauri/src/`, khai báo struct params + result với `#[derive(Serialize, Deserialize)]`. Kiểu phải serialize gọn (camelCase khớp TS: `#[serde(rename_all = "camelCase")]`).

**2. Hàm command (Rust).**
```rust
#[tauri::command]
pub async fn convert_image(opts: ConvertOptions) -> Result<ConvertResult, AppError> { ... }
```
- Trả `Result<T, AppError>` (không panic).
- Tác vụ nặng: nhận `window: tauri::Window`, phát progress qua `window.emit("convert:progress", payload)`, và nhận `task_id` để huỷ.

**3. Đăng ký handler.** Thêm hàm vào `tauri::generate_handler![...]` trong `src-tauri/src/lib.rs` (hoặc `main.rs`).

**4. Wrapper TS (src/api).** Thêm hàm type-safe:
```ts
export async function convertImage(opts: ConvertOptions): Promise<ConvertResult> {
  return invoke<ConvertResult>('convert_image', { opts })
}
```
Định nghĩa interface TS khớp struct Rust. Nếu có event, thêm helper `onConvertProgress(cb)` dùng `listen`.

**5. (Tuỳ chọn) Pinia action.** Nếu UI cần, thêm action ở store tương ứng gọi wrapper, cập nhật state (nhớ: buffer lớn để ngoài reactivity).

## Kiểm tra
- `cargo check --manifest-path src-tauri/Cargo.toml`
- `npm run typecheck`
- Nếu là tác vụ có logic ảnh, nhờ skill `add-image-algorithm` hoặc agent `rust-image-engine` cho phần lõi.

## Checklist đóng
- [ ] Kiểu Rust ↔ TS khớp (tên field camelCase).
- [ ] Đã đăng ký trong `generate_handler!`.
- [ ] Không gọi `invoke()` ngoài `src/api`.
- [ ] Tác vụ nặng có progress + cancel.
- [ ] typecheck + cargo check sạch.
