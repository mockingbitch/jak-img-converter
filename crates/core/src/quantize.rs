// Quantize màu bằng Median Cut (deterministic). Trả palette RGB. Map pixel→palette dùng OKLab
// (ở dither.rs). Xem docs/03 §quantize. Wu/K-Means là biến thể bổ sung sau (add-image-algorithm).

/// Median Cut: chia không gian màu theo hộp, tách theo kênh có dải rộng nhất tại trung vị.
/// `max_colors` >= 1. Trả về <= max_colors màu (ít hơn nếu ảnh ít màu).
pub fn median_cut(pixels: &[[u8; 3]], max_colors: usize) -> Vec<[u8; 3]> {
    if pixels.is_empty() {
        return vec![[0, 0, 0]];
    }
    let max = max_colors.max(1);
    let mut boxes: Vec<Vec<[u8; 3]>> = vec![pixels.to_vec()];

    while boxes.len() < max {
        // Chọn hộp còn tách được (len>1) có dải màu lớn nhất.
        let target = boxes
            .iter()
            .enumerate()
            .filter(|(_, b)| b.len() > 1)
            .max_by_key(|(_, b)| box_range(b));
        let Some((idx, _)) = target else { break };

        let bx = boxes.swap_remove(idx);
        let (a, b) = split_box(bx);
        boxes.push(a);
        boxes.push(b);
    }

    // Dedupe: khi over-split một cụm ít màu, các hộp có thể cho cùng màu trung bình.
    let mut result: Vec<[u8; 3]> = boxes.iter().map(|b| average(b)).collect();
    result.sort_unstable();
    result.dedup();
    result
}

/// Dải màu lớn nhất trong hộp (dùng làm khoá chọn hộp để tách).
fn box_range(b: &[[u8; 3]]) -> u32 {
    let mut lo = [255u8; 3];
    let mut hi = [0u8; 3];
    for p in b {
        for c in 0..3 {
            lo[c] = lo[c].min(p[c]);
            hi[c] = hi[c].max(p[c]);
        }
    }
    (0..3).map(|c| (hi[c] - lo[c]) as u32).max().unwrap_or(0)
}

/// Kênh có dải rộng nhất.
fn widest_channel(b: &[[u8; 3]]) -> usize {
    let mut lo = [255u8; 3];
    let mut hi = [0u8; 3];
    for p in b {
        for c in 0..3 {
            lo[c] = lo[c].min(p[c]);
            hi[c] = hi[c].max(p[c]);
        }
    }
    let mut best = 0usize;
    let mut best_range = 0u8;
    for c in 0..3 {
        let r = hi[c] - lo[c];
        if r > best_range {
            best_range = r;
            best = c;
        }
    }
    best
}

fn split_box(mut b: Vec<[u8; 3]>) -> (Vec<[u8; 3]>, Vec<[u8; 3]>) {
    let ch = widest_channel(&b);
    b.sort_unstable_by_key(|p| p[ch]);
    let mid = b.len() / 2;
    let right = b.split_off(mid);
    (b, right)
}

fn average(b: &[[u8; 3]]) -> [u8; 3] {
    if b.is_empty() {
        return [0, 0, 0];
    }
    let mut sum = [0u64; 3];
    for p in b {
        for c in 0..3 {
            sum[c] += p[c] as u64;
        }
    }
    let n = b.len() as u64;
    [(sum[0] / n) as u8, (sum[1] / n) as u8, (sum[2] / n) as u8]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_returns_black() {
        assert_eq!(median_cut(&[], 8), vec![[0, 0, 0]]);
    }

    #[test]
    fn respects_max_colors() {
        let pixels: Vec<[u8; 3]> = (0u32..64)
            .map(|i| [(i * 4) as u8, (255 - i * 4) as u8, ((i * 2) % 256) as u8])
            .collect();
        let pal = median_cut(&pixels, 8);
        assert!(pal.len() <= 8 && !pal.is_empty());
    }

    #[test]
    fn fewer_colors_than_max_when_few_distinct() {
        let pixels = vec![[10, 10, 10], [10, 10, 10], [250, 250, 250]];
        let pal = median_cut(&pixels, 16);
        // chỉ 2 màu phân biệt -> palette <= 2 (không nhồi tới 16)
        assert!(pal.len() <= 2, "got {} colors", pal.len());
    }

    #[test]
    fn two_clusters_split_reasonably() {
        let mut pixels = vec![[0u8, 0, 0]; 50];
        pixels.extend(vec![[255u8, 255, 255]; 50]);
        let pal = median_cut(&pixels, 2);
        assert_eq!(pal.len(), 2);
        // một màu tối, một màu sáng
        let mut lum: Vec<u32> = pal
            .iter()
            .map(|p| p[0] as u32 + p[1] as u32 + p[2] as u32)
            .collect();
        lum.sort_unstable();
        assert!(lum[0] < 100 && lum[1] > 600);
    }
}
