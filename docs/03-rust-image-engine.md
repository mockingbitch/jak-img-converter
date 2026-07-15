# PixelForge — 01-image-pipeline: Rust Image Engine (thuật toán xử lý ảnh)

> Mã tài liệu: `01-image-pipeline`
> Trạng thái: Draft 1.0
> Đối tượng đọc: backend engineer (Rust), tác giả plugin xử lý ảnh, reviewer thuật toán.
> Phụ thuộc: `00-foundation` là **Source of Truth** cho kiểu dữ liệu. Khi có mâu thuẫn về `Rgba8`, `Oklab`, `PixelBuffer`, `Palette`, `PfError`, limit/invariant thì `00-foundation` thắng.

Tài liệu này đặc tả **engine xử lý ảnh viết bằng Rust**: pipeline convert từ ảnh thường sang pixel art, các thuật toán resize / quantize / dither / color-distance, background removal / crop, song song hoá bằng `rayon`, và module layout. Toàn bộ pixel buffer canonical sống ở Rust (INV-ARCH-1); frontend chỉ nhận snapshot để blit lên Canvas (INV-ARCH-2). Mọi tính năng ở đây phải mô hình hoá được như plugin (INV-ARCH-3): các thuật toán được đóng gói sau `trait` mở (§14), plugin bổ sung được `Resampler`/`Quantizer`/`Ditherer` mới mà không sửa core.

Tham chiếu chéo:

| Doc | Liên quan |
|-----|-----------|
| `00-foundation` | §5.2 Color/OKLab, §5.4 PixelBuffer, §5.3 Palette, §6 Error, §9 Limits |
| `02-canvas-renderer` | Nhận `PixelSnapshot`, xử lý `pixel_size` khi hiển thị (khác với export block-scale ở §12) |
| `03-undo-history` | Convert phát sinh `CommandRecord::ReplaceContent`/`DrawPixels` khi ghi đè Cel |
| `04-palette-system` | Extract/Merge/Sort/Replace (§9) — tài liệu này định nghĩa thuật toán lõi, `04` định nghĩa UI/ops |
| `06-export` | Encode PNG, block-scale theo `pixel_size`, lật trục cho engine đích |
| `07-plugin-system` | Contract để plugin đăng ký thuật toán mới |
| `08-ipc-contract` | Command `convert_image`, `extract_palette`, `remove_background`... |

---

# 1. Mục đích & phạm vi

Engine chịu trách nhiệm **mọi phép biến đổi trên dữ liệu pixel**. Cụ thể:

1. Decode ảnh import (PNG/JPG/JPEG; WEBP tương lai) → `PixelBuffer` (Image space).
2. Pre-process: gamma/premultiply, background removal, crop.
3. Resize (downscale/upscale) sang `gridSize` (Pixel-grid space) bằng 4 thuật toán.
4. Quantize màu về `colorCount ∈ [2, 256]` với palette Auto/Custom/Import/Lock.
5. Dither (None / Floyd-Steinberg / Bayer / Atkinson / Sierra).
6. Post-process (alpha cleanup, optional block-scale cho preview).
7. Encode ra PNG (working asset + export).

**Không** thuộc phạm vi: render lên màn hình (xem `02-canvas-renderer`), thao tác tile/spritesheet (xem `05`), export format engine đích (xem `06`). Ở đây chỉ đặc tả **thuật toán và hợp đồng dữ liệu vào/ra** của từng stage.

**Ràng buộc số học (INV-PIPE-0)**: mọi phép nội suy/trung bình màu (resize, error-diffusion, merge) PHẢI thực hiện trong **linear light** hoặc **OKLab**, KHÔNG cộng/trung bình trực tiếp trên byte sRGB (gamma-encoded). Chi tiết §4.3, §6.3, §7.

---

# 2. Sơ đồ pipeline convert

## 2.1 Các stage & luồng dữ liệu

```
 INPUT bytes (PNG/JPG/WEBP)
        │
        ▼
 ┌──────────────┐  Image space, sRGB u8, straight alpha
 │ 1. DECODE    │  -> PixelBuffer (iw × ih)                         [bắt buộc]
 └──────────────┘
        │
        ▼
 ┌──────────────┐  toggleable từng bước con
 │ 2. PRE       │  a) crop / auto-bbox        [tùy chọn]
 │  PROCESS     │  b) background removal      [tùy chọn]
 │              │  c) sRGB->linear + premultiply  [bắt buộc nếu resize != Nearest]
 └──────────────┘
        │
        ▼
 ┌──────────────┐  Image space -> Pixel-grid space
 │ 3. RESIZE    │  Nearest | Bilinear | Bicubic | Lanczos           [bắt buộc]
 │  (RESAMPLE)  │  scale = gridSize / imageSize (per-axis)
 └──────────────┘
        │
        ▼  un-premultiply + linear->sRGB (nếu đã linear hoá)
 ┌──────────────┐
 │ 4. QUANTIZE  │  MedianCut | Wu | KMeansOklab | FixedPalette      [tùy chọn: bỏ qua nếu colorCount==0/truecolor]
 │              │  -> Palette (≤ colorCount) + index map / rgba map
 └──────────────┘
        │
        ▼
 ┌──────────────┐  cần Palette từ stage 4 (hoặc palette khoá)
 │ 5. DITHER    │  None | FloydSteinberg | Bayer | Atkinson | Sierra [tùy chọn]
 └──────────────┘
        │
        ▼
 ┌──────────────┐  a) alpha threshold snap        [tùy chọn]
 │ 6. POST      │  b) block-scale (pixel_size) cho preview/export  [tùy chọn]
 └──────────────┘
        │
        ▼
 ┌──────────────┐
 │ 7. ENCODE    │  PNG (working/*.png, export/*.png)                [khi persist/export]
 └──────────────┘
        │
        ▼  ConvertResult { buffer, palette?, stats }
```

## 2.2 Bảng bật/tắt stage

Mỗi stage con có cờ trong `ConvertOptions`. Ràng buộc phụ thuộc:

| Stage | Cờ | Bắt buộc | Phụ thuộc / ràng buộc |
|-------|----|----------|------------------------|
| Decode | — | Có | Luôn chạy đầu tiên |
| Crop / auto-bbox | `pre.crop` | Không | Chạy trước background removal để giảm diện tích xử lý |
| Background removal | `pre.background` | Không | Sinh alpha; nếu dùng chroma-key nên chạy **trước** linear hoá |
| Linearize + premultiply | (nội bộ) | Có nếu `resize != Nearest` | Nearest bỏ qua (không trung bình) |
| Resize | `target` | Có | `validate_canvas(gw, gh)` trước cấp phát (INV-LIMIT-1) |
| Quantize | `color.mode != TrueColor` | Không | Sinh/dùng `Palette`; Dither cần output của nó |
| Dither | `dither.kind != None` | Không | Yêu cầu có palette (từ Quantize hoặc palette khoá) |
| Alpha snap | `post.alpha_snap` | Không | Sau dither để không phá error-diffusion |
| Block-scale | `post.pixel_size > 1` | Không | Chỉ áp cho buffer xuất PNG; buffer canonical giữ ở grid size (§12.2) |
| Encode | — | Khi persist | Dùng crate `png` |

**INV-PIPE-1**: thứ tự stage là bất biến; plugin chỉ được chèn xử lý **trong** một stage (qua trait tương ứng), không đảo thứ tự stage.

---

# 3. `ConvertOptions` và kiểu vào/ra

