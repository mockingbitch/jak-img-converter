// Resize dùng crate `image` (4 kernel). Xem docs/03 §resize.
use crate::error::CoreError;
use crate::types::{PixelBuf, ResizeAlgorithm};
use image::imageops::FilterType;
use image::RgbaImage;

fn filter_for(algo: ResizeAlgorithm) -> FilterType {
    match algo {
        ResizeAlgorithm::Nearest => FilterType::Nearest,
        ResizeAlgorithm::Bilinear => FilterType::Triangle,
        ResizeAlgorithm::Bicubic => FilterType::CatmullRom,
        ResizeAlgorithm::Lanczos => FilterType::Lanczos3,
    }
}

pub fn resize(
    src: &PixelBuf,
    w: u32,
    h: u32,
    algo: ResizeAlgorithm,
) -> Result<PixelBuf, CoreError> {
    let img = RgbaImage::from_raw(src.width, src.height, src.data.clone()).ok_or_else(|| {
        CoreError::InvalidInput("kích thước buffer không khớp width*height*4".into())
    })?;
    let out = image::imageops::resize(&img, w, h, filter_for(algo));
    Ok(PixelBuf::new(w, h, out.into_raw()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(w: u32, h: u32, px: [u8; 4]) -> PixelBuf {
        let mut d = Vec::with_capacity((w * h * 4) as usize);
        for _ in 0..(w * h) {
            d.extend_from_slice(&px);
        }
        PixelBuf::new(w, h, d)
    }

    #[test]
    fn nearest_downscale_dims() {
        let src = solid(8, 8, [10, 20, 30, 255]);
        let out = resize(&src, 4, 2, ResizeAlgorithm::Nearest).unwrap();
        assert_eq!((out.width, out.height), (4, 2));
        assert_eq!(out.data.len(), (4 * 2 * 4) as usize);
        // ảnh đồng màu → mọi pixel giữ nguyên
        assert_eq!(&out.data[0..4], &[10, 20, 30, 255]);
    }

    #[test]
    fn all_filters_produce_target_size() {
        let src = solid(16, 16, [200, 100, 50, 255]);
        for algo in [
            ResizeAlgorithm::Nearest,
            ResizeAlgorithm::Bilinear,
            ResizeAlgorithm::Bicubic,
            ResizeAlgorithm::Lanczos,
        ] {
            let out = resize(&src, 5, 3, algo).unwrap();
            assert_eq!((out.width, out.height), (5, 3), "algo {algo:?}");
        }
    }
}
