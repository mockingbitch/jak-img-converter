// Encode PixelBuf (RGBA8) → PNG, kèm upscale nearest theo `scale` (pixel_size). Xem docs/02 §8.7.
use crate::error::CoreError;
use crate::types::PixelBuf;
use image::{ImageBuffer, ImageFormat, RgbaImage};
use std::io::Cursor;

const MAX_SCALE: u32 = 64;

/// Phóng to nguyên lần bằng nearest (mỗi pixel → khối scale×scale). scale<=1 trả bản sao.
pub fn upscale_nearest(buf: &PixelBuf, scale: u32) -> PixelBuf {
    if scale <= 1 {
        return buf.clone();
    }
    let (w, h) = (buf.width, buf.height);
    let (nw, nh) = (w * scale, h * scale);
    let mut out = vec![0u8; (nw * nh * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let src = ((y * w + x) * 4) as usize;
            let px = &buf.data[src..src + 4];
            for dy in 0..scale {
                let ny = y * scale + dy;
                for dx in 0..scale {
                    let nx = x * scale + dx;
                    let d = ((ny * nw + nx) * 4) as usize;
                    out[d..d + 4].copy_from_slice(px);
                }
            }
        }
    }
    PixelBuf::new(nw, nh, out)
}

/// Encode → PNG bytes (đã upscale nearest theo scale). scale trong 1..=64.
pub fn encode_png(buf: &PixelBuf, scale: u32) -> Result<Vec<u8>, CoreError> {
    if scale == 0 || scale > MAX_SCALE {
        return Err(CoreError::InvalidInput(format!(
            "scale {scale} ngoài khoảng 1..={MAX_SCALE}"
        )));
    }
    let scaled = upscale_nearest(buf, scale);
    let img: RgbaImage = ImageBuffer::from_raw(scaled.width, scaled.height, scaled.data)
        .ok_or_else(|| CoreError::InvalidInput("kích thước buffer không khớp".into()))?;
    let mut out = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|e| CoreError::Encode(e.to_string()))?;
    Ok(out.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::convert::decode;

    fn sample() -> PixelBuf {
        // 3×2 RGBA với alpha khác nhau
        let data = vec![
            255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, // hàng 0
            255, 255, 0, 128, 0, 0, 0, 0, 200, 100, 50, 255, // hàng 1
        ];
        PixelBuf::new(3, 2, data)
    }

    #[test]
    fn encode_then_decode_roundtrip_scale1() {
        let src = sample();
        let png = encode_png(&src, 1).unwrap();
        let back = decode(&png).unwrap();
        assert_eq!((back.width, back.height), (3, 2));
        assert_eq!(back.data, src.data, "round-trip PNG phải bảo toàn pixel");
    }

    #[test]
    fn upscale_multiplies_dims_and_replicates() {
        let src = sample();
        let png = encode_png(&src, 4).unwrap();
        let back = decode(&png).unwrap();
        assert_eq!((back.width, back.height), (12, 8));
        // pixel (0,0) và các pixel trong khối 4×4 đầu tiên đều = màu gốc [255,0,0,255]
        for y in 0..4u32 {
            for x in 0..4u32 {
                let i = ((y * 12 + x) * 4) as usize;
                assert_eq!(&back.data[i..i + 4], &[255, 0, 0, 255]);
            }
        }
    }

    #[test]
    fn rejects_bad_scale() {
        assert!(encode_png(&sample(), 0).is_err());
        assert!(encode_png(&sample(), 1000).is_err());
    }
}
