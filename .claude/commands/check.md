---
description: Chạy toàn bộ cổng chất lượng (typecheck, lint, fmt, clippy, test) và tóm tắt kết quả
allowed-tools: Bash, Read, Edit
---

Chạy tuần tự các cổng chất lượng của PixelForge và báo cáo trung thực. Với mỗi lệnh: chạy, thu output, đánh dấu PASS/FAIL. Nếu file cấu hình chưa tồn tại (dự án chưa scaffold) thì bỏ qua lệnh đó và nói rõ.

Frontend:
- `npm run typecheck`
- `npm run lint`
- `npm run test` (nếu có test)

Backend Rust (manifest `src-tauri/Cargo.toml`):
- `cargo fmt --check`
- `cargo clippy -- -D warnings`
- `cargo test`

Sau khi chạy hết: in một bảng tóm tắt PASS/FAIL. Với mỗi FAIL, trích output lỗi cốt lõi và đề xuất cách sửa; nếu là lỗi nhỏ/format, sửa luôn rồi chạy lại. KHÔNG tuyên bố "sạch" nếu còn bất kỳ FAIL nào.
