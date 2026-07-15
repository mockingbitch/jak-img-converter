---
name: add-image-algorithm
description: >-
  Thêm một thuật toán xử lý ảnh mới ở Rust engine — dithering, quantization,
  hoặc resize resampler — qua trait sẵn có, kèm golden-image test. Dùng khi cần
  bổ sung/sửa Floyd-Steinberg/Bayer/Atkinson/Sierra, Median Cut/Wu/K-means,
  Nearest/Bilinear/Bicubic/Lanczos, hoặc thuật toán pixel mới trong src-tauri.
---

# Skill: Thêm thuật toán ảnh (Rust)

Đối chiếu [docs/03-rust-image-engine.md](../../../docs/03-rust-image-engine.md) — kernel, ma trận, công thức là nguồn sự thật. Giao phần lõi cho agent `rust-image-engine` nếu phức tạp.

## Xác định loại
- Dither → implement `trait Ditherer`.
- Quantize → implement `trait Quantizer`.
- Resize → implement `trait Resampler`.
(Nếu trait chưa có, tạo trait trước để giữ tính plugin-hoá — đừng nhét `match` cứng.)

## Các bước

**1. Implement trait.** Trong `src-tauri/src/image/{dither,quantize,resize}/`, tạo struct + impl trait. Tôn trọng:
- Xử lý màu đúng không gian (linear/OKLab theo docs), không nhầm sRGB.
- Dùng ma trận/kernel CHÍNH XÁC như docs (ví dụ Floyd-Steinberg 7/16, 3/16, 5/16, 1/16; Bayer chuẩn hoá đúng).
- Vòng lặp pixel nặng dùng `rayon` khi thuật toán cho phép song song (lưu ý error-diffusion phụ thuộc tuần tự — dùng serpentine, không ép song song sai).

**2. Đăng ký vào factory/registry.** Thêm biến thể vào enum options (khớp kiểu TS trong `src/api`) để convert pipeline chọn được. Cập nhật [docs/02-tauri-api.md] nếu mở rộng ConvertOptions.

**3. Golden-image test (bắt buộc).**
- Chuẩn bị ảnh input cố định nhỏ trong `src-tauri/tests/fixtures/`.
- Sinh output, mắt-kiểm 1 lần, cam kết ảnh chuẩn vào repo.
- Test so khớp byte output với ảnh chuẩn. Thêm ca biên: 1x1, ảnh có alpha, palette 2 màu.

## Kiểm tra
```
cargo fmt --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test  --manifest-path src-tauri/Cargo.toml
```

## Checklist đóng
- [ ] Implement qua trait, đăng ký vào registry (không hard-code).
- [ ] Ma trận/kernel/không gian màu khớp docs.
- [ ] Golden-image test + ca biên, tất cả xanh.
- [ ] clippy -D warnings sạch.
- [ ] Kiểu options khớp TS ở src/api.
