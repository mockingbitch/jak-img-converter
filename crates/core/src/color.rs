// Chuyển màu sRGB → OKLab (Björn Ottosson) để đo khoảng cách màu perceptual khi map palette.
// Xem docs/03-rust-image-engine.md §color-distance.

pub fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// sRGB u8 → OKLab (L, a, b).
pub fn srgb_to_oklab(r: u8, g: u8, b: u8) -> [f32; 3] {
    let r = srgb_to_linear(r as f32 / 255.0);
    let g = srgb_to_linear(g as f32 / 255.0);
    let b = srgb_to_linear(b as f32 / 255.0);

    let l = 0.412_221_47 * r + 0.536_332_55 * g + 0.051_445_995 * b;
    let m = 0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b;
    let s = 0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b;

    let l_ = l.cbrt();
    let m_ = m.cbrt();
    let s_ = s.cbrt();

    [
        0.210_454_26 * l_ + 0.793_617_8 * m_ - 0.004_072_047 * s_,
        1.977_998_5 * l_ - 2.428_592_2 * m_ + 0.450_593_7 * s_,
        0.025_904_037 * l_ + 0.782_771_77 * m_ - 0.808_675_77 * s_,
    ]
}

/// Bình phương khoảng cách Euclid trong OKLab (đủ để so sánh gần nhất).
pub fn oklab_dist_sq(a: [f32; 3], b: [f32; 3]) -> f32 {
    let dl = a[0] - b[0];
    let da = a[1] - b[1];
    let db = a[2] - b[2];
    dl * dl + da * da + db * db
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(a: f32, b: f32, eps: f32) -> bool {
        (a - b).abs() <= eps
    }

    #[test]
    fn white_and_black_landmarks() {
        let w = srgb_to_oklab(255, 255, 255);
        assert!(approx(w[0], 1.0, 0.02), "L trắng ~1, got {}", w[0]);
        assert!(approx(w[1], 0.0, 0.02) && approx(w[2], 0.0, 0.02));
        let k = srgb_to_oklab(0, 0, 0);
        assert!(approx(k[0], 0.0, 0.001));
    }

    #[test]
    fn distance_zero_for_same_color() {
        let c = srgb_to_oklab(120, 30, 200);
        assert_eq!(oklab_dist_sq(c, c), 0.0);
    }

    #[test]
    fn closer_colors_have_smaller_distance() {
        let red = srgb_to_oklab(255, 0, 0);
        let dark_red = srgb_to_oklab(200, 0, 0);
        let green = srgb_to_oklab(0, 255, 0);
        assert!(oklab_dist_sq(red, dark_red) < oklab_dist_sq(red, green));
    }
}
