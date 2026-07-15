---
name: add-editor-tool
description: >-
  Thêm một công cụ mới cho Pixel Editor (kiểu Pencil, Line, Rectangle, Bucket,
  Selection...) đầy đủ: state machine tương tác, Command undo/redo lưu delta,
  nút trên toolbar, phím tắt, và tích hợp store. Dùng khi cần thêm tool vẽ/chỉnh
  sửa mới hoặc sửa hành vi tool hiện có.
---

# Skill: Thêm công cụ Pixel Editor (end-to-end)

Đối chiếu [docs/09-ux-shortcuts.md](../../../docs/09-ux-shortcuts.md) (state machine + phím tắt), [docs/05-undo-redo.md](../../../docs/05-undo-redo.md) (Command), [docs/04-canvas-rendering.md](../../../docs/04-canvas-rendering.md) (vẽ preview).

## Đầu vào cần xác định
- Tên tool, phím tắt, con trỏ, có preview realtime không, modifier (Shift/Alt) làm gì.

## Các bước

**1. Đăng ký tool trong `toolStore`.** Thêm id + metadata (icon, shortcut, cursor). Tool hiện hành nằm ở đây.

**2. Tool state machine.** Trong `src/engine` (hoặc `src/tools/`), viết handler `onPointerDown / onPointerMove / onPointerUp` theo mô hình trong docs. Ví dụ:
- `pointerdown`: bắt đầu, ghi điểm gốc, mở một transaction.
- `pointermove`: cập nhật preview trên **overlay layer** (không commit vào buffer nội dung).
- `pointerup`: tính pixel cuối, commit, đóng transaction thành MỘT Command.
- Modifier: Shift constrain (vuông/thẳng), Alt = pick color / vẽ từ tâm.

**3. Command undo (delta).** Tạo class Command cho tool: gom các pixel thay đổi (delta `{index, before, after}`), implement `execute()/undo()`. Một stroke = một Command. Đẩy vào `historyStore`. KHÔNG snapshot cả ảnh.

**4. Vẽ preview.** Preview realtime vẽ trên overlay layer qua `canvas-renderer`; chỉ khi commit mới ghi vào pixel buffer nội dung + đánh dấu dirty-rect.

**5. Toolbar UI.** Thêm nút vào `src/components/toolbar` (Vue), bind chọn tool + trạng thái active + tooltip phím tắt.

**6. Phím tắt.** Đăng ký trong bản đồ shortcut (theo docs 09), tránh trùng.

## Kiểm tra
- `npm run typecheck` + `npm run lint` sạch.
- Vitest cho logic Command (execute/undo phục hồi đúng pixel).
- Chạy `npm run tauri dev`, thử: vẽ → undo → redo → đổi tool; xác nhận dirty-rect và preview đúng.

## Checklist đóng
- [ ] Một stroke = một Command lưu delta (không snapshot).
- [ ] Preview trên overlay, không dơ buffer nội dung khi chưa commit.
- [ ] Dirty-rect được đánh dấu khi commit.
- [ ] Phím tắt không trùng; modifier đúng docs.
- [ ] Undo/redo test xanh.
