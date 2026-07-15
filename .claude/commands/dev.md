---
description: Khởi động app PixelForge ở chế độ dev (Tauri) hoặc chỉ frontend, và chẩn đoán nếu lỗi
allowed-tools: Bash, Read
---

Khởi động môi trường dev của PixelForge.

1. Kiểm tra tiền đề: có `package.json` và `src-tauri/` không? Nếu chưa scaffold, dừng và gợi ý skill `scaffold-project`.
2. Kiểm `cargo --version`. Nếu có Rust → chạy `npm run tauri dev` (app desktop). Nếu thiếu Rust → chạy `npm run dev` (chỉ frontend trong trình duyệt) và nói rõ đây là chế độ UI-only, cần cài Rust để chạy full app.
3. Chạy ở chế độ nền; theo dõi log khởi động. Nếu build lỗi, trích thông báo lỗi và đề xuất khắc phục (thiếu dependency hệ thống webkit2gtk trên Linux là lỗi hay gặp — nêu gói cần cài, không tự cài).
4. Khi app đã lên, báo URL/tiến trình và dừng lại chờ chỉ dẫn tiếp theo.

$ARGUMENTS
