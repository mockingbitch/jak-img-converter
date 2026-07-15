// Dithering + map pixel→palette. Error-diffusion (Floyd-Steinberg/Atkinson/Sierra) quét serpentine,
// tuần tự. Bayer là ordered dither 4×4. Map màu gần nhất theo OKLab. Xem docs/03 §dither.
use crate::color::{oklab_dist_sq, srgb_to_oklab};
use crate::types::{Dithering, PixelBuf};

/// alpha < ngưỡng → pixel trong suốt hoàn toàn ở đầu ra (pixel art dùng alpha nhị phân).
const ALPHA_THRESHOLD: u8 = 128;

struct Kernel {
    denom: f32,
    /// (dx theo hướng quét, dy, trọng số). dx sẽ được nhân với hướng quét (serpentine).
    taps: &'static [(i32, i32, f32)],
}

const FLOYD: Kernel = Kernel {
    denom: 16.0,
    taps: &[(1, 0, 7.0), (-1, 1, 3.0), (0, 1, 5.0), (1, 1, 1.0)],
};
const ATKINSON: Kernel = Kernel {
    denom: 8.0,
    taps: &[
        (1, 0, 1.0),
        (2, 0, 1.0),
        (-1, 1, 1.0),
        (0, 1, 1.0),
        (1, 1, 1.0),
        (0, 2, 1.0),
    ],
};
const SIERRA: Kernel = Kernel {
    denom: 32.0,
    taps: &[
        (1, 0, 5.0),
        (2, 0, 3.0),
        (-2, 1, 2.0),
        (-1, 1, 4.0),
        (0, 1, 5.0),
        (1, 1, 4.0),
        (2, 1, 2.0),
        (-1, 2, 2.0),
        (0, 2, 3.0),
        (1, 2, 2.0),
    ],
};

const BAYER4: [[u8; 4]; 4] = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
const BAYER_STRENGTH: f32 = 32.0;

pub fn apply(buf: &mut PixelBuf, palette: &[[u8; 3]], mode: Dithering) {
    let pal_oklab: Vec<[f32; 3]> = palette
        .iter()
        .map(|&[r, g, b]| srgb_to_oklab(r, g, b))
        .collect();
    match mode {
        Dithering::None => map_nearest(buf, palette, &pal_oklab),
        Dithering::Bayer => bayer(buf, palette, &pal_oklab),
        Dithering::FloydSteinberg => error_diffuse(buf, palette, &pal_oklab, &FLOYD),
        Dithering::Atkinson => error_diffuse(buf, palette, &pal_oklab, &ATKINSON),
        Dithering::Sierra => error_diffuse(buf, palette, &pal_oklab, &SIERRA),
    }
}

fn clamp8(v: f32) -> u8 {
    v.round().clamp(0.0, 255.0) as u8
}

fn nearest(pal_oklab: &[[f32; 3]], r: f32, g: f32, b: f32) -> usize {
    let target = srgb_to_oklab(clamp8(r), clamp8(g), clamp8(b));
    let mut best = 0usize;
    let mut best_d = f32::MAX;
    for (i, &p) in pal_oklab.iter().enumerate() {
        let d = oklab_dist_sq(target, p);
        if d < best_d {
            best_d = d;
            best = i;
        }
    }
    best
}

fn map_nearest(buf: &mut PixelBuf, palette: &[[u8; 3]], pal_oklab: &[[f32; 3]]) {
    for px in buf.data.chunks_exact_mut(4) {
        if px[3] < ALPHA_THRESHOLD {
            px.copy_from_slice(&[0, 0, 0, 0]);
            continue;
        }
        let c = palette[nearest(pal_oklab, px[0] as f32, px[1] as f32, px[2] as f32)];
        px[0] = c[0];
        px[1] = c[1];
        px[2] = c[2];
        px[3] = 255;
    }
}

fn bayer(buf: &mut PixelBuf, palette: &[[u8; 3]], pal_oklab: &[[f32; 3]]) {
    let w = buf.width as usize;
    for (i, px) in buf.data.chunks_exact_mut(4).enumerate() {
        if px[3] < ALPHA_THRESHOLD {
            px.copy_from_slice(&[0, 0, 0, 0]);
            continue;
        }
        let (x, y) = (i % w, i / w);
        let bias = (BAYER4[y % 4][x % 4] as f32 / 16.0 - 0.5) * BAYER_STRENGTH;
        let c = palette[nearest(
            pal_oklab,
            px[0] as f32 + bias,
            px[1] as f32 + bias,
            px[2] as f32 + bias,
        )];
        px[0] = c[0];
        px[1] = c[1];
        px[2] = c[2];
        px[3] = 255;
    }
}

