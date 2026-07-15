// Pipeline convert: decode → resize → quantize (palette) → dither(+map palette). Xem docs/03.
use crate::error::CoreError;
use crate::types::{ConvertRequest, PixelBuf};
use crate::{dither, quantize, resize};

const MAX_TARGET: u32 = 4096;

/// Decode bytes ảnh (PNG/JPG/…) → RGBA8. Đây là điểm decode duy nhất (INV-ARCH-1: ở Rust).
pub fn decode(bytes: &[u8]) -> Result<PixelBuf, CoreError> {
    let img = image::load_from_memory(bytes).map_err(|e| CoreError::Decode(e.to_string()))?;
    let rgba = img.to_rgba8();
    let (w, h) = (rgba.width(), rgba.height());
    Ok(PixelBuf::new(w, h, rgba.into_raw()))
}

/// Convert ảnh nguồn → pixel art ở độ phân giải đích (req.grid_size), palette ≤ color_count.
pub fn convert(src: &PixelBuf, req: &ConvertRequest) -> Result<PixelBuf, CoreError> {
    let (w, h) = (req.grid_size.w, req.grid_size.h);
    if w == 0 || h == 0 || w > MAX_TARGET || h > MAX_TARGET {
        return Err(CoreError::InvalidInput(format!(
            "kích thước đích {w}x{h} ngoài khoảng 1..={MAX_TARGET}"
        )));
    }

    let mut out = resize::resize(src, w, h, req.resize_algorithm)?;

    let color_count = req.color_count.clamp(2, 256) as usize;
    let opaque: Vec<[u8; 3]> = out
        .data
        .chunks_exact(4)
        .filter(|p| p[3] >= 128)
        .map(|p| [p[0], p[1], p[2]])
        .collect();
    let palette = quantize::median_cut(&opaque, color_count);

    dither::apply(&mut out, &palette, req.dithering);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{Dithering, GridSize, PaletteMode, ResizeAlgorithm};
    use std::collections::HashSet;

    fn req(w: u32, h: u32, colors: u32, dith: Dithering) -> ConvertRequest {
        ConvertRequest {
            source_id: 1,
            target_layer_id: None,
            grid_size: GridSize { w, h },
            resize_algorithm: ResizeAlgorithm::Nearest,
            color_count: colors,
            palette_mode: PaletteMode::AutoDetect,
            dithering: dith,
            pixel_size: None,
        }
    }

    fn gradient(w: u32, h: u32) -> PixelBuf {
        let mut d = Vec::new();
        for y in 0..h {
            for x in 0..w {
                d.extend_from_slice(&[(x * 3) as u8, (y * 3) as u8, 90, 255]);
            }
        }
        PixelBuf::new(w, h, d)
    }

    #[test]
    fn converts_to_target_dims_and_color_budget() {
        let src = gradient(64, 64);
        let out = convert(&src, &req(32, 24, 8, Dithering::FloydSteinberg)).unwrap();
        assert_eq!((out.width, out.height), (32, 24));
        assert_eq!(out.data.len(), (32 * 24 * 4) as usize);
        let colors: HashSet<[u8; 3]> = out
            .data
            .chunks_exact(4)
            .map(|p| [p[0], p[1], p[2]])
            .collect();
        assert!(colors.len() <= 8, "vượt ngân sách màu: {}", colors.len());
    }

    #[test]
    fn rejects_bad_target() {
        let src = gradient(8, 8);
        assert!(convert(&src, &req(0, 10, 8, Dithering::None)).is_err());
        assert!(convert(&src, &req(9000, 10, 8, Dithering::None)).is_err());
    }

    #[test]
    fn decode_roundtrip_png() {
        // encode 1 ảnh PNG bằng crate image rồi decode lại
        use image::{ImageBuffer, Rgba};
        let mut buf: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::new(3, 2);
        for (i, p) in buf.pixels_mut().enumerate() {
            *p = Rgba([i as u8 * 10, 20, 30, 255]);
        }
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(buf)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let decoded = decode(&png.into_inner()).unwrap();
        assert_eq!((decoded.width, decoded.height), (3, 2));
        assert_eq!(decoded.data.len(), 3 * 2 * 4);
    }

    #[test]
    fn decode_rejects_garbage() {
        assert!(decode(&[1, 2, 3, 4, 5]).is_err());
    }
}