Struct cấu hình gói toàn bộ lựa chọn Convert trong README §6.2. Theo Quy ước serialization của `00-foundation` §4 (camelCase struct, kebab-case unit enum).

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertOptions {
    /// Pixel Resolution đích (Pixel-grid space), ví dụ 64x36, 128x72, 256x144.
    pub target: GridSize,
    /// Resize/Resample algorithm.
    #[serde(default)]
    pub resize: ResizeAlgorithm,
    /// Tùy chọn màu (quantize + palette mode + color count).
    #[serde(default)]
    pub color: ColorOptions,
    /// Tùy chọn dithering.
    #[serde(default)]
    pub dither: DitherOptions,
    /// Pre-process (crop, background removal).
    #[serde(default)]
    pub pre: PreProcessOptions,
    /// Post-process (alpha snap, block scale).
    #[serde(default)]
    pub post: PostProcessOptions,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GridSize { pub width: u32, pub height: u32 }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ResizeAlgorithm {
    #[default] Nearest,      // nearest-neighbor
    Bilinear,
    Bicubic,                 // Catmull-Rom (Keys, a = -0.5) mặc định
    Lanczos,                 // Lanczos-3 mặc định
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorOptions {
    /// TrueColor => bỏ qua quantize. Ngược lại 2..=256.
    pub color_count: ColorCount,
    /// Nguồn palette: Auto | Custom | Import | Locked.
    pub palette_mode: PaletteMode,
    /// Thuật toán quantize khi palette_mode == Auto (hoặc phần chưa khoá).
    #[serde(default)]
    pub quantizer: QuantizerKind,
    /// Palette do người dùng cấp (Custom/Import/Locked). Bỏ qua nếu Auto.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub palette: Option<Palette>,      // Palette theo 00-foundation §5.3
    /// Metric khoảng cách màu dùng cho nearest-in-palette.
    #[serde(default)]
    pub metric: ColorMetric,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ColorCount { TrueColor, Fixed(u16) }   // Fixed ∈ [2,256]

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PaletteMode {
    #[default] Auto,   // Auto Detect: sinh palette bằng quantizer
    Custom,            // dùng palette người dùng, map nearest
    Import,            // như Custom, palette nhập từ GPL/HEX/JSON (xem 04)
    Locked,            // giữ entry locked; sinh phần còn lại (constrained)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum QuantizerKind {
    #[default] Wu,          // mặc định: chất lượng/tốc độ cân bằng, deterministic
    MedianCut,              // nhanh nhất, đơn giản
    KMeansOklab,            // chất lượng cao nhất, chậm nhất
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ColorMetric {
    #[default] Oklab,   // ΔE_OK Euclidean — mặc định (xem §7)
    Rgb,                // Euclidean sRGB (nhanh, kém chính xác)
    Ciede2000,          // chính xác nhất, đắt
}
```

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DitherOptions {
    pub kind: DitherKind,
    /// 0..=1: cường độ error/threshold (1.0 = full). Cho phép giảm nhiễu.
    #[serde(default = "default_strength")]
    pub strength: f32,
    /// Chỉ áp cho error-diffusion. Zig-zag để giảm artefact hướng.
    #[serde(default = "default_true")]
    pub serpentine: bool,
    /// Kích thước ma trận Bayer (2/4/8). Bỏ qua với kind khác.
    #[serde(default = "default_bayer")]
    pub bayer_size: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DitherKind {
    #[default] None,
    FloydSteinberg,
    Bayer,          // ordered
    Atkinson,
    Sierra,         // Sierra-3 (full)
}
fn default_strength() -> f32 { 1.0 }
fn default_true() -> bool { true }
fn default_bayer() -> u8 { 4 }
```

```rust
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreProcessOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crop: Option<CropSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<BackgroundRemoval>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostProcessOptions {
    /// Nếu Some(t): alpha < t -> 0, alpha >= t -> 255 (snap nhị phân).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alpha_snap: Option<u8>,
    /// Block-scale nearest cho export PNG (Pixel Size 2/4/8/16/32). 1 = không.
    #[serde(default = "default_one")]
    pub pixel_size: u32,
}
fn default_one() -> u32 { 1 }
```

Kết quả:

```rust
pub struct ConvertResult {
    /// Buffer canonical ở Pixel-grid space (chưa block-scale).
    pub buffer: PixelBuffer,          // 00-foundation §5.4
    /// Palette sinh ra (Auto/Wu/...) hoặc palette đã dùng (Custom/Locked). None nếu TrueColor.
    pub palette: Option<Palette>,     // 00-foundation §5.3
    /// Chỉ số phục vụ UI/telemetry.
    pub stats: ConvertStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertStats {
    pub input_size: GridSize,
    pub output_size: GridSize,
    pub unique_colors_in: u32,
    pub palette_colors_out: u16,
    pub mean_quant_error: f32,   // ΔE_OK trung bình sau quantize+dither
    pub elapsed_ms: u32,
}
```

**Chữ ký hàm pipeline chính:**

```rust
/// Toàn bộ pipeline convert. Đầu vào là bytes file gốc (đã đọc), đầu ra ConvertResult.
/// Không đọc/ghi đĩa (thuần tính toán) — I/O do lớp command (08-ipc) đảm nhận.
pub fn convert(input: &[u8], opts: &ConvertOptions) -> PfResult<ConvertResult>;

/// Biến thể khi ảnh đã decode sẵn (re-convert từ original buffer đã cache).
pub fn convert_buffer(src: &PixelBuffer, opts: &ConvertOptions) -> PfResult<ConvertResult>;
```

---

# 4. Stage 1–2: Decode & Pre-process

## 4.1 Decode

Dùng crate `image` để nhận diện định dạng và decode; PNG dùng crate `png` cho path nhanh. Luôn chuẩn hoá về **RGBA8 straight alpha, sRGB** (INV-BUF, §5.4 foundation).

```rust
pub fn decode(input: &[u8]) -> PfResult<PixelBuffer> {
    // 1) Guard kích thước trước khi cấp phát (chống decode-bomb).
    let (w, h) = image::io::Reader::new(std::io::Cursor::new(input))
        .with_guessed_format()?
        .into_dimensions()
        .map_err(|_| PfError::Decode(DecodeError::Corrupt))?;
    if w > MAX_IMPORT_DIM || h > MAX_IMPORT_DIM {
        return Err(PfError::Decode(DecodeError::TooLarge { w, h }));
    }
    if (w as u64) * (h as u64) > MAX_IMPORT_PIXELS {
        return Err(PfError::Decode(DecodeError::TooLarge { w, h }));
    }
    // 2) Decode -> RGBA8.
    let img = image::load_from_memory(input)
        .map_err(map_decode_err)?          // -> DecodeError::UnsupportedFormat / Corrupt
        .into_rgba8();
    // 3) Bọc vào PixelBuffer (stride = w*4, packed).
    Ok(PixelBuffer::from_rgba8(w, h, img.into_raw()))
}
```

| Định dạng | Trạng thái | Ghi chú decode |
|-----------|-----------|----------------|
| PNG | v0.1 | 8/16-bit → hạ về 8-bit; palette PNG → expand RGBA |
| JPG/JPEG | v0.1 | Không alpha → set `a = 255`; giữ sRGB |
| WEBP | Future | Bật qua feature-flag crate `image`; API không đổi |

`map_decode_err`: `ImageError::Unsupported → DecodeError::UnsupportedFormat`, `ImageError::Decoding → DecodeError::Corrupt`. Xem `00-foundation` §8.1.

## 4.2 Crop & auto bounding-box

```rust
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum CropSpec {
    /// Crop theo hình chữ nhật tường minh (Image space).
    Rect(Rect),                    // Rect từ 00-foundation §5.7
    /// Detect Bounding Box: cắt sát vùng không trong suốt (alpha > threshold).
    AutoAlpha { threshold: u8 },
}

/// Trả về sub-buffer copy. Rect bị clamp vào biên ảnh.
pub fn crop(src: &PixelBuffer, spec: CropSpec) -> PfResult<PixelBuffer>;

/// Bounding box của pixel có alpha > threshold. None nếu ảnh trống.
pub fn detect_bbox(src: &PixelBuffer, threshold: u8) -> Option<Rect>;
```

`AutoAlpha` = nền tảng cho "Detect Bounding Box" ở Sprite Sheet (`05-tileset-spritesheet`). Thuật toán: quét 1 lượt tìm `min_x/min_y/max_x/max_y` của pixel `a > threshold` (song song hoá bằng reduce, §13). Trả `Rect { x, y, w=max_x-min_x+1, h=max_y-min_y+1 }`.

## 4.3 Gamma / linear-light & premultiply (chuẩn bị resample)

**Rationale**: sRGB byte là giá trị gamma-encoded. Trung bình trực tiếp trên byte làm ảnh **tối/sáng sai** (đặc biệt vùng chuyển màu) và tạo viền tối quanh biên. Do đó trước resample ta chuyển sang **linear light** và **premultiply alpha** để màu của pixel trong suốt không "rỉ" vào láng giềng.

Buffer làm việc trung gian dùng `f32` per-channel:

```rust
/// Buffer trung gian linear-light, premultiplied, cho resample/dither chính xác.
pub struct LinearRgbaF32 {
    pub width: u32,
    pub height: u32,
    /// [r,g,b,a] * width * height, r/g/b đã premultiply theo a (a giữ 0..1 straight).
    pub data: Vec<f32>,
}

pub fn to_linear_premul(src: &PixelBuffer) -> LinearRgbaF32 {
    // r_lin = srgb_to_linear(r/255) * a01 ; a = a/255 (không gamma).
}
pub fn from_linear_premul(src: &LinearRgbaF32) -> PixelBuffer {
    // un-premultiply: rgb_lin / a01 (a01>0), else 0; linear_to_srgb; round u8.
}
```

`srgb_to_linear` / `linear_to_srgb` dùng đúng công thức trong `00-foundation` §5.2 (IEC 61966-2-1). **Alpha không qua gamma** — alpha đã tuyến tính.

**INV-PIPE-2**: nếu `resize == Nearest` **và** không có dither/quantize dùng trung bình, engine được phép bỏ qua linear hoá (nearest không trung bình màu, không sinh sai gamma). Ngược lại linear hoá là bắt buộc trước resample.

---

# 5. Stage 3: Resize / Resample

## 5.1 Nguyên tắc chung

- Convert phần lớn là **downscale** (ví dụ 1920×1080 → 64×36). Downscale cần **low-pass** (anti-alias) để tránh aliasing; nếu không, chi tiết nhỏ nhảy ngẫu nhiên.
- Resampling là **separable**: chạy 2 pass 1-D (ngang rồi dọc) với cùng kernel — độ phức tạp `O(out·support)` thay vì `O(out·support²)`.
- Làm việc trên `LinearRgbaF32` premultiplied (§4.3), trừ Nearest.

Scale per-axis theo `00-foundation` §3.2:

```
scaleX = gridWidth  / imageWidth
scaleY = gridHeight / imageHeight     // độc lập từng trục
```

## 5.2 Công thức tính weight (một pass 1-D)

Với pixel output `i`, tâm mẫu trong source (ánh xạ chuẩn "half-pixel center"):

```
center = (i + 0.5) / scale - 0.5          // toạ độ source (liên tục)
```

Bán kính support hiệu dụng (điểm mấu chốt cho downscale):

```
// filter_radius: bán kính gốc của kernel (Nearest .5, Bilinear 1, Bicubic 2, Lanczos a)
// khi downscale (scale<1) kéo giãn support ra 1/scale để low-pass đúng.
inv_scale = if scale < 1.0 { 1.0/scale } else { 1.0 }
support   = filter_radius * inv_scale
left  = ceil(center - support)
right = floor(center + support)
for j in left..=right (clamp 0..src_len-1):
    t = (j - center) / inv_scale          // co toạ độ về miền kernel gốc
    w[j] = kernel(t)
normalize: w[j] /= Σ w[j]                  // đảm bảo tổng = 1 (bảo toàn năng lượng)
out[i] = Σ w[j] * src[j]
```

**INV-RESIZE-1**: tổng weight sau chuẩn hoá = 1 (bảo toàn độ sáng). **INV-RESIZE-2**: downscale luôn dùng `support = radius/scale` (nếu không sẽ aliasing). Với upscale (`scale ≥ 1`) giữ `support = radius`.

Precompute một bảng weight per-axis (mỗi output index có list `(src_index, weight)`), tái dùng cho mọi row/column → tính kernel 1 lần.

## 5.3 Bốn kernel

### Nearest Neighbor — `filter_radius = 0.5`

```
kernel(t) = if |t| <= 0.5 { 1 } else { 0 }
```
Không nội suy. Không cần linear-light. Cho biên **cứng**, giữ pixel gốc nguyên vẹn.

### Bilinear (tent) — `filter_radius = 1.0`

```
kernel(t) = max(0, 1 - |t|)
```

### Bicubic — Catmull-Rom (Keys), `a = -0.5`, `filter_radius = 2.0`

```
|t| <= 1 : (a+2)|t|^3 - (a+3)|t|^2 + 1
1<|t|<2  : a|t|^3 - 5a|t|^2 + 8a|t| - 4a
else     : 0
```

Với `a = -0.5` (mặc định, sắc nét, không blur quá). Tùy chọn Mitchell-Netravali (`B=C=1/3`) mượt hơn — có thể lộ ra qua plugin, không thuộc core.

### Lanczos — `a = 3` (Lanczos-3), `filter_radius = 3.0`

```
sinc(x) = if x == 0 { 1 } else { sin(pi*x) / (pi*x) }
kernel(t) = if |t| < a { sinc(t) * sinc(t/a) } else { 0 }
```

`a = 3` mặc định (chất lượng cao, ringing nhẹ). `a = 2` (Lanczos-2) làm tùy chọn.

```rust
#[inline]
fn kernel(algo: ResizeAlgorithm, t: f32) -> f32 {
    let x = t.abs();
    match algo {
        ResizeAlgorithm::Nearest  => if x <= 0.5 { 1.0 } else { 0.0 },
        ResizeAlgorithm::Bilinear => (1.0 - x).max(0.0),
        ResizeAlgorithm::Bicubic  => {           // a = -0.5
            const A: f32 = -0.5;
            if x <= 1.0 { (A+2.0)*x*x*x - (A+3.0)*x*x + 1.0 }
            else if x < 2.0 { A*x*x*x - 5.0*A*x*x + 8.0*A*x - 4.0*A }
            else { 0.0 }
        }
        ResizeAlgorithm::Lanczos  => {           // a = 3
            const A: f32 = 3.0;
            if x < A { sinc(t) * sinc(t / A) } else { 0.0 }
        }
    }
}
#[inline] fn sinc(x: f32) -> f32 {
    if x == 0.0 { 1.0 } else { let px = std::f32::consts::PI * x; px.sin() / px }
}
#[inline] fn filter_radius(a: ResizeAlgorithm) -> f32 {
    match a { ResizeAlgorithm::Nearest => 0.5, ResizeAlgorithm::Bilinear => 1.0,
              ResizeAlgorithm::Bicubic => 2.0, ResizeAlgorithm::Lanczos => 3.0 }
}
```

## 5.4 So sánh & khi nào dùng

| Algorithm | Chất lượng downscale | Tốc độ | Đặc trưng | Khi nào dùng |
|-----------|----------------------|--------|-----------|--------------|
| **Nearest** | Kém (aliasing) | Nhanh nhất | Biên cứng, giữ pixel gốc | Ảnh vốn đã là pixel art / muốn giữ hard edge; upscale block; preview nhanh |
| **Bilinear** | Trung bình | Nhanh | Mượt, hơi mờ | Downscale nhẹ, ảnh ít chi tiết cao tần |
| **Bicubic** | Tốt | Vừa | Sắc nét hơn bilinear, ít ringing | **Mặc định thực dụng** cho ảnh photo → pixel |
| **Lanczos** | Tốt nhất | Chậm nhất | Giữ chi tiết tốt, có ringing nhẹ | Downscale mạnh cần giữ chi tiết; ảnh nhiều texture |

Mặc định enum là `Nearest` (an toàn, khớp kỳ vọng "pixel" của nhiều user), nhưng UI convert nên gợi ý `Bicubic`/`Lanczos` khi tỉ lệ downscale lớn. Trade-off cốt lõi: **anti-alias (mượt, chống nhiễu) ↔ crisp (giữ biên cứng)**.

**INV-RESIZE-3**: kết quả resize được `validate_canvas(gridWidth, gridHeight)` (INV-LIMIT-1) **trước** khi cấp phát buffer đích.

---

# 6. Stage 4: Color Quantization

Mục tiêu: giảm số màu về `colorCount ∈ [2,256]`, sinh `Palette` và map mỗi pixel → màu palette gần nhất (theo metric §7). README yêu cầu Color Count ∈ {2,4,8,16,32,64,128,256} nhưng engine chấp nhận **mọi** N ∈ [2,256].

## 6.1 Giao diện chung

```rust
pub trait Quantizer {
    /// Sinh palette N màu từ tập mẫu pixel (đã bỏ pixel fully-transparent).
    /// samples: slice Rgba8 (opaque). n: số màu đích 2..=256.
    fn build_palette(&self, samples: &[Rgba8], n: u16) -> PfResult<Vec<Rgba8>>;
}
```

Sau khi có palette, **remap** dùng chung (không phụ thuộc quantizer):

```rust
/// Map buffer -> nearest palette color (không dither). Song song theo hàng (§13).
pub fn remap_nearest(buf: &mut PixelBuffer, palette: &[Rgba8], metric: ColorMetric);
```

Alpha xử lý riêng: pixel `a == 0` giữ `TRANSPARENT`, không tham gia palette. Nếu ảnh có bán trong suốt, có 2 lựa chọn (config): (a) coi màu theo RGB, giữ alpha gốc; (b) đưa 1 slot palette cho "transparent". Mặc định (a).

## 6.2 Median Cut (Heckbert)

Nhanh, đơn giản, deterministic. Chia không gian màu bằng cách cắt hộp bao theo trục dài nhất tại **trung vị**.

```
build_palette_median_cut(samples, n):
  box0 = bounding_box(samples)               // min/max mỗi kênh
  boxes = [ box0 ]                            // priority queue theo (kích thước * count)
  while boxes.len() < n and có box chia được:
      b = pop box có "ưu tiên" lớn nhất       // ưu tiên = độ dài trục dài nhất * pixel count
      axis = trục có (max-min) lớn nhất của b  // r|g|b (hoặc L|a|b nếu OKLab)
      sort pixel trong b theo axis
      mid = median index
      (b1, b2) = split b tại mid
      push b1, b2
  palette = [ mean_color(b) for b in boxes ]  // trung bình (trong linear/OKLab) mỗi box
```

- **Không gian cắt**: khuyến nghị cắt trong **OKLab** (chuyển samples → Oklab một lần) để phân hoạch bám cảm quan; trung bình box tính trong OKLab rồi `to_rgba8`. Cho phép biến thể RGB (nhanh hơn ~1.3×).
- **N bất kỳ**: dùng priority queue nên không cần N là luỹ thừa 2.
- **Trade-off**: nhanh, bộ nhớ thấp; nhưng chọn màu đại diện chưa tối ưu (median không tối thiểu variance) → dễ mất màu accent nhỏ.

## 6.3 Wu (variance minimization) — **mặc định**

Thuật toán Xiaolin Wu: dùng histogram 3D + moment tích luỹ, greedy cắt hộp tối thiểu hoá **variance tổng**. Chất lượng cao hơn median cut, vẫn deterministic và nhanh (không lặp).

```
Cấu trúc: histogram 3D kích thước (K+1)^3 với K = 32 (bin = channel >> 3, 5-bit).
Moments tích luỹ (prefix-sum 3D) trên toàn cube:
  wt[r][g][b]  = số pixel
  mr, mg, mb   = tổng kênh r/g/b
  m2           = tổng (r^2+g^2+b^2)   // cho variance

var(box):
  s  = Σ wt trong box
  sr = Σ mr ; sg = Σ mg ; sb = Σ mb   // qua công thức volume 8-điểm của prefix-sum
  return (Σ m2) - (sr^2 + sg^2 + sb^2)/s     // between-... => giá trị cần giảm

build_palette_wu(samples, n):
  build histogram + prefix-sum moments
  boxes = [ full_cube ]
  while boxes.len() < n:
      chọn box có "khả năng giảm variance khi cắt" lớn nhất
      với box đó, thử mọi mặt cắt trên 3 trục, chọn cut tối đa hoá
          var(box) - var(left) - var(right)
      nếu không cắt được (box đơn) => đánh dấu, dừng nhánh
      thay box bằng (left, right)
  palette[i] = ( sr/s, sg/s, sb/s ) của box i   // tâm khối lượng
```

- **Không gian**: bản gốc trên RGB (bin 5-bit). Để bám cảm quan hơn, PixelForge chạy Wu trên **linear RGB** (chuyển 1 lần) — variance trong linear nhất quán với năng lượng ánh sáng. (Biến thể OKLab-binned có thể bật qua plugin.)
- **Bộ nhớ**: 4 mảng `(33)^3` (~35937 phần tử) × f64 ≈ 1.1 MB — hằng số, không phụ thuộc ảnh.
- **Trade-off**: chất lượng gần K-means nhưng chạy 1 lượt (không lặp), deterministic → chọn làm **default** (`QuantizerKind::Wu`).

## 6.4 K-means trong OKLab — chất lượng cao nhất

```
build_palette_kmeans_oklab(samples, n):
  pts = samples.map(to_oklab)                 // sang không gian cảm quan
  centroids = kmeans_pp_init(pts, n)          // k-means++ để tránh init xấu
  repeat up to MAX_ITERS (=~ 16) or tới khi hội tụ:
      assign: mỗi pt -> centroid gần nhất (ΔE_OK)   // song song, §13
      update: centroid = mean(pts gán vào nó)       // mean trong OKLab
      nếu tổng dịch chuyển centroid < EPS: break
  palette = centroids.map(|c| c.to_rgba8(255))

kmeans_pp_init(pts, n):
  c0 = random pt (seed cố định để deterministic)
  for k in 1..n:
     D(x) = min distance^2 tới các centroid đã chọn
     chọn pt mới với xác suất ∝ D(x)         // hoặc chọn argmax D(x) cho deterministic
```

- **MAX_ITERS**, **EPS**, và seed cố định → deterministic (quan trọng cho test/diff, xem `00-foundation` §6.2).
- Với ảnh lớn, sub-sample (ví dụ ≤ 100k mẫu ngẫu nhiên có seed) để giảm chi phí — palette hầu như không đổi.
- **Trade-off**: chất lượng cao nhất (tối thiểu hoá ΔE tổng), nhưng lặp nhiều lần và phụ thuộc init → chậm nhất; dùng khi user chọn "High quality".

## 6.5 Bảng đánh đổi quantizer

| Quantizer | Chất lượng | Tốc độ | Deterministic | Bộ nhớ | Khuyến nghị |
|-----------|-----------|--------|---------------|--------|-------------|
| Median Cut | Khá | ⭐⭐⭐ | Có | Thấp | Preview nhanh, N nhỏ |
| **Wu** | Tốt | ⭐⭐ | Có | ~1.1 MB cố định | **Mặc định** |
| K-means (OKLab) | Rất tốt | ⭐ | Có (seed cố định) | Trung bình | Chế độ "High quality" |

## 6.6 Áp dụng Palette mode

```
Auto     : samples = pixel opaque của buffer resize.
           palette = quantizer.build_palette(samples, n).
           source = PaletteSource::AutoDetect (00-foundation §5.3).

Custom   : palette = opts.color.palette (bắt buộc Some, else PfError::InvalidArg).
           KHÔNG sinh mới; remap_nearest theo entries.
           source = Custom.

Import   : như Custom nhưng entries nạp từ GPL/HEX/JSON (parse ở 04-palette-system).
           source = Imported.

Locked   : palette đầu vào có một số entry .locked == true.
           L = số entry locked. Giữ nguyên L entry đó.
           if n > L: sinh (n - L) màu mới bằng constrained quantize:
               - loại các pixel đã "đủ gần" (ΔE < LOCK_COVER_EPS) một entry locked
               - build_palette(residual_samples, n - L)
               - palette_final = locked_entries ++ new_entries
           if n <= L: chỉ dùng L entry locked (bỏ qua sinh mới), map nearest.
```

**INV-QUANT-1**: `palette.len() ≤ MAX_PALETTE_COLORS` (=256, `00-foundation` §9) và `≤ colorCount`. Vượt → `PfError::Palette(PaletteError::TooManyColors)`.
**INV-QUANT-2**: entry `locked` KHÔNG bị đổi màu bởi quantize (khớp `00-foundation` §5.3).
**INV-QUANT-3**: nếu `colorMode == Indexed` (`00-foundation` §5.10), index pixel trỏ theo **vị trí trong `entries`**, không theo `PaletteEntryId` (INV-PAL-2). Engine trả cả index map khi được yêu cầu Indexed output.

---

# 7. Color distance metric

## 7.1 Ba metric

| Metric | Công thức | Chi phí | Độ khớp cảm quan |
|--------|-----------|---------|------------------|
| **RGB Euclid** | `√(Δr²+Δg²+Δb²)` trên byte sRGB | Rẻ nhất | Kém (gamma + không đều) |
| **OKLab ΔE** | `√(ΔL²+Δa²+Δb²)` trong OKLab | Vừa (2×cbrt + matrix, cache được) | Tốt |
| **CIEDE2000** | ΔE00 (có bù L*, C*, H*, xoay hue) | Đắt (nhiều lượng giác) | Tốt nhất |

`OKLab::distance` đã định nghĩa trong `00-foundation` §5.2 (Euclidean trong OKLab).

## 7.2 CIEDE2000 (tùy chọn)

CIEDE2000 tính trên CIELAB với các hệ số hiệu chỉnh (`k_L=k_C=k_H=1`):

```
ΔL' = L2 - L1 ;  L_ = (L1+L2)/2
C1,C2 = chroma ;  C_ = (C1+C2)/2
G = 0.5 * (1 - sqrt(C_^7 / (C_^7 + 25^7)))
a1' = a1*(1+G) ; a2' = a2*(1+G)   (rồi tính lại C', h')
ΔC' = C2' - C1'
Δh' = ... (chuẩn hoá về [-180,180])
ΔH' = 2*sqrt(C1'*C2')*sin(Δh'/2)
S_L = 1 + 0.015*(L_-50)^2 / sqrt(20+(L_-50)^2)
S_C = 1 + 0.045*C_'
S_H = 1 + 0.015*C_'*T,  T = 1 - 0.17cos(h_'-30) + 0.24cos(2h_') + 0.32cos(3h_'+6) - 0.20cos(4h_'-63)
R_T = -2*sqrt(C_'^7/(C_'^7+25^7)) * sin(60*exp(-((h_'-275)/25)^2))
ΔE00 = sqrt( (ΔL'/S_L)^2 + (ΔC'/S_C)^2 + (ΔH'/S_H)^2 + R_T*(ΔC'/S_C)*(ΔH'/S_H) )
```

(Yêu cầu sRGB → XYZ → CIELAB. Chi tiết chuyển đổi để lại cho implementation; đây là hằng số chuẩn CIE.)

## 7.3 Quyết định default & lý do

**Default = `ColorMetric::Oklab` (ΔE_OK Euclidean).**

Lý do:
1. Bám cảm quan **gần bằng** CIEDE2000 cho khoảng cách nhỏ/vừa (đúng use-case quantize/merge) nhưng rẻ hơn nhiều bậc (không lượng giác).
2. OKLab đã là **working color space chuẩn** của hệ (`00-foundation` §5.2) → nhất quán, không phải nuôi 2 không gian.
3. Palette ≤ 256 entry → có thể **cache OKLab của palette** một lần, nearest-lookup chỉ còn cộng/trừ/nhân.

**RGB Euclid**: chỉ cho preview cực nhanh hoặc khi user cần khớp "raw RGB". **CIEDE2000**: chế độ chính xác cao (batch export, palette matching khó); đắt nên không mặc định.

**Lưu ý lượng tử hoá (INV-PIPE-0 nhắc lại)**: chọn màu gần nhất và tính error PHẢI trong **linear** hoặc **perceptual (OKLab)** space, KHÔNG trên byte sRGB. Cụ thể pipeline: nearest-in-palette bằng ΔE_OK; error diffusion tích luỹ trong **linear RGB float** (§10.2). Trộn hai không gian cần nhất quán (§10.2 giải thích lựa chọn).

```rust
pub trait ColorDistance {
    fn distance(&self, a: Rgba8, b: Rgba8) -> f32;   // càng nhỏ càng gần
}
pub struct OklabMetric { /* có thể giữ cache Oklab của palette */ }
pub struct RgbMetric;
pub struct Ciede2000Metric;

/// Nearest-in-palette với cache OKLab của palette (khởi tạo 1 lần).
pub struct PaletteMatcher {
    palette_oklab: Vec<Oklab>,     // song song vị trí với entries
    metric: ColorMetric,
}
impl PaletteMatcher {
    pub fn new(palette: &[Rgba8], metric: ColorMetric) -> Self { /* precompute oklab */ }
    /// Trả index màu palette gần nhất. O(palette.len()); brute-force đủ vì ≤256.
    pub fn nearest(&self, c: Rgba8) -> usize { /* argmin distance */ }
}
```

Với palette ≤ 256, nearest brute-force `O(N)` là đủ nhanh; nếu cần, tương lai dùng k-d tree trong OKLab (hoãn, YAGNI).

---

# 8. (đã gộp) — Quantize + Metric xem §6, §7

---

# 9. Palette extraction, Merge Similar, Sort, Replace

Đây là các thuật toán lõi cho `04-palette-system` (tài liệu `04` định nghĩa ops/UI, GPL/HEX/JSON I/O). Tất cả thao tác trên `Vec<Rgba8>`/`Palette` (`00-foundation` §5.3).

## 9.1 Extract Color (histogram)

```rust
/// Trích palette từ buffer theo tần suất. Trả tối đa `max` màu phổ biến nhất.
/// exact: nếu ảnh có ≤ max màu duy nhất -> trả đúng tập màu (không quantize).
///        ngược lại -> quantize bằng quantizer chỉ định.
pub fn extract_palette(
    buf: &PixelBuffer, max: u16, quantizer: QuantizerKind, metric: ColorMetric,
) -> PfResult<Vec<Rgba8>>;
```

Thuật toán: đếm tần suất bằng `HashMap<u32, u32>` (key = `Rgba8::to_u32`, `00-foundation` §5.2). Nếu `unique ≤ max` → trả theo tần suất giảm dần. Nếu `unique > max` → `quantizer.build_palette(samples, max)`.

## 9.2 Merge Similar

Gộp các entry có ΔE nhỏ hơn ngưỡng thành một màu (trung bình có trọng số theo tần suất).

```
merge_similar(entries, threshold, metric):
  // Union-Find trên đồ thị "gần nhau"
  oklab = entries.map(to_oklab)
  uf = UnionFind(entries.len())
  for i in 0..n: for j in i+1..n:
      if metric.distance(entries[i], entries[j]) <= threshold:
          uf.union(i, j)
  groups = uf.components()
  merged = for each group:
      // trung bình trong OKLab, có thể weight theo count nếu biết tần suất
      mean_oklab(group).to_rgba8(alpha=255)
  return merged   // giữ locked entry nguyên (không gộp entry locked)
```

- **INV-PAL** (`00-foundation` §5.3): entry `locked` không bị gộp/đổi. Nếu một group chứa entry locked, màu group = màu locked đó.
- Sau merge, **index remap** bắt buộc (INV-PAL-2) do `04-palette-system` xử lý: mọi pixel trỏ index cũ → index mới.

## 9.3 Sort

Sắp xếp entries phục vụ hiển thị. Không đổi màu, chỉ đổi thứ tự → **kèm remap index** (INV-PAL-2).

```rust
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PaletteSortKey {
    Luminance,   // theo OKLab L (khuyến nghị: cảm quan)
    Hue,         // theo hue trong OKLab (atan2(b,a))
    RgbLexical,  // (r,g,b) từ điển
    Popularity,  // theo tần suất giảm dần (cần count từ buffer)
}
pub fn sort_palette(entries: &mut Vec<PaletteEntry>, key: PaletteSortKey) -> Vec<usize>;
// trả về permutation old_index -> new_index để remap.
```

## 9.4 Replace Color

Thay một màu bằng màu khác trên toàn buffer; sinh `PixelPatch` (delta) cho Undo (`00-foundation` §5.11, `CommandRecord::ReplaceColor`).

```rust
/// Thay mọi pixel "khớp" from -> to. tolerance=0: khớp tuyệt đối; >0: ΔE_OK <= tolerance.
/// Trả PixelPatch để đẩy vào History (không tự apply lên Document).
pub fn replace_color(
    buf: &PixelBuffer, layer_id: LayerId, frame_id: FrameId,
    from: Rgba8, to: Rgba8, tolerance: f32, metric: ColorMetric,
) -> PixelPatch;
```

Chỉ ghi `PixelDelta` cho pixel thực sự đổi (delta rỗng nếu không match) — nhất quán INV-CMD (chỉ lưu pixel thay đổi).

---

# 10. Stage 5: Dithering

Dithering phân tán sai số lượng tử hoá để tạo ảo giác nhiều màu hơn palette. Hai họ: **ordered** (Bayer, không lan sai số, song song hoàn toàn) và **error-diffusion** (Floyd-Steinberg / Atkinson / Sierra, lan sai số, tuần tự theo hàng).

## 10.1 Ma trận / kernel chính xác

### Floyd-Steinberg (chia 16)

```
        (X)   7
    3    5    1        / 16
```
Offset (dx, dy, weight): `(+1,0,7)`, `(-1,+1,3)`, `(0,+1,5)`, `(+1,+1,1)`; chia 16.

### Atkinson (chia 8 — chỉ lan 6/8 tổng error → sáng hơn, nét hơn)

```
        (X)   1    1
    1    1    1
              1              / 8
```
Offset: `(+1,0,1)`, `(+2,0,1)`, `(-1,+1,1)`, `(0,+1,1)`, `(+1,+1,1)`, `(0,+2,1)`; **chia 8** (mỗi ô 1/8; tổng 6/8, phần 2/8 bị "mất" → đặc trưng Atkinson tương phản cao).

### Sierra (Sierra-3, full, chia 32)

```
             (X)   5    3
    2    4    5    4    2
         2    3    2                 / 32
```
Offset: `(+1,0,5)`,`(+2,0,3)`, `(-2,+1,2)`,`(-1,+1,4)`,`(0,+1,5)`,`(+1,+1,4)`,`(+2,+1,2)`, `(-1,+2,2)`,`(0,+2,3)`,`(+1,+2,2)`; chia 32.

Biến thể có thể bật qua plugin (không mặc định):
- **Sierra Two-Row** (chia 16): `(+1,0,4)`,`(+2,0,3)`,`(-2,+1,1)`,`(-1,+1,2)`,`(0,+1,3)`,`(+1,+1,2)`,`(+2,+1,1)`.
- **Sierra Lite** (chia 4): `(+1,0,2)`,`(-1,+1,1)`,`(0,+1,1)`.

```rust
pub struct DiffusionKernel {
    /// (dx, dy, numerator). dy >= 0, và dy==0 => dx>0 (nhân-quả theo scan).
    pub taps: &'static [(i32, i32, i32)],
    pub divisor: i32,
}
pub const FLOYD_STEINBERG: DiffusionKernel = DiffusionKernel {
    taps: &[(1,0,7),(-1,1,3),(0,1,5),(1,1,1)], divisor: 16 };
pub const ATKINSON: DiffusionKernel = DiffusionKernel {
    taps: &[(1,0,1),(2,0,1),(-1,1,1),(0,1,1),(1,1,1),(0,2,1)], divisor: 8 };
pub const SIERRA: DiffusionKernel = DiffusionKernel {
    taps: &[(1,0,5),(2,0,3),(-2,1,2),(-1,1,4),(0,1,5),(1,1,4),(2,1,2),
            (-1,2,2),(0,2,3),(1,2,2)], divisor: 32 };
```

### Bayer (ordered) — 2×2, 4×4, 8×8 và công thức đệ quy

Ma trận số nguyên (chưa chuẩn hoá):

```
B2 = | 0  2 |          B4 = |  0  8  2 10 |
     | 3  1 |               | 12  4 14  6 |
                            |  3 11  1  9 |
                            | 15  7 13  5 |
```

**Công thức đệ quy** (sinh mọi kích thước `2^k`):

```
B_1 = [ 0 ]
B_{2n}(i,j) = 4 * B_n(i mod n, j mod n) + q(i,j)
  với q =  0 nếu (i<n, j<n)  [góc trên-trái]
           2 nếu (i<n, j>=n) [góc trên-phải]
           3 nếu (i>=n, j<n) [góc dưới-trái]
           1 nếu (i>=n, j>=n)[góc dưới-phải]
```

Tức `B_{2n} = 4·B_n ⊗ U + [[0,2],[3,1]] ⊗ (all-ones n×n)`. `B8` sinh từ `B4` theo cùng quy tắc.

**Chuẩn hoá threshold** trong `[0,1)` (dùng để perturb trước khi lượng tử):

```
T(i,j) = (B_N(i,j) + 0.5) / N^2      // N = kích thước cạnh (2/4/8), N^2 = số ô
```

```rust
/// Sinh ma trận Bayer NxN (N là luỹ thừa 2) dạng số nguyên [0, N*N).
pub fn bayer_matrix(n: u32) -> Vec<u32> {
    assert!(n.is_power_of_two());
    let mut m = vec![0u32; 1];       // B_1
    let mut size = 1u32;
    while size < n {
        let ns = size * 2;
        let mut next = vec![0u32; (ns*ns) as usize];
        for i in 0..ns { for j in 0..ns {
            let base = 4 * m[((i%size)*size + (j%size)) as usize];
            let q = match (i < size, j < size) {
                (true,  true ) => 0, (true,  false) => 2,
                (false, true ) => 3, (false, false) => 1,
            };
            next[(i*ns + j) as usize] = base + q;
        }}
        m = next; size = ns;
    }
    m   // T(i,j) = (m[i*n+j] + 0.5) / (n*n)
}
```

## 10.2 Error-diffusion pseudocode + serpentine

Làm việc trên buffer **linear RGB float** (đã un-premultiply ở §5, hoặc giữ premultiplied nhưng nhất quán). Nearest-in-palette dùng ΔE_OK; error tích luỹ **trong linear RGB** (nhất quán không gian tích luỹ ↔ áp dụng). Đây là đánh đổi có chủ đích: matching bằng OKLab (bám cảm quan) nhưng khuếch tán trong linear (bảo toàn năng lượng khi cộng/trừ tuyến tính) — thực nghiệm cho kết quả ổn định; plugin có thể chọn khuếch tán trong OKLab nếu muốn.

```
error_diffuse(buf_lin /* f32 RGB, w×h */, matcher, kernel, strength, serpentine):
  for y in 0..h:
    reverse = serpentine and (y is odd)
    xs = if reverse { (0..w).rev() } else { 0..w }
    for x in xs:
       old = buf_lin[x,y]                          # đã cộng error tích luỹ
       idx = matcher.nearest( linear_to_srgb_u8(old) )
       new = palette_linear[idx]
       buf_lin[x,y] = new
       err = (old - new) * strength                # vector RGB trong linear
       for (dx, dy, wn) in kernel.taps:
           sx = if reverse { x - dx } else { x + dx }   # gương ngang khi đảo chiều
           sy = y + dy
           if in_bounds(sx, sy):
               buf_lin[sx,sy] += err * (wn / kernel.divisor)
  # sau vòng lặp: quantize xong; xuất index/rgba theo palette
```

- **Serpentine (INV-DITHER-1)**: hàng chẵn quét trái→phải, hàng lẻ phải→trái, và **lật `dx`** trên hàng đảo. Giảm artefact "kéo" theo một hướng — mặc định bật.
- **strength** ∈ [0,1] nhân vào error → giảm nhiễu khi user muốn dither nhẹ.
- **Alpha**: pixel `a == 0` không nhận error (bỏ qua tap trỏ vào pixel trong suốt hoàn toàn), tránh làm "hiện" màu ở vùng rỗng.

**INV-DITHER-2**: error-diffusion sinh cùng output với cùng input+seed (deterministic; không random). **INV-DITHER-3**: dither không tạo màu ngoài palette — mọi output pixel là một entry palette.

## 10.3 Ordered dither (Bayer) pseudocode

```
ordered_dither(buf_lin, matcher, bayer /*NxN normalized T*/, strength):
  # amount: biên độ perturb, tỉ lệ với khoảng cách trung bình giữa các mức palette
  for y in 0..h: for x in 0..w:            # song song hoàn toàn theo pixel (§13)
      t = bayer_T[x % N][y % N] - 0.5      # ∈ [-0.5, 0.5)
      perturbed = buf_lin[x,y] + t * amount * strength   # đẩy đều theo ma trận
      idx = matcher.nearest( linear_to_srgb_u8(perturbed) )
      out_index[x,y] = idx
```

- Không lan error → **embarrassingly parallel**, phù hợp `rayon` (§13).
- `amount` xấp xỉ bước lượng tử trung bình (ví dụ `255 / (levels-1)` cho palette đều; với palette bất kỳ dùng khoảng cách nearest-neighbor trung bình giữa entries).

## 10.4 So sánh dithering

| Kind | Họ | Song song | Đặc trưng | Khi nào dùng |
|------|-----|-----------|-----------|--------------|
| None | — | ✔ | Banding rõ | Palette đủ lớn / muốn phẳng |
| Floyd-Steinberg | error-diffusion | Tuần tự/hàng | Chi tiết tốt, nhiễu "worm" nhẹ | Mặc định phổ thông |
| Sierra | error-diffusion | Tuần tự/hàng | Mượt hơn FS, ít worm | Gradient lớn |
| Atkinson | error-diffusion | Tuần tự/hàng | Tương phản cao, ít lan (retro Mac) | Look pixel-art cổ điển |
| Bayer 2/4/8 | ordered | ✔ hoàn toàn | Mẫu ô lưới đều, ổn định theo frame | Animation (không nhấp nháy), tốc độ cao |

---

# 11. Stage 6: Post-process

```rust
/// Alpha snap nhị phân: a < t -> 0 ; a >= t -> 255. Loại bán trong suốt.
pub fn alpha_snap(buf: &mut PixelBuffer, threshold: u8);

/// Nhân bản mỗi pixel thành khối scale×scale (nearest). Dùng cho export PNG "chunky".
/// KHÔNG áp lên buffer canonical (xem §12.2). Trả buffer mới (w*scale, h*scale).
pub fn block_scale(buf: &PixelBuffer, scale: u32) -> PfResult<PixelBuffer>;
```

- `alpha_snap` chạy **sau** dither để error-diffusion không bị phá.
- `block_scale` (Pixel Size 2/4/8/16/32 của README) chỉ là phóng khối cho **hiển thị/export**; buffer canonical luôn ở grid resolution (Pixel-grid space, `00-foundation` §3). Trên Canvas, phóng to là việc của renderer (`02-canvas-renderer`), không dùng `block_scale`; `block_scale` chỉ phục vụ Single PNG export (`06-export`).

---

# 12. Stage 7: Encode

## 12.1 PNG

```rust
/// Encode PixelBuffer -> PNG bytes (RGBA8, sRGB chunk). Dùng cho working/*.png và export.
pub fn encode_png(buf: &PixelBuffer) -> PfResult<Vec<u8>>;

/// Encode Indexed (palette PNG) khi colorMode == Indexed: ghi PLTE + tRNS.
pub fn encode_png_indexed(indices: &[u8], w: u32, h: u32, palette: &[Rgba8]) -> PfResult<Vec<u8>>;
```

- Dùng crate `png`: color type `Rgba` (8-bit) cho truecolor; `Indexed` + `PLTE`/`tRNS` khi ≤256 màu và `colorMode == Indexed` — giữ file nhỏ và giữ đúng index (INV-QUANT-3).
- Ghi `sRGB` chunk (rendering intent = perceptual) để chuẩn màu (`00-foundation` §3.3).
- Working asset đặt tại `working/cel_<layerId>_<frameId>.png` (`00-foundation` §7.2). Encode ra đây theo INV-FS-2 (assets trước, `project.json` sau).

## 12.2 Bất biến encode

**INV-ENCODE-1**: buffer canonical persist ở **grid resolution** (không block-scale). **INV-ENCODE-2**: lật trục (nếu engine đích cần) chỉ xảy ra ở `06-export`, không rò rỉ vào core (`00-foundation` INV-COORD-1).

---

# 13. Song song hoá với `rayon`

## 13.1 Nguyên tắc phân rã

| Stage | Chiến lược | Ghi chú |
|-------|-----------|---------|
| Decode | Serial (do crate) | I/O-bound |
| Linearize / un-premultiply | `par_chunks_mut(stride)` theo **hàng** | Thuần map, không phụ thuộc |
| Resize (2 pass 1-D) | Pass ngang: `par` theo **hàng**; pass dọc: `par` theo **cột** | Weight table dùng chung (read-only) |
| Quantize — histogram/moment | `par_fold` + `reduce` gộp histogram cục bộ | Tránh contention: mỗi thread một histogram rồi cộng |
| Quantize — K-means assign | `par` theo pixel; update = reduce theo cluster | Iter tuần tự, trong iter song song |
| `remap_nearest` | `par` theo **hàng** (hoặc tile) | Mỗi pixel độc lập |
| Ordered dither (Bayer) | `par` theo **pixel/tile** | Embarrassingly parallel |
| Error-diffusion | **Serial theo hàng** (phụ thuộc dữ liệu) | Xem §13.3 |
| Background removal (chroma/alpha) | `par` theo **hàng** | Connected-component thì khác (§13.3) |
| Encode PNG | Serial (crate) | — |

Mẫu chia theo hàng (giữ `stride`, `00-foundation` §5.4):

```rust
use rayon::prelude::*;
pub fn map_rows_parallel<F: Fn(&mut [u8], u32) + Sync>(buf: &mut PixelBuffer, f: F) {
    let stride = buf.stride();
    let w = buf.width();
    buf.rows_mut() // &mut [u8] theo từng row (len = stride)
       .par_bridge()          // hoặc par_chunks_mut(stride) nếu packed
       .enumerate()
       .for_each(|(_y, row)| f(&mut row[..(w as usize)*4], w));
}
```

Chia **tile** (khối chữ nhật) dùng cho thao tác cần locality 2 chiều (ví dụ dựng histogram theo vùng, hoặc filter có cửa sổ): chia thành lưới tile `TILE×TILE` (ví dụ 64×64), `into_par_iter()` trên danh sách tile, gộp kết quả.

## 13.2 Histogram song song (Wu / extract)

```
par_fold: mỗi thread khởi tạo Local histogram (zero)
          gộp pixel của phần được chia vào Local
reduce  : cộng từng Local histogram thành Global (element-wise)
```
Tránh atomic per-pixel (chậm). Bộ nhớ = `num_threads × sizeof(histogram)` — với Wu histogram ~1.1 MB/thread, chấp nhận được.

## 13.3 Trường hợp không song song trực tiếp

- **Error-diffusion**: pixel `(x,y+1)` phụ thuộc error của `(x,y)` → không thể song song theo hàng an toàn. Chiến lược: (a) **giữ serial** cho một ảnh (một ảnh convert nhanh, đủ); (b) trong **batch convert/export** (README v0.4), song song **theo ảnh** (mỗi ảnh một task rayon) — tận dụng core tốt hơn mà không phá thứ tự. Không dùng block-parallel error diffusion ở core (phức tạp, artefact đường ghép).
- **Connected-component** (background removal, §14): BFS/flood-fill có phụ thuộc; giữ serial hoặc dùng union-find 2 pass (pass gán nhãn có thể chia hàng rồi hợp nhãn biên — hoãn tối ưu, mặc định serial).

**INV-PAR-1**: mọi output song song phải **bit-identical** với bản serial (không phụ thuộc thứ tự thread) → dùng reduce có phép cộng kết hợp/giao hoán, seed cố định.

---

# 14. Background removal & Crop (chi tiết)

## 14.1 Kiểu cấu hình

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum BackgroundRemoval {
    /// Chroma key: mọi pixel có ΔE(color, key) <= tolerance -> alpha 0.
    ChromaKey { key: Rgba8, tolerance: f32, metric: ColorMetric },
    /// Alpha threshold: pixel alpha < threshold -> alpha 0 (dọn viền bán trong suốt).
    AlphaThreshold { threshold: u8 },
    /// Connected component: flood-fill từ mép ảnh, xoá vùng nền liền khối
    /// gần màu seed (chỉ xoá pixel NỐI với biên -> giữ vùng cùng màu bên trong subject).
    FloodFromEdges { tolerance: f32, metric: ColorMetric },
}
```

## 14.2 Thuật toán

**Chroma key** — song song theo hàng:
```
for each pixel p:
    if metric.distance(p.rgb, key) <= tolerance: p.a = 0
```
Đơn giản, nhanh; nhược điểm: xoá cả pixel cùng màu key nằm trong subject.

**Alpha threshold** — song song theo hàng:
```
for each pixel p: if p.a < threshold { p.a = 0 }   // (tùy chọn: else p.a = 255)
```
Dùng khi ảnh đã có alpha nhưng viền bẩn.

**Flood from edges** (connected component) — serial (BFS/DFS):
```
seed = tập pixel biên (hàng 0, hàng h-1, cột 0, cột w-1)
visited = bitset
queue = seed pixel có màu gần "màu nền" (mẫu = màu trội ở biên)
while queue not empty:
   p = pop
   for n in 4-neighbors(p):
       if !visited[n] and distance(color[n], bg_ref) <= tolerance:
           visited[n] = true; color[n].a = 0; push n
```
Ưu điểm: chỉ xoá **nền liền khối** với mép → không đục thủng subject có cùng màu. Nhược điểm: tuần tự (§13.3), nhạy với chỗ nền chạm subject.

**Chọn mặc định**: `AlphaThreshold` (rẻ, an toàn) khi ảnh có alpha; `FloodFromEdges` cho ảnh nền phẳng không alpha; `ChromaKey` khi user chỉ định màu nền rõ.

Background removal chạy **stage 2b**, thường trước resize để giảm số pixel, nhưng chroma-key nên chạy trên sRGB **trước** linear hoá (so màu theo cảm quan sRGB user thấy).

## 14.3 Crop

Xem §4.2. `crop` trả sub-buffer copy; `detect_bbox` cho auto-crop. Cả hai clamp vào biên và trả `PfError::Selection(SelectionError::Empty)` nếu vùng rỗng.

---

# 15. Module layout & trait/struct chính

## 15.1 Cây module (`src-tauri/src/image/`)

```
image/
├── mod.rs              // re-export: convert(), convert_buffer(), ConvertOptions...
├── options.rs          // ConvertOptions, *Options, các enum (ResizeAlgorithm, DitherKind...)
├── decode.rs           // decode(), map_decode_err
├── encode.rs           // encode_png(), encode_png_indexed()
├── linear.rs           // LinearRgbaF32, to_linear_premul(), from_linear_premul()
├── resize/
│   ├── mod.rs          // trait Resampler, resize() dispatch, weight-table builder
│   ├── kernels.rs      // kernel(), sinc(), filter_radius()
│   └── separable.rs    // pass ngang/dọc, song song rayon
├── quantize/
│   ├── mod.rs          // trait Quantizer, dispatch theo QuantizerKind, remap_nearest()
│   ├── median_cut.rs   // MedianCutQuantizer
│   ├── wu.rs           // WuQuantizer (histogram + moments)
│   └── kmeans.rs       // KMeansOklabQuantizer, kmeans_pp_init
├── color/
│   ├── mod.rs          // ColorMetric, trait ColorDistance, PaletteMatcher
│   ├── metrics.rs      // OklabMetric, RgbMetric, Ciede2000Metric
│   └── palette_ops.rs  // extract_palette, merge_similar, sort_palette, replace_color
├── dither/
│   ├── mod.rs          // trait Ditherer, dispatch theo DitherKind
│   ├── diffusion.rs    // DiffusionKernel, FLOYD_STEINBERG/ATKINSON/SIERRA, serpentine
│   └── ordered.rs      // bayer_matrix(), ordered_dither()
├── preprocess.rs       // crop(), detect_bbox(), background removal
├── postprocess.rs      // alpha_snap(), block_scale()
└── parallel.rs         // helper chia hàng/tile trên rayon
```

Ánh xạ với `00-foundation` §15 (README cây source): toàn bộ nằm dưới `src-tauri/image`. Command wrapper (Tauri) ở `src-tauri/commands` gọi vào đây, xem `08-ipc-contract`.

## 15.2 Trait lõi

```rust
/// Resample 1 nguồn -> đích theo scale per-axis. Làm việc trên LinearRgbaF32
/// (Nearest có thể override để chạy thẳng trên Rgba8).
pub trait Resampler {
    fn resize(&self, src: &LinearRgbaF32, out_w: u32, out_h: u32) -> PfResult<LinearRgbaF32>;
    fn algorithm(&self) -> ResizeAlgorithm;
}

/// Sinh palette N màu từ mẫu pixel (đã lọc transparent). Xem §6.
pub trait Quantizer {
    fn build_palette(&self, samples: &[Rgba8], n: u16) -> PfResult<Vec<Rgba8>>;
    fn kind(&self) -> QuantizerKind;
}

/// Áp dither lên buffer + palette. Trả buffer đã map (và optional index map).
pub trait Ditherer {
    fn apply(
        &self,
        buf: &mut LinearRgbaF32,
        matcher: &PaletteMatcher,
        palette_linear: &[[f32; 4]],
        opts: &DitherOptions,
    ) -> PfResult<()>;
    fn kind(&self) -> DitherKind;
}

/// Khoảng cách màu (§7). Cài cho Oklab/Rgb/Ciede2000.
pub trait ColorDistance: Send + Sync {
    fn distance(&self, a: Rgba8, b: Rgba8) -> f32;
}
```

**Điểm mở cho plugin (INV-ARCH-3)**: `07-plugin-system` đăng ký `Box<dyn Resampler|Quantizer|Ditherer>` mới vào registry theo tên; core dispatch qua registry thay vì `match` cứng. Plugin (AI Upscale, AI Palette...) cắm vào đúng stage mà không sửa `convert()`. Lỗi plugin quy về `PfError::Plugin` (`00-foundation` §8.1).

## 15.3 Dispatch trong `convert()` (khung)

```rust
pub fn convert_buffer(src: &PixelBuffer, opts: &ConvertOptions) -> PfResult<ConvertResult> {
    let t0 = std::time::Instant::now();

    // Stage 2: pre-process (crop, background) — trên Rgba8/sRGB.
    let mut work = apply_preprocess(src, &opts.pre)?;

    // Stage 3: resize.
    validate_canvas(opts.target.width, opts.target.height)?;      // INV-LIMIT-1
    let resized: PixelBuffer = if opts.resize == ResizeAlgorithm::Nearest {
        resize_nearest_rgba8(&work, opts.target)?                 // INV-PIPE-2: bỏ linear
    } else {
        let lin = to_linear_premul(&work);
        let out = resampler_for(opts.resize).resize(&lin, opts.target.width, opts.target.height)?;
        from_linear_premul(&out)
    };
    work = resized;

    // Stage 4: quantize -> palette.
    let palette: Option<Vec<Rgba8>> = build_palette_for(&work, &opts.color)?;
    let matcher = palette.as_ref().map(|p| PaletteMatcher::new(p, opts.color.metric));

    // Stage 5: dither (hoặc remap thuần nếu None).
    if let (Some(pal), Some(m)) = (&palette, &matcher) {
        match opts.dither.kind {
            DitherKind::None => remap_nearest(&mut work, pal, opts.color.metric),
            _ => ditherer_for(opts.dither.kind).apply_via_linear(&mut work, m, pal, &opts.dither)?,
        }
    }

    // Stage 6: post-process.
    if let Some(t) = opts.post.alpha_snap { alpha_snap(&mut work, t); }
    // block_scale KHÔNG áp lên buffer canonical (INV-ENCODE-1) — chỉ khi export.

    let stats = build_stats(src, &work, palette.as_deref(), t0);
    Ok(ConvertResult {
        buffer: work,
        palette: palette.map(|entries| into_palette(entries, opts)),
        stats,
    })
}
```

---

# 16. Invariants & Limits (bổ sung cho engine)

Kế thừa toàn bộ limit/invariant `00-foundation` §9. Bổ sung riêng cho pipeline:

| ID | Invariant | Enforce tại |
|----|-----------|-------------|
| INV-PIPE-0 | Nội suy/trung bình màu trong linear/OKLab, không trên byte sRGB | resize, dither, merge |
| INV-PIPE-1 | Thứ tự stage bất biến; plugin chỉ chèn trong stage | `convert()` |
| INV-PIPE-2 | Nearest được bỏ qua linear hoá; algo khác bắt buộc linear hoá | dispatch resize |
| INV-RESIZE-1 | Σ weight = 1 sau chuẩn hoá (bảo toàn độ sáng) | weight builder |
| INV-RESIZE-2 | Downscale dùng `support = radius / scale` (anti-alias) | weight builder |
| INV-RESIZE-3 | `validate_canvas(gw,gh)` trước cấp phát output | resize |
| INV-QUANT-1 | `palette.len() ≤ min(colorCount, 256)` | quantize |
| INV-QUANT-2 | entry `locked` không đổi màu | quantize (Locked) |
| INV-QUANT-3 | index trỏ theo vị trí trong `entries` (không theo Id) | encode indexed, remap |
| INV-DITHER-1 | Serpentine: đảo chiều hàng lẻ + gương `dx` | error-diffusion |
| INV-DITHER-2 | Dither deterministic (không random) | dither |
| INV-DITHER-3 | Mọi output pixel ∈ palette | dither/remap |
| INV-PAR-1 | Output song song bit-identical với serial | mọi stage `rayon` |
| INV-ENCODE-1 | Buffer canonical persist ở grid resolution (không block-scale) | encode |
| INV-ENCODE-2 | Lật trục chỉ ở `06-export` | encode |

Hằng số dùng lại (canonical ở `00-foundation` §9.1): `MAX_IMPORT_DIM=16384`, `MAX_IMPORT_PIXELS=128 MPix`, `MAX_CANVAS_DIM=4096`, `MAX_TOTAL_PIXELS=16 MPix`, `MAX_PALETTE_COLORS=256`. Engine bổ sung hằng số cục bộ (không mâu thuẫn foundation):

```rust
pub const KMEANS_MAX_ITERS: u32   = 16;
pub const KMEANS_EPS: f32         = 1e-4;   // ngưỡng hội tụ (dịch chuyển centroid)
pub const KMEANS_MAX_SAMPLES: usize = 100_000;  // sub-sample cho ảnh lớn (seed cố định)
pub const WU_HIST_BITS: u32       = 5;      // 32 bin/kênh
pub const MERGE_DEFAULT_THRESHOLD: f32 = 0.02; // ΔE_OK gộp màu gần
pub const LOCK_COVER_EPS: f32     = 0.03;   // ngưỡng "đã được entry locked phủ"
pub const RESIZE_TILE: u32        = 64;     // kích thước tile khi chia rayon
```

---

# 17. Phụ lục: bảng tổng hợp thuật toán ↔ tham số

| Chức năng | Thuật toán mặc định | Không gian tính | Song song | Deterministic |
|-----------|---------------------|-----------------|-----------|---------------|
| Resize | Nearest (option: Bicubic/Lanczos khi downscale mạnh) | linear light | hàng/cột | ✔ |
| Quantize | Wu | linear RGB (bin) | histogram reduce | ✔ |
| Quantize (HQ) | K-means OKLab | OKLab | assign song song | ✔ (seed cố định) |
| Color distance | OKLab ΔE | OKLab | — | ✔ |
| Dither | Floyd-Steinberg (serpentine) | match OKLab, diffuse linear | serial/hàng | ✔ |
| Dither (parallel) | Bayer 4×4 | linear | pixel/tile | ✔ |
| Extract palette | histogram + Wu fallback | — / linear | reduce | ✔ |
| Merge similar | union-find theo ΔE_OK | OKLab | — | ✔ |
| Background remove | AlphaThreshold / FloodFromEdges | sRGB (chroma) | hàng / serial (flood) | ✔ |

Tài liệu tiếp theo nên đọc: `04-palette-system` (ops palette dựng trên §9), `06-export` (dùng `encode_png`, `block_scale`, lật trục), `08-ipc-contract` (command `convert_image`/`extract_palette`/`remove_background` bọc các hàm ở đây). Mọi kiểu dữ liệu tham chiếu về `00-foundation` như nguồn chân lý.