fn error_diffuse(buf: &mut PixelBuf, palette: &[[u8; 3]], pal_oklab: &[[f32; 3]], k: &Kernel) {
    let w = buf.width as usize;
    let h = buf.height as usize;
    let mut work: Vec<[f32; 3]> = buf
        .data
        .chunks_exact(4)
        .map(|p| [p[0] as f32, p[1] as f32, p[2] as f32])
        .collect();
    let alpha: Vec<u8> = buf.data.chunks_exact(4).map(|p| p[3]).collect();

    for y in 0..h {
        let l2r = y % 2 == 0;
        let dir: i32 = if l2r { 1 } else { -1 };
        for step in 0..w {
            let x = if l2r { step } else { w - 1 - step };
            let idx = y * w + x;
            let px = &mut buf.data[idx * 4..idx * 4 + 4];
            if alpha[idx] < ALPHA_THRESHOLD {
                px.copy_from_slice(&[0, 0, 0, 0]);
                continue;
            }
            let old = work[idx];
            let c = palette[nearest(pal_oklab, old[0], old[1], old[2])];
            px[0] = c[0];
            px[1] = c[1];
            px[2] = c[2];
            px[3] = 255;
            let err = [
                old[0] - c[0] as f32,
                old[1] - c[1] as f32,
                old[2] - c[2] as f32,
            ];
            for &(dx, dy, wt) in k.taps {
                let nx = x as i32 + dir * dx;
                let ny = y as i32 + dy;
                if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                    continue;
                }
                let nidx = ny as usize * w + nx as usize;
                let f = wt / k.denom;
                work[nidx][0] += err[0] * f;
                work[nidx][1] += err[1] * f;
                work[nidx][2] += err[2] * f;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn gradient(w: u32, h: u32) -> PixelBuf {
        let mut d = Vec::new();
        for y in 0..h {
            for x in 0..w {
                let r = (x * 255 / w.max(1)) as u8;
                let g = (y * 255 / h.max(1)) as u8;
                d.extend_from_slice(&[r, g, 128, 255]);
            }
        }
        PixelBuf::new(w, h, d)
    }

    const MODES: [Dithering; 5] = [
        Dithering::None,
        Dithering::Bayer,
        Dithering::FloydSteinberg,
        Dithering::Atkinson,
        Dithering::Sierra,
    ];

    #[test]
    fn output_only_uses_palette_colors() {
        let palette = vec![[0u8, 0, 0], [255, 0, 0], [0, 255, 0], [255, 255, 255]];
        let set: HashSet<[u8; 3]> = palette.iter().copied().collect();
        for mode in MODES {
            let mut buf = gradient(16, 12);
            apply(&mut buf, &palette, mode);
            assert_eq!((buf.width, buf.height), (16, 12));
            for px in buf.data.chunks_exact(4) {
                assert!(
                    set.contains(&[px[0], px[1], px[2]]),
                    "màu ngoài palette với mode {mode:?}"
                );
                assert_eq!(px[3], 255);
            }
        }
    }

    #[test]
    fn transparent_pixels_preserved() {
        let palette = vec![[10u8, 20, 30], [200, 200, 200]];
        for mode in MODES {
            let mut buf = PixelBuf::new(2, 1, vec![100, 100, 100, 0, 100, 100, 100, 255]);
            apply(&mut buf, &palette, mode);
            assert_eq!(
                &buf.data[0..4],
                &[0, 0, 0, 0],
                "pixel trong suốt phải giữ, mode {mode:?}"
            );
            assert_eq!(buf.data[7], 255);
        }
    }

    #[test]
    fn deterministic() {
        let palette = vec![[0u8, 0, 0], [255, 255, 255], [128, 64, 200]];
        for mode in MODES {
            let mut a = gradient(20, 20);
            let mut b = gradient(20, 20);
            apply(&mut a, &palette, mode);
            apply(&mut b, &palette, mode);
            assert_eq!(a.data, b.data, "mode {mode:?} không deterministic");
        }
    }
}
