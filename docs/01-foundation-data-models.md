# PixelForge — Tài liệu Nền tảng: Mô hình dữ liệu chuẩn & Core Types

> Mã tài liệu: `00-foundation`
> Trạng thái: Draft 1.0 — **Source of Truth** về kiểu dữ liệu cho toàn hệ thống
> Đối tượng đọc: mọi engineer frontend (Vue/TS) và backend (Rust), tác giả plugin.

Tài liệu này định nghĩa **mô hình dữ liệu chuẩn** và **core types** mà tất cả các tài liệu đặc tả khác PHẢI tham chiếu. Khi có mâu thuẫn giữa tài liệu này và tài liệu khác về định nghĩa kiểu, coordinate hoặc invariant, **tài liệu này thắng**.

Tham chiếu chéo (các domain doc khác trong bộ):

| Doc | Nội dung | Phụ thuộc vào doc này ở phần |
|-----|----------|------------------------------|
| `01-image-pipeline` | Decode/Resize/Quantize/Dither trong Rust | §5.2 Color, §5.4 PixelBuffer, §9 Limits |
| `02-canvas-renderer` | Canvas renderer, zoom/pan/grid | §3 Coordinate, §5.8 Viewport, §5.4 PixelBuffer |
| `03-undo-history` | Command Pattern, Undo/Redo | §5.11 Command, §4 ID |
| `04-palette-system` | Extract/Merge/Replace/Sort, GPL/JSON/HEX | §5.2 Color, §5.3 Palette |
| `05-tileset-spritesheet` | Grid, Tile tools, Auto Slice | §5.9 Tile/Tileset, §3 Coordinate |
| `06-export` | PNG, Tileset, Godot, Unity | §5.9, §7 On-disk format |
| `07-plugin-system` | Plugin contract | §6 Error taxonomy, §8 IPC |
| `08-ipc-contract` | Danh mục Tauri commands | §4 Serialization, §8 Error |

---

# 1. Mục đích & phạm vi

Mục tiêu của tài liệu:

1. Cung cấp một **glossary** thống nhất để mọi doc/khối code dùng cùng một từ với cùng một nghĩa.
2. Định nghĩa **hệ toạ độ** và quy đổi giữa image space / pixel-grid space / screen space.
3. Định nghĩa **core data types song song** ở TypeScript và Rust, cùng cách **map qua IPC** (serde ⇄ JSON ⇄ TS).
4. Chốt **chiến lược ID**, **định dạng file `.pixelforge`**, **error taxonomy** và **invariants/limits**.

Phạm vi **không** bao gồm: thuật toán xử lý ảnh (xem `01-image-pipeline`), thuật toán render Canvas (xem `02-canvas-renderer`). Ở đây chỉ đặc tả **kiểu dữ liệu và hợp đồng** mà các thuật toán đó thao tác lên.

Ràng buộc kiến trúc kế thừa từ README và bắt buộc tuân thủ:

- **INV-ARCH-1**: Mọi pixel buffer "nguồn chân lý" (canonical) sống ở Rust. Frontend không giữ bản sao ghi được của pixel data ngoài phạm vi một thao tác vẽ đang diễn ra.
- **INV-ARCH-2**: Canvas là renderer **duy nhất** cho pixel. Không render pixel bằng DOM.
- **INV-ARCH-3**: Mọi tính năng phải mô hình hoá được như plugin — do đó core types phải **đóng, có version, serialize được** và không phụ thuộc vào tính năng cụ thể.

---

# 2. Glossary — Thuật ngữ lõi

Các định nghĩa dưới đây là chuẩn. Trong toàn bộ code, tên định danh (identifier) dùng đúng các từ tiếng Anh này.

| Thuật ngữ | Định nghĩa chuẩn | Ghi chú |
|-----------|------------------|---------|
| **Document** | Đơn vị làm việc trong bộ nhớ (runtime), chứa toàn bộ state có thể chỉnh sửa: canvas size, layers, frames, palettes, tilesets, selection, viewport, id allocator. | Là in-memory model. Khi lưu xuống đĩa trở thành **Project**. |
| **Project** | Biểu diễn on-disk của một Document: thư mục `.pixelforge` gồm `project.json` + assets. | Xem §7. |
| **PixelBuffer** | Vùng nhớ pixel phẳng, row-major, RGBA8 straight alpha. Đơn vị dữ liệu ảnh cơ bản. | Xem §5.4. |
| **Layer** | Một lớp vẽ trong Document, sở hữu (hoặc tham chiếu) pixel data cho từng Frame, có `opacity`, `blendMode`, `visible`, `locked`. | Xem §5.5. |
| **Frame** | Một khung hình animation (tương lai). Frame không chứa pixel trực tiếp; nó ánh xạ `(Layer × Frame) → Cel`. | Xem §5.6. |
| **Cel** | Giao của một Layer và một Frame: chứa PixelBuffer thực tế + offset. (Thuật ngữ mượn từ animation.) | Xem §5.6. |
| **Palette** | Tập hợp có thứ tự các **PaletteEntry**. Một Document có thể có nhiều Palette; một là `activePaletteId`. | Xem §5.3. |
| **PaletteEntry** | Một ô màu trong Palette: `color` (RGBA8) + `name?` + `locked`. | Xem §5.3. |
| **Color** | Một màu RGBA8 (sRGB, straight alpha). Working color space cho phép tính cảm quan là **OKLab**. | Xem §5.2. |
| **Tile** | Một ô đơn trong Tileset, tham chiếu tới một vùng chữ nhật của một source buffer, kèm biến đổi (flip/rotate) và metadata. | Xem §5.9. |
| **Tileset** | Tập tile được tổ chức theo grid `tileWidth × tileHeight`, gắn với một source PixelBuffer/Layer. | Xem §5.9. |
| **Selection** | Vùng chọn dạng **mask** (1 bit/pixel) trong pixel-grid space, kèm bounding box. | Xem §5.7. |
| **Viewport / Camera** | Trạng thái xem của Canvas: `zoom`, `pan`, kích thước viewport. Không thuộc dữ liệu ảnh, nhưng được lưu để khôi phục phiên. | Xem §5.8. |
| **Command** | Một thao tác chỉnh sửa nghịch đảo được (Command Pattern) lưu **delta** thay đổi, không lưu toàn bộ ảnh. | Xem §5.11. |
| **Id / EntityId** | ID ổn định `u32` monotonic cấp phát trong phạm vi một Document; định danh Layer/Frame/Tile/PaletteEntry/Tileset. | Xem §6. |

Quan hệ tổng thể (ERD dạng ASCII):

```
Document
 ├── canvas: CanvasSpec (width, height, colorMode)
 ├── idAllocator: { nextId }
 ├── palettes: Palette[]      ── activePaletteId ──┐
 │     └── entries: PaletteEntry[]                 │
 ├── layers: Layer[] (thứ tự z từ dưới lên)        │
 ├── frames: Frame[] (>=1)                         │
 ├── cels: Map<(LayerId,FrameId), Cel>             │
 │     └── Cel.buffer: PixelBuffer  ───────────────┘ (index vào palette là tuỳ chọn)
 ├── tilesets: Tileset[]
 │     └── tiles: Tile[]  ── sourceLayerId ─▶ Layer
 ├── selection?: Selection
 └── viewport: Viewport
```

---

# 3. Hệ toạ độ & quy ước

## 3.1 Ba không gian toạ độ

PixelForge dùng **ba** không gian toạ độ. Mọi hàm public phải nêu rõ đầu vào/đầu ra thuộc không gian nào.

```
                (downscale / convert)         (zoom, pan, dpr)
  Image Space  ───────────────────▶  Pixel-Grid Space  ───────────────▶  Screen Space
 (ảnh gốc, px)     scale = grid/img      (buffer pixel-art, ô)              (device px trên canvas)
```

| Không gian | Đơn vị | Gốc toạ độ | Trục y | Kiểu số | Dùng ở |
|------------|--------|-----------|--------|---------|--------|
| **Image space** | 1 source-pixel | Góc trên-trái ảnh gốc `(0,0)` | Hướng **xuống** | `u32` (nguyên) | Import, decode, convert đầu vào |
| **Pixel-grid space** | 1 pixel-art-pixel (1 ô) | Góc trên-trái buffer `(0,0)` | Hướng **xuống** | `i32` (cho phép âm khi có layer offset) | PixelBuffer, tools, tileset, selection |
| **Screen space** | 1 device pixel của canvas | Góc trên-trái phần tử canvas `(0,0)` | Hướng **xuống** | `f32/f64` (liên tục) | Renderer, chuột, hit-test |

**Quy ước bắt buộc (INV-COORD-1)**: gốc luôn ở góc **trên-trái**, trục **y hướng xuống**, mọi không gian thuận tay theo chuẩn ảnh raster. Không dùng quy ước toán học (y hướng lên) ở bất kỳ đâu, kể cả export Godot/Unity — việc lật trục (nếu engine đích cần) chỉ xảy ra ở tầng export (`06-export`), không rò rỉ vào core types.

**Quy ước ô (INV-COORD-2)**: pixel `(px, py)` chiếm vùng liên tục `[px, px+1) × [py, py+1)`. Tâm ô là `(px + 0.5, py + 0.5)`. Khi cần hit-test từ điểm liên tục về ô: `floor()`.

## 3.2 Công thức quy đổi

### Screen ⇄ Pixel-grid (qua Viewport/Camera)

Định nghĩa Camera (§5.8): `zoom` = số device pixel trên mỗi pixel-grid pixel (đã nhân `devicePixelRatio`); `pan` = toạ độ **pixel-grid** ánh xạ tới gốc canvas (screen `(0,0)`).

```
screen.x = (grid.x - pan.x) * zoom
screen.y = (grid.y - pan.y) * zoom

grid.x = pan.x + screen.x / zoom
grid.y = pan.y + screen.y / zoom

# Ô chứa một điểm screen:
cell.px = floor(pan.x + screen.x / zoom)
cell.py = floor(pan.y + screen.y / zoom)
```

Trong đó `zoom = zoomCss * devicePixelRatio`. `zoomCss` là giá trị người dùng thấy (%). Renderer chịu trách nhiệm nhân `devicePixelRatio`; core `Viewport.zoom` lưu **zoomCss** (xem §5.8, INV-VP-1).

### Image → Pixel-grid (bước convert)

Bước Pixel Converter (`01-image-pipeline`) chọn `gridSize = (gw, gh)` từ `imageSize = (iw, ih)`. Tỉ lệ độc lập theo trục:

```
scaleX = gw / iw
scaleY = gh / ih

grid.x = floor(image.x * scaleX)
grid.y = floor(image.y * scaleY)
```

Quy đổi nghịch (dùng cho picker/inspect chỉ mang tính tham khảo, có mất mát):

```
image.x ≈ (grid.x + 0.5) / scaleX
image.y ≈ (grid.y + 0.5) / scaleY
```

Convert là phép **giảm mẫu có mất thông tin**; sau convert, image space không còn là source of truth cho chỉnh sửa — pixel-grid space trở thành canonical. Ta **không** lưu ánh xạ per-pixel ngược lại image space.

### Layer offset

Một Cel có `offset: (i32, i32)` trong pixel-grid space. Chuyển từ toạ độ **document-grid** sang **local-buffer** của Cel:

```
local.x = docGrid.x - cel.offset.x
local.y = docGrid.y - cel.offset.y
# Hợp lệ khi 0 <= local.x < buffer.width && 0 <= local.y < buffer.height
```

## 3.3 Bảng tổng hợp quy ước

| Hạng mục | Quy ước |
|----------|---------|
| Thứ tự byte pixel | `R, G, B, A` (RGBA8) |
| Alpha | **Straight (unassociated)**, không premultiplied ở storage |
| Row order | Top-to-bottom (row `0` ở trên cùng) |
| Pixel order trong row | Left-to-right |
| Z-order layers | `layers[0]` ở **dưới cùng**, index lớn hơn ở **trên** |
| Góc xoay tile | Thuận chiều kim đồng hồ (do trục y xuống), đơn vị bậc 90° |
| Chuẩn màu file | sRGB, IEC 61966-2-1 |

---

# 4. Quy ước serialization (serde ⇄ JSON ⇄ TypeScript)

Đây là hợp đồng ràng buộc mọi core type để IPC deterministic.

**Quy ước S1 — field casing**: mọi struct Rust dùng `#[serde(rename_all = "camelCase")]`. JSON và TS đều camelCase.

**Quy ước S2 — unit enum**: enum không mang dữ liệu (BlendMode, ResizeAlgorithm...) serialize thành **string kebab-case** (`#[serde(rename_all = "kebab-case")]`). TS là union of string literals.

**Quy ước S3 — data enum**: enum mang dữ liệu (Command, ...) dùng **adjacently tagged**: `#[serde(tag = "type", content = "data", rename_all = "kebab-case")]`.

**Quy ước S4 — Option**: `Option<T>` → field có thể vắng hoặc `null`. TS dùng `field?: T | null`. Dùng `#[serde(skip_serializing_if = "Option::is_none")]` để JSON gọn.

**Quy ước S5 — dữ liệu nhị phân**: buffer bytes **không** serialize thành mảng số JSON. Trong `project.json` (persistence) dùng **base64 (standard, có padding)** cho mask nhỏ; PixelBuffer lớn lưu thành **file PNG riêng** trong bundle (§7). Qua IPC runtime, pixel bytes truyền bằng **binary channel / ArrayBuffer** (§8.3), không qua JSON.

**Quy ước S6 — số**: toạ độ/kích thước dùng số nguyên (`u32`/`i32`) → TS `number` (an toàn vì < 2^53). Hệ số liên tục (`zoom`, `opacity` chuẩn hoá nội bộ) dùng `f32` → TS `number`. `opacity` **lưu trữ** là `u8` (xem §5.5).

**Quy ước S7 — versioning**: mọi cấu trúc persist có trường `schemaVersion` ở gốc `project.json` (không nhúng version vào từng sub-struct).

Bảng ánh xạ kiểu nguyên thuỷ:

| Rust | JSON | TypeScript |
|------|------|-----------|
| `u8, u16, u32, i32` | number (integer) | `number` |
| `f32, f64` | number | `number` |
| `bool` | boolean | `boolean` |
| `String` | string | `string` |
| `Option<T>` | `T` \| absent \| `null` | `T \| null` (field optional) |
| `Vec<T>` | array | `T[]` |
| `HashMap<K,V>` (K stringify) | object | `Record<string, V>` |
| `Id<T>` (`#[serde(transparent)]`) | number | branded `number` (§6) |
| unit enum | string (kebab) | string-literal union |
| bytes | base64 string / external file | `string` / `ArrayBuffer` |

---

# 5. Core data types (song song TypeScript + Rust)

Quy ước trình bày: mỗi type có **(a)** khai báo Rust (nguồn canonical), **(b)** khai báo TypeScript (mirror), **(c)** JSON shape mẫu khi cần. Trừ khi ghi khác, mọi struct Rust đều có:

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
```

## 5.1 ID types & phantom typing

Xem §6 cho rationale. Khai báo dùng lại xuyên suốt:

```rust
use std::marker::PhantomData;

/// Stable ID trong phạm vi một Document. Monotonic, không tái sử dụng.
#[derive(Serialize, Deserialize)]
#[serde(transparent)]
pub struct Id<T> {
    raw: u32,
    #[serde(skip)]
    _t: PhantomData<fn() -> T>,
}

impl<T> Id<T> {
    pub const fn from_raw(raw: u32) -> Self { Self { raw, _t: PhantomData } }
    pub const fn raw(self) -> u32 { self.raw }
}
// Derive thủ công Clone/Copy/PartialEq/Eq/Hash/Ord để KHÔNG yêu cầu T: Clone.
impl<T> Clone for Id<T> { fn clone(&self) -> Self { *self } }
impl<T> Copy for Id<T> {}
impl<T> PartialEq for Id<T> { fn eq(&self, o: &Self) -> bool { self.raw == o.raw } }
impl<T> Eq for Id<T> {}
impl<T> std::hash::Hash for Id<T> {
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) { self.raw.hash(h) }
}

// Marker types
pub enum Layer {}   pub enum Frame {}   pub enum Tile {}
pub enum Tileset {} pub enum PaletteEntryMarker {} pub enum PaletteMarker {}

pub type LayerId        = Id<Layer>;
pub type FrameId        = Id<Frame>;
pub type TileId         = Id<Tile>;
pub type TilesetId      = Id<Tileset>;
pub type PaletteId      = Id<PaletteMarker>;
pub type PaletteEntryId = Id<PaletteEntryMarker>;

/// Cấp phát ID monotonic trong Document. Persist dưới dạng { nextId }.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdAllocator { next_id: u32 }

impl IdAllocator {
    pub fn new() -> Self { Self { next_id: 1 } } // 0 dành cho "none/sentinel"
    pub fn alloc<T>(&mut self) -> Id<T> {
        let id = self.next_id;
        self.next_id = self.next_id.checked_add(1).expect("id space exhausted");
        Id::from_raw(id)
    }
}
```

```ts
// Branded number — an toàn kiểu ở compile-time, là number ở runtime.
declare const brand: unique symbol;
export type Id<TBrand extends string> = number & { readonly [brand]: TBrand };

export type LayerId        = Id<'Layer'>;
export type FrameId        = Id<'Frame'>;
export type TileId         = Id<'Tile'>;
export type TilesetId      = Id<'Tileset'>;
export type PaletteId      = Id<'Palette'>;
export type PaletteEntryId = Id<'PaletteEntry'>;

// Helper cast (dùng khi nhận JSON từ IPC)
export const asId = <B extends string>(n: number): Id<B> => n as Id<B>;
export const NONE_ID = 0; // sentinel, không hợp lệ cho entity thực
```

## 5.2 Color & color space

**Storage color** = RGBA8, sRGB, straight alpha. **Working color space** = OKLab, chỉ dùng cho phép tính cảm quan (quantize, merge-similar, sort, color distance). Không bao giờ lưu OKLab xuống đĩa.

```rust
/// Màu lưu trữ. Bất biến, Copy, 4 byte.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Rgba8 { pub r: u8, pub g: u8, pub b: u8, pub a: u8 }

impl Rgba8 {
    pub const TRANSPARENT: Rgba8 = Rgba8 { r: 0, g: 0, b: 0, a: 0 };
    pub const fn to_u32(self) -> u32 {
        ((self.r as u32) << 24) | ((self.g as u32) << 16) | ((self.b as u32) << 8) | self.a as u32
    }
}

/// Working color space. Không serialize.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Oklab { pub l: f32, pub a: f32, pub b: f32 }

// sRGB gamma decode (0..1)
#[inline] fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}
#[inline] fn linear_to_srgb(c: f32) -> f32 {
    if c <= 0.0031308 { 12.92 * c } else { 1.055 * c.powf(1.0/2.4) - 0.055 }
}

impl Rgba8 {
    /// RGB (bỏ alpha) → OKLab. Hằng số theo Björn Ottosson.
    pub fn to_oklab(self) -> Oklab {
        let r = srgb_to_linear(self.r as f32 / 255.0);
        let g = srgb_to_linear(self.g as f32 / 255.0);
        let b = srgb_to_linear(self.b as f32 / 255.0);

        let l = 0.4122214708*r + 0.5363325363*g + 0.0514459929*b;
        let m = 0.2119034982*r + 0.6806995451*g + 0.1073969566*b;
        let s = 0.0883024619*r + 0.2817188376*g + 0.6299787005*b;

        let l_ = l.cbrt(); let m_ = m.cbrt(); let s_ = s.cbrt();
        Oklab {
            l: 0.2104542553*l_ + 0.7936177850*m_ - 0.0040720468*s_,
            a: 1.9779984951*l_ - 2.4285922050*m_ + 0.4505937099*s_,
            b: 0.0259040371*l_ + 0.7827717662*m_ - 0.8086757660*s_,
        }
    }
}

impl Oklab {
    pub fn to_rgba8(self, alpha: u8) -> Rgba8 {
        let l_ = self.l + 0.3963377774*self.a + 0.2158037573*self.b;
        let m_ = self.l - 0.1055613458*self.a - 0.0638541728*self.b;
        let s_ = self.l - 0.0894841775*self.a - 1.2914855480*self.b;
        let (l, m, s) = (l_*l_*l_, m_*m_*m_, s_*s_*s_);

        let r =  4.0767416621*l - 3.3077115913*m + 0.2309699292*s;
        let g = -1.2684380046*l + 2.6097574011*m - 0.3413193965*s;
        let b = -0.0041960863*l - 0.7034186147*m + 1.7076147010*s;

        let enc = |x: f32| (linear_to_srgb(x).clamp(0.0,1.0) * 255.0).round() as u8;
        Rgba8 { r: enc(r), g: enc(g), b: enc(b), a: alpha }
    }
    /// Khoảng cách cảm quan (ΔE_OK). Dùng cho Merge Similar, quantize, nearest-in-palette.
    pub fn distance(self, o: Oklab) -> f32 {
        let dl = self.l - o.l; let da = self.a - o.a; let db = self.b - o.b;
        (dl*dl + da*da + db*db).sqrt()
    }
}
```

```ts
export interface Rgba8 { r: number; g: number; b: number; a: number } // mỗi kênh 0..255

export const rgbaToHex = (c: Rgba8, withAlpha = false): string => {
  const h = (n: number) => n.toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}${withAlpha ? h(c.a) : ''}`.toUpperCase();
};
export const hexToRgba = (hex: string): Rgba8 => { /* parse #RGB/#RRGGBB/#RRGGBBAA */ 
  const s = hex.replace('#',''); const p = (i:number)=>parseInt(s.slice(i,i+2),16);
  if (s.length <= 4) { const d=(i:number)=>parseInt(s[i]+s[i],16);
    return { r:d(0), g:d(1), b:d(2), a: s.length===4?d(3):255 }; }
  return { r:p(0), g:p(2), b:p(4), a: s.length>=8?p(6):255 };
};
```

**JSON shape** của `Rgba8`: `{ "r": 34, "g": 177, "b": 76, "a": 255 }`.

Trade-off: OKLab đắt hơn RGB Euclid (2 lần cbrt + matrix) nhưng cho kết quả quantize/merge sát cảm nhận hơn hẳn; `01-image-pipeline` được phép cache bảng OKLab của palette (≤256 entry) nên chi phí ổn định.

## 5.3 PaletteEntry & Palette

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaletteEntry {
    pub id: PaletteEntryId,
    pub color: Rgba8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default)]
    pub locked: bool, // Lock Palette: entry không bị đổi bởi convert/quantize
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Palette {
    pub id: PaletteId,
    pub name: String,
    pub entries: Vec<PaletteEntry>, // thứ tự = thứ tự hiển thị / index
    /// Nguồn gốc palette (auto-detect vs import vs custom) — phục vụ UI & re-convert.
    #[serde(default)]
    pub source: PaletteSource,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PaletteSource {
    #[default] AutoDetect,
    Custom,
    Imported,   // từ .gpl/.hex/.json
}
```

```ts
export interface PaletteEntry {
  id: PaletteEntryId;
  color: Rgba8;
  name?: string | null;
  locked: boolean;
}
export type PaletteSource = 'auto-detect' | 'custom' | 'imported';
export interface Palette {
  id: PaletteId;
  name: string;
  entries: PaletteEntry[];
  source: PaletteSource;
}
```

Invariant: `entries.len() ≤ MAX_PALETTE_COLORS` (§9). Index màu trong PixelBuffer (nếu dùng indexed mode) trỏ theo **vị trí trong `entries`**, không theo `PaletteEntryId` — do đó thao tác Sort palette PHẢI đi kèm remap index (do `04-palette-system` xử lý).

## 5.4 PixelBuffer

Kiểu ảnh cơ bản. Sống canonical ở Rust; frontend chỉ nhận bản chiếu để blit.

```rust
#[derive(Debug, Clone, PartialEq)]
pub struct PixelBuffer {
    width: u32,
    height: u32,
    /// RGBA8 straight, row-major, độ dài = height * stride.
    data: Vec<u8>,
    /// Bytes mỗi row. Bất biến: stride >= width * 4. Mặc định = width * 4 (packed).
    stride: usize,
}

impl PixelBuffer {
    pub fn new(width: u32, height: u32) -> Self {
        let stride = (width as usize) * 4;
        Self { width, height, data: vec![0u8; stride * height as usize], stride }
    }
    #[inline] pub fn width(&self) -> u32 { self.width }
    #[inline] pub fn height(&self) -> u32 { self.height }
    #[inline] pub fn stride(&self) -> usize { self.stride }

    /// Byte offset của pixel (x,y). Invariant: x < width, y < height.
    #[inline] pub fn index(&self, x: u32, y: u32) -> usize {
        debug_assert!(x < self.width && y < self.height);
        (y as usize) * self.stride + (x as usize) * 4
    }
    #[inline] pub fn get(&self, x: u32, y: u32) -> Rgba8 {
        let i = self.index(x, y);
        Rgba8 { r: self.data[i], g: self.data[i+1], b: self.data[i+2], a: self.data[i+3] }
    }
    #[inline] pub fn set(&mut self, x: u32, y: u32, c: Rgba8) {
        let i = self.index(x, y);
        self.data[i]=c.r; self.data[i+1]=c.g; self.data[i+2]=c.b; self.data[i+3]=c.a;
    }
    pub fn as_bytes(&self) -> &[u8] { &self.data }
}
```

Header truyền qua IPC (metadata, không kèm bytes):

```rust
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PixelBufferHeader {
    pub width: u32,
    pub height: u32,
    pub stride: u32,
    /// Định dạng payload đi kèm qua binary channel.
    pub format: PixelFormat, // hiện tại luôn Rgba8
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PixelFormat { Rgba8 }
```

```ts
export interface PixelBufferHeader {
  width: number; height: number; stride: number; format: PixelFormat;
}
export type PixelFormat = 'rgba8';

/** Frontend không sở hữu pixel data; nó nhận header + ArrayBuffer để dựng ImageData. */
export interface PixelSnapshot { header: PixelBufferHeader; bytes: ArrayBuffer }
```

Rationale `stride`: hỗ trợ view con (sub-region), align SIMD/rayon tương lai. Với v0.1 luôn `stride = width*4` (packed) — nhưng API `index()` đã tính theo stride nên nâng cấp sau không phá vỡ callers. **INV-BUF-1**: `data.len() == stride * height`; **INV-BUF-2**: `stride >= width*4`.

## 5.5 Layer & BlendMode

Layer chứa metadata; pixel data thực nằm ở **Cel** (§5.6) để hỗ trợ animation về sau. Ở v0.1 (chưa có animation) mỗi Layer có đúng 1 Cel tại frame duy nhất.

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layer {
    pub id: LayerId,
    pub name: String,
    /// 0..=255 (0 = trong suốt hoàn toàn). Lưu u8 để serialize chính xác.
    pub opacity: u8,
    pub blend_mode: BlendMode,
    pub visible: bool,
    pub locked: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BlendMode {
    #[default] Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    Add,       // linear dodge
    Subtract,
    Difference,
}
```

```ts
export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay'
  | 'darken' | 'lighten' | 'add' | 'subtract' | 'difference';

export interface Layer {
  id: LayerId;
  name: string;
  opacity: number;      // 0..255
  blendMode: BlendMode;
  visible: boolean;
  locked: boolean;
}
```

Rationale `opacity: u8`: tránh sai số float khi round-trip qua JSON; helper `opacity01 = opacity / 255`. Composite (theo `02-canvas-renderer`) thực hiện trên linear-ish nhưng đó là chi tiết renderer, không thuộc data model. **INV-LAYER-1**: thứ tự trong `Document.layers` là z-order (index 0 dưới cùng).

## 5.6 Frame & Cel (chuẩn bị cho animation, v0.4)

Ngay từ v0.1 mô hình đã tách Frame/Cel để **không phải migrate phá vỡ** khi thêm animation. v0.1 luôn có `frames = [Frame{durationMs: 100}]` duy nhất.

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub id: FrameId,
    /// Thời lượng hiển thị (ms). >= 1.
    pub duration_ms: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

/// Giao (Layer × Frame). Chứa PixelBuffer canonical.
/// KHÔNG serialize `buffer` trực tiếp vào project.json — thay bằng assetRef (xem §7).
#[derive(Debug, Clone)]
pub struct Cel {
    pub layer_id: LayerId,
    pub frame_id: FrameId,
    pub offset: (i32, i32), // pixel-grid space
    pub buffer: PixelBuffer,
}

/// Bản ghi Cel trong project.json (trỏ tới file asset, không nhúng bytes).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CelRecord {
    pub layer_id: LayerId,
    pub frame_id: FrameId,
    pub offset: [i32; 2],
    /// Đường dẫn tương đối trong bundle, ví dụ "working/cel_<layer>_<frame>.png".
    pub asset: String,
    /// Có thể vắng nếu cel trống (fully transparent) để tiết kiệm file.
    #[serde(default)]
    pub empty: bool,
}
```

```ts
export interface Frame { id: FrameId; durationMs: number; name?: string | null }
export interface CelRecord {
  layerId: LayerId; frameId: FrameId;
  offset: [number, number];
  asset: string;   // relative path trong bundle
  empty: boolean;
}
```

## 5.7 Selection (mask)

Selection là **mask nhị phân 1 bit/pixel** trong pixel-grid space, giới hạn bởi bounding box để tiết kiệm bộ nhớ. Selection thường transient (không bắt buộc persist), nhưng có thể lưu để khôi phục phiên.

```rust
#[derive(Debug, Clone, PartialEq)]
pub struct Selection {
    /// Bounding box trong document pixel-grid space (x, y, w, h).
    bounds: Rect,
    /// 1 bit / pixel, row-major trong bounds. Độ dài = ceil(w*h / 8).
    mask: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rect { pub x: i32, pub y: i32, pub w: u32, pub h: u32 }

impl Selection {
    #[inline] pub fn contains(&self, x: i32, y: i32) -> bool {
        if x < self.bounds.x || y < self.bounds.y { return false; }
        let lx = (x - self.bounds.x) as u32; let ly = (y - self.bounds.y) as u32;
        if lx >= self.bounds.w || ly >= self.bounds.h { return false; }
        let bit = (ly * self.bounds.w + lx) as usize;
        (self.mask[bit >> 3] >> (bit & 7)) & 1 == 1
    }
}

/// Bản ghi persist: base64 của mask (Quy ước S5).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionRecord {
    pub bounds: Rect,
    pub mask_base64: String,
}
```

```ts
export interface Rect { x: number; y: number; w: number; h: number }
export interface SelectionRecord { bounds: Rect; maskBase64: string }
```

Trade-off: bitmask + bbox đơn giản, O(1) hit-test, đủ cho selection chữ nhật/lasso/magic-wand. Với vùng chọn thưa cực lớn, RLE tiết kiệm hơn nhưng phức tạp; hoãn tới khi có nhu cầu (INV: mask không vượt `MAX_TOTAL_PIXELS/8` bytes).

## 5.8 Viewport / Camera

Không phải dữ liệu ảnh, nhưng persist để khôi phục phiên xem.

```rust
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Viewport {
    /// zoomCss: device px / grid px, CHƯA nhân devicePixelRatio.
    pub zoom: f32,
    /// pan: toạ độ pixel-grid ánh xạ tới gốc canvas (screen 0,0).
    pub pan_x: f32,
    pub pan_y: f32,
    /// Bật/tắt lưới, chỉ ảnh hưởng render.
    #[serde(default)] pub grid_visible: bool,
    #[serde(default)] pub pixel_preview: bool,
}

impl Default for Viewport {
    fn default() -> Self {
        Self { zoom: 8.0, pan_x: 0.0, pan_y: 0.0, grid_visible: true, pixel_preview: false }
    }
}
```

```ts
export interface Viewport {
  zoom: number;   // zoomCss
  panX: number; panY: number;
  gridVisible: boolean;
  pixelPreview: boolean;
}
```

**INV-VP-1**: `zoom ∈ [ZOOM_MIN, ZOOM_MAX]` (§9). Renderer nhân `devicePixelRatio` khi vẽ; core không lưu dpr.

## 5.9 Tile & Tileset

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tileset {
    pub id: TilesetId,
    pub name: String,
    pub tile_width: u32,   // 16 | 32 | 64 (README), nhưng cho phép bất kỳ >0
    pub tile_height: u32,
    /// Layer nguồn mà tile lấy pixel từ đó.
    pub source_layer_id: LayerId,
    /// Số cột/hàng của grid trên source. columns*rows = số ô grid tối đa.
    pub columns: u32,
    pub rows: u32,
    pub tiles: Vec<Tile>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tile {
    pub id: TileId,
    /// Vị trí ô trong grid nguồn (theo cột/hàng). Vùng pixel = (col*tw, row*th, tw, th).
    pub col: u32,
    pub row: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Biến đổi khi vẽ/xuất tile (không thay đổi pixel nguồn).
    #[serde(default)] pub transform: TileTransform,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileTransform {
    #[serde(default)] pub flip_h: bool,
    #[serde(default)] pub flip_v: bool,
    /// Xoay thuận chiều kim đồng hồ, bội số 90°.
    #[serde(default)] pub rotate: Rotation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Rotation { #[default] R0, R90, R180, R270 }
```

```ts
export interface Tileset {
  id: TilesetId; name: string;
  tileWidth: number; tileHeight: number;
  sourceLayerId: LayerId;
  columns: number; rows: number;
  tiles: Tile[];
}
export interface TileTransform { flipH: boolean; flipV: boolean; rotate: Rotation }
export type Rotation = 'r0' | 'r90' | 'r180' | 'r270';
export interface Tile {
  id: TileId; col: number; row: number;
  name?: string | null;
  transform: TileTransform;
}
```

Rationale: Tile **tham chiếu** vùng của source layer thay vì copy pixel → Duplicate/Move rẻ, Seamless Preview chỉ cần đọc vùng. Export (`06-export`) mới "bake" transform ra pixel. **INV-TILE-1**: `col < columns && row < rows`. **INV-TILE-2**: `columns == floor(sourceWidth / tileWidth)` (phần dư ở mép bị bỏ, ghi chú trong export).

## 5.10 Document / Project model

Model runtime đầy đủ (in-memory). Bản persist (`ProjectFile`) ở §7.

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasSpec {
    pub width: u32,   // pixel-grid space
    pub height: u32,
    #[serde(default)] pub color_mode: ColorMode,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ColorMode {
    #[default] Rgba,   // truecolor + alpha
    Indexed,           // mỗi pixel là index vào activePalette
}

/// State làm việc trong bộ nhớ. KHÔNG serialize trực tiếp (buffers là Cel runtime).
pub struct Document {
    pub id_alloc: IdAllocator,
    pub canvas: CanvasSpec,
    pub palettes: Vec<Palette>,
    pub active_palette_id: Option<PaletteId>,
    pub layers: Vec<Layer>,            // z-order
    pub frames: Vec<Frame>,            // >= 1
    pub cels: std::collections::HashMap<(u32, u32), Cel>, // key = (layerId.raw, frameId.raw)
    pub tilesets: Vec<Tileset>,
    pub selection: Option<Selection>,
    pub viewport: Viewport,
    pub metadata: DocumentMetadata,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentMetadata {
    pub name: String,
    pub created_at: String,   // RFC 3339 UTC
    pub modified_at: String,  // RFC 3339 UTC
    #[serde(default)] pub app_version: String,   // "1.0.0"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
}
```

```ts
export type ColorMode = 'rgba' | 'indexed';
export interface CanvasSpec { width: number; height: number; colorMode: ColorMode }
export interface DocumentMetadata {
  name: string;
  createdAt: string; modifiedAt: string;  // RFC 3339
  appVersion: string;
  author?: string | null;
}

/** Mirror runtime cho store Pinia — buffers KHÔNG có mặt ở đây (chỉ header/snapshot khi cần). */
export interface DocumentState {
  canvas: CanvasSpec;
  palettes: Palette[];
  activePaletteId: PaletteId | null;
  layers: Layer[];
  frames: Frame[];
  cels: CelRecord[];         // metadata; pixel lấy qua IPC snapshot
  tilesets: Tileset[];
  selection: SelectionRecord | null;
  viewport: Viewport;
  metadata: DocumentMetadata;
}
```

**INV-DOC-1**: `layers.len() ≥ 1`, `frames.len() ≥ 1`. **INV-DOC-2**: với mọi Layer `l` và Frame `f`, hoặc tồn tại `Cel(l,f)` hoặc coi là cel trống. **INV-DOC-3**: nếu `colorMode == Indexed` thì `activePaletteId` phải `Some`.

## 5.11 Command (Undo System)

Command Pattern lưu **delta**, không lưu toàn ảnh (README §14). Định nghĩa hợp đồng; danh mục command cụ thể ở `03-undo-history`.

```rust
/// Một thay đổi 1 pixel: toạ độ + màu trước/sau. Đơn vị delta cơ bản.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PixelDelta { pub x: u32, pub y: u32, pub before: Rgba8, pub after: Rgba8 }

/// Delta pixel gom theo Cel. Ở dạng nén "sparse" cho stroke nhỏ.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PixelPatch {
    pub layer_id: LayerId,
    pub frame_id: FrameId,
    pub deltas: Vec<PixelDelta>,
}

/// Trait mọi command runtime implement. Không serialize trait object;
/// serialize/persist dùng enum `CommandRecord` (adjacently tagged).
pub trait Command: Send {
    fn apply(&self, doc: &mut Document) -> Result<(), PfError>;
    fn undo(&self, doc: &mut Document) -> Result<(), PfError>;
    fn label(&self) -> &str;      // hiển thị "Undo Pencil"
    fn merge(&mut self, next: &dyn Command) -> bool { let _ = next; false } // gộp stroke liên tiếp
    fn record(&self) -> CommandRecord; // để persist / autosave
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum CommandRecord {
    DrawPixels(PixelPatch),
    AddLayer { layer: Layer, at: usize },
    RemoveLayer { id: LayerId },
    ReorderLayer { id: LayerId, to: usize },
    SetLayerProps { id: LayerId, before: LayerProps, after: LayerProps },
    ReplaceColor { patch: PixelPatch },
    // ... mở rộng khi thêm tool; xem 03-undo-history
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerProps { pub opacity: u8, pub blend_mode: BlendMode, pub visible: bool, pub locked: bool }

pub struct History {
    undo_stack: Vec<Box<dyn Command>>,
    redo_stack: Vec<Box<dyn Command>>,
    mem_budget_bytes: usize,
}
```

```ts
export interface PixelDelta { x: number; y: number; before: Rgba8; after: Rgba8 }
export interface PixelPatch { layerId: LayerId; frameId: FrameId; deltas: PixelDelta[] }
export interface LayerProps { opacity: number; blendMode: BlendMode; visible: boolean; locked: boolean }

export type CommandRecord =
  | { type: 'draw-pixels'; data: PixelPatch }
  | { type: 'add-layer'; data: { layer: Layer; at: number } }
  | { type: 'remove-layer'; data: { id: LayerId } }
  | { type: 'reorder-layer'; data: { id: LayerId; to: number } }
  | { type: 'set-layer-props'; data: { id: LayerId; before: LayerProps; after: LayerProps } }
  | { type: 'replace-color'; data: { patch: PixelPatch } };
```

Rationale delta: một stroke Pencil 64×36 chỉ tạo vài chục `PixelDelta` (< 1KB) thay vì snapshot cả buffer. `merge()` cho phép gộp các pixel trong một lần kéo chuột thành một Command duy nhất → Undo một lần huỷ cả nét. **INV-CMD-1**: `apply` rồi `undo` phải khôi phục Document bit-perfect (round-trip). **INV-CMD-2**: `History` bỏ bớt entry cũ nhất khi vượt `mem_budget_bytes` (§9).

## 5.12 Bảng ánh xạ IPC tổng hợp

| Core type | Rust | JSON tag/shape | TypeScript | Ghi chú IPC |
|-----------|------|----------------|------------|-------------|
| Color | `Rgba8` | `{r,g,b,a}` | `Rgba8` | value type |
| Palette | `Palette` | object | `Palette` | qua JSON |
| Pixel data | `PixelBuffer` | KHÔNG (header + binary) | `PixelSnapshot` | §8.3 channel |
| Layer | `Layer` | object | `Layer` | qua JSON |
| Frame | `Frame` | object | `Frame` | qua JSON |
| Cel | `Cel`(runtime)/`CelRecord`(persist) | `CelRecord` | `CelRecord` | pixel qua asset/channel |
| Selection | `Selection`/`SelectionRecord` | `{bounds, maskBase64}` | `SelectionRecord` | base64 |
| Tile/Tileset | `Tile`/`Tileset` | object | như TS | qua JSON |
| Viewport | `Viewport` | object | `Viewport` | qua JSON |
| Command | `CommandRecord` | adjacently tagged | union | qua JSON |
| Error | `PfError` | `ErrorDto` | `ErrorDto` | §8 |

---

# 6. Chiến lược ID

## 6.1 Quyết định

**Dùng `u32` monotonic, cấp phát bởi `IdAllocator` per-Document, KHÔNG tái sử dụng ID đã cấp (kể cả sau khi xoá entity).** ID được persist trong `project.json`; con trỏ tiếp theo lưu ở `nextId`.

Ở tầng runtime store, engine **được phép** đặt entity trong một **generational arena** (kiểu `slotmap`) để có O(1) truy cập và an toàn use-after-free — nhưng key public/persist vẫn là `u32` monotonic; generation chỉ là chi tiết runtime nội bộ, không lộ ra JSON/TS.

## 6.2 Rationale & trade-off

| Phương án | Ưu | Nhược | Kết luận |
|-----------|-----|-------|----------|
| **u32 monotonic** (chọn) | 4 byte, JSON gọn & đọc được, deterministic (dễ test/diff), đủ cho single-user local | Không đảm bảo duy nhất toàn cục; merge 2 project khác nhau phải remap | Phù hợp: PixelForge là single-doc, local-first |
| UUID v4 (16 byte) | Duy nhất toàn cục, hợp cho đồng bộ/merge phân tán | To hơn 4×, JSON dài, không đọc được, không cần cho local | Hoãn; chỉ cân nhắc nếu có cloud sync/collab |
| generational index thuần (index+gen) | An toàn use-after-free runtime | Không ổn định qua serialize (gen vô nghĩa giữa các phiên) | Dùng nội bộ runtime, không persist |

Vì sao **không tái sử dụng ID**: Undo history và Tile-references trỏ tới ID; nếu tái dùng ID sau khi xoá, một redo cũ có thể "trúng" entity mới → dữ liệu sai. Không tái dùng đảm bảo mọi tham chiếu lịch sử luôn xác định (dangling một cách an toàn, phát hiện được).

Không gian ID: `u32` = ~4.29 tỉ ID; với thao tác nặng nhất (vẽ liên tục tạo layer...) vẫn dư. Khi cạn (`checked_add` panic) → coi là lỗi lập trình; thực tế không đạt tới. `0` là sentinel `NONE_ID`, không cấp cho entity thực.

## 6.3 Quy tắc

- **INV-ID-1**: mọi entity (Layer, Frame, Tile, Tileset, Palette, PaletteEntry) nhận ID từ `IdAllocator` của Document chứa nó.
- **INV-ID-2**: `nextId` chỉ tăng, persist cùng project; load lại phải tiếp tục từ `nextId` đã lưu.
- **INV-ID-3**: ID không nhất quán giữa hai Document khác nhau; import/merge phải remap qua bảng `oldId → newId`.
- **INV-ID-4**: phantom typing (`Id<T>`) ngăn gán nhầm `LayerId` cho tham số cần `TileId` ở compile-time (cả Rust lẫn TS).

---

# 7. Định dạng file trên đĩa `.pixelforge`

## 7.1 Directory bundle hay ZIP?

**Quyết định: dạng chính (canonical) là THƯ MỤC bundle `project.pixelforge/` (unpacked).** Cung cấp thêm **export/import một-file `.pxf` (ZIP, store/deflate)** cho chia sẻ.

Rationale:

| Tiêu chí | Directory (chọn làm canonical) | Single-file ZIP |
|----------|-------------------------------|-----------------|
| Autosave / Crash recovery (v1.0) | Ghi từng phần, atomic per-file (write-temp + rename), rẻ | Phải rewrite cả zip mỗi lần → tốn I/O |
| Bộ nhớ | Đọc asset theo yêu cầu (lazy), mmap được | Phải giải nén |
| Công cụ ngoài / git-friendly | PNG asset xem trực tiếp, diff từng file | Opaque |
| Chia sẻ / gửi 1 file | Kém tiện (nhiều file) | Tốt |
| Tính nguyên tử toàn project | Cần cẩn thận | Tự nhiên |

Trên macOS, thư mục có phần mở rộng `.pixelforge` có thể khai báo là **package/bundle** (Finder hiển thị như một file). Trên Linux là thư mục thường. `.pxf` chỉ là zip của bundle, dùng cho "Export project" / "Send to".

**INV-FS-1**: ghi `project.json` theo mẫu write-to-temp + atomic rename để không hỏng file khi crash giữa chừng. **INV-FS-2**: assets ghi trước, `project.json` (trỏ tới assets) ghi sau cùng.

## 7.2 Bố cục thư mục

```
project.pixelforge/
├── project.json                # manifest — SOURCE OF TRUTH cho metadata & cấu trúc
├── original/                    # ảnh import gốc (bất biến, để re-convert)
│   └── source_0.png
├── working/                     # pixel data canonical mỗi Cel, dạng PNG (RGBA8)
│   ├── cel_<layerId>_<frameId>.png
│   └── ...
├── palette/                     # palette đã export/nhập kèm (GPL/JSON/HEX) — tuỳ chọn
│   └── main.gpl
├── thumbnails/                  # ảnh xem nhanh (không phải nguồn chân lý)
│   └── thumb.png
└── export/                      # đầu ra export gần nhất (PNG/tileset/godot/unity)
    └── ...
```

Vì sao pixel data là **PNG** thay vì raw bytes: nén không mất mát, tận dụng crate `png` sẵn có, xem được bằng công cụ ngoài, an toàn phiên bản. `project.json` chỉ giữ **metadata + assetRef**, giữ manifest nhỏ và đọc nhanh.

## 7.3 JSON Schema cho `project.json`

Schema JSON (draft 2020-12). Đây là hợp đồng persist chuẩn.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://pixelforge.app/schema/project-1.json",
  "title": "PixelForgeProjectFile",
  "type": "object",
  "required": ["schemaVersion", "metadata", "canvas", "idAllocator",
               "palettes", "layers", "frames", "cels"],
  "additionalProperties": false,
  "properties": {
    "schemaVersion": { "type": "integer", "const": 1 },
    "metadata": {
      "type": "object",
      "required": ["name", "createdAt", "modifiedAt", "appVersion"],
      "additionalProperties": false,
      "properties": {
        "name":        { "type": "string", "minLength": 1, "maxLength": 255 },
        "createdAt":   { "type": "string", "format": "date-time" },
        "modifiedAt":  { "type": "string", "format": "date-time" },
        "appVersion":  { "type": "string" },
        "author":      { "type": ["string", "null"] }
      }
    },
    "canvas": {
      "type": "object",
      "required": ["width", "height", "colorMode"],
      "additionalProperties": false,
      "properties": {
        "width":     { "type": "integer", "minimum": 1, "maximum": 4096 },
        "height":    { "type": "integer", "minimum": 1, "maximum": 4096 },
        "colorMode": { "enum": ["rgba", "indexed"] }
      }
    },
    "idAllocator": {
      "type": "object",
      "required": ["nextId"],
      "additionalProperties": false,
      "properties": { "nextId": { "type": "integer", "minimum": 1 } }
    },
    "activePaletteId": { "type": ["integer", "null"], "minimum": 1 },
    "palettes": {
      "type": "array", "maxItems": 64,
      "items": {
        "type": "object",
        "required": ["id", "name", "entries", "source"],
        "additionalProperties": false,
        "properties": {
          "id":     { "type": "integer", "minimum": 1 },
          "name":   { "type": "string" },
          "source": { "enum": ["auto-detect", "custom", "imported"] },
          "entries": {
            "type": "array", "maxItems": 256,
            "items": {
              "type": "object",
              "required": ["id", "color", "locked"],
              "additionalProperties": false,
              "properties": {
                "id":     { "type": "integer", "minimum": 1 },
                "color":  { "$ref": "#/$defs/rgba8" },
                "name":   { "type": ["string", "null"] },
                "locked": { "type": "boolean" }
              }
            }
          }
        }
      }
    },
    "layers": {
      "type": "array", "minItems": 1, "maxItems": 512,
      "items": {
        "type": "object",
        "required": ["id", "name", "opacity", "blendMode", "visible", "locked"],
        "additionalProperties": false,
        "properties": {
          "id":        { "type": "integer", "minimum": 1 },
          "name":      { "type": "string" },
          "opacity":   { "type": "integer", "minimum": 0, "maximum": 255 },
          "blendMode": { "enum": ["normal","multiply","screen","overlay",
                                  "darken","lighten","add","subtract","difference"] },
          "visible":   { "type": "boolean" },
          "locked":    { "type": "boolean" }
        }
      }
    },
    "frames": {
      "type": "array", "minItems": 1, "maxItems": 1024,
      "items": {
        "type": "object",
        "required": ["id", "durationMs"],
        "additionalProperties": false,
        "properties": {
          "id":         { "type": "integer", "minimum": 1 },
          "durationMs": { "type": "integer", "minimum": 1, "maximum": 600000 },
          "name":       { "type": ["string", "null"] }
        }
      }
    },
    "cels": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["layerId", "frameId", "offset", "asset", "empty"],
        "additionalProperties": false,
        "properties": {
          "layerId": { "type": "integer", "minimum": 1 },
          "frameId": { "type": "integer", "minimum": 1 },
          "offset":  { "type": "array", "items": { "type": "integer" },
                       "minItems": 2, "maxItems": 2 },
          "asset":   { "type": "string" },
          "empty":   { "type": "boolean" }
        }
      }
    },
    "tilesets": {
      "type": "array", "maxItems": 64,
      "items": {
        "type": "object",
        "required": ["id","name","tileWidth","tileHeight","sourceLayerId","columns","rows","tiles"],
        "additionalProperties": false,
        "properties": {
          "id":            { "type": "integer", "minimum": 1 },
          "name":          { "type": "string" },
          "tileWidth":     { "type": "integer", "minimum": 1, "maximum": 1024 },
          "tileHeight":    { "type": "integer", "minimum": 1, "maximum": 1024 },
          "sourceLayerId": { "type": "integer", "minimum": 1 },
          "columns":       { "type": "integer", "minimum": 0 },
          "rows":          { "type": "integer", "minimum": 0 },
          "tiles": {
            "type": "array",
            "items": {
              "type": "object",
              "required": ["id","col","row","transform"],
              "additionalProperties": false,
              "properties": {
                "id":   { "type": "integer", "minimum": 1 },
                "col":  { "type": "integer", "minimum": 0 },
                "row":  { "type": "integer", "minimum": 0 },
                "name": { "type": ["string", "null"] },
                "transform": {
                  "type": "object",
                  "required": ["flipH","flipV","rotate"],
                  "additionalProperties": false,
                  "properties": {
                    "flipH":  { "type": "boolean" },
                    "flipV":  { "type": "boolean" },
                    "rotate": { "enum": ["r0","r90","r180","r270"] }
                  }
                }
              }
            }
          }
        }
      }
    },
    "selection": {
      "type": ["object", "null"],
      "required": ["bounds", "maskBase64"],
      "additionalProperties": false,
      "properties": {
        "bounds": {
          "type": "object",
          "required": ["x","y","w","h"],
          "additionalProperties": false,
          "properties": {
            "x": { "type": "integer" }, "y": { "type": "integer" },
            "w": { "type": "integer", "minimum": 0 },
            "h": { "type": "integer", "minimum": 0 }
          }
        },
        "maskBase64": { "type": "string" }
      }
    },
    "viewport": {
      "type": "object",
      "required": ["zoom","panX","panY","gridVisible","pixelPreview"],
      "additionalProperties": false,
      "properties": {
        "zoom":         { "type": "number", "minimum": 0.01, "maximum": 64 },
        "panX":         { "type": "number" },
        "panY":         { "type": "number" },
        "gridVisible":  { "type": "boolean" },
        "pixelPreview": { "type": "boolean" }
      }
    }
  },
  "$defs": {
    "rgba8": {
      "type": "object",
      "required": ["r","g","b","a"],
      "additionalProperties": false,
      "properties": {
        "r": { "type": "integer", "minimum": 0, "maximum": 255 },
        "g": { "type": "integer", "minimum": 0, "maximum": 255 },
        "b": { "type": "integer", "minimum": 0, "maximum": 255 },
        "a": { "type": "integer", "minimum": 0, "maximum": 255 }
      }
    }
  }
}
```

Ví dụ `project.json` tối thiểu (v0.1, 1 layer, 1 frame, 1 palette):

```json
{
  "schemaVersion": 1,
  "metadata": {
    "name": "Untitled",
    "createdAt": "2026-07-15T09:00:00Z",
    "modifiedAt": "2026-07-15T09:12:33Z",
    "appVersion": "0.1.0",
    "author": null
  },
  "canvas": { "width": 64, "height": 36, "colorMode": "rgba" },
  "idAllocator": { "nextId": 5 },
  "activePaletteId": 3,
  "palettes": [
    { "id": 3, "name": "Auto", "source": "auto-detect",
      "entries": [
        { "id": 4, "color": { "r":0,"g":0,"b":0,"a":255 }, "locked": false }
      ] }
  ],
  "layers": [
    { "id": 1, "name": "Background", "opacity": 255,
      "blendMode": "normal", "visible": true, "locked": false }
  ],
  "frames": [ { "id": 2, "durationMs": 100 } ],
  "cels": [
    { "layerId": 1, "frameId": 2, "offset": [0,0],
      "asset": "working/cel_1_2.png", "empty": false }
  ],
  "tilesets": [],
  "selection": null,
  "viewport": { "zoom": 8, "panX": 0, "panY": 0,
                "gridVisible": true, "pixelPreview": false }
}
```

## 7.4 Bản persist Rust (`ProjectFile`) và versioning

```rust
pub const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    pub schema_version: u32,
    pub metadata: DocumentMetadata,
    pub canvas: CanvasSpec,
    pub id_allocator: IdAllocator,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_palette_id: Option<PaletteId>,
    pub palettes: Vec<Palette>,
    pub layers: Vec<Layer>,
    pub frames: Vec<Frame>,
    pub cels: Vec<CelRecord>,
    #[serde(default)] pub tilesets: Vec<Tileset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection: Option<SelectionRecord>,
    #[serde(default)] pub viewport: Viewport,
}
```

Chiến lược **versioning + migration**:

- `schemaVersion` là số nguyên đơn điệu tăng. Đọc theo quy tắc: **reject if `schemaVersion > SCHEMA_VERSION`** (file mới hơn app → yêu cầu cập nhật app). **Migrate if `schemaVersion < SCHEMA_VERSION`**.
- Migration là chuỗi hàm thuần trên `serde_json::Value` (không phụ thuộc struct hiện tại) để migrate được cả khi struct đã đổi:

```rust
/// Đăng ký migration theo bước. Mỗi hàm nâng version từ v -> v+1.
type MigrationFn = fn(&mut serde_json::Value) -> Result<(), PfError>;

fn migration_table() -> &'static [(u32, MigrationFn)] {
    // (from_version, fn). Ví dụ tương lai:
    // &[(1, migrate_v1_to_v2), (2, migrate_v2_to_v3)]
    &[]
}

pub fn load_project_json(mut value: serde_json::Value) -> Result<ProjectFile, PfError> {
    let mut ver = value.get("schemaVersion").and_then(|v| v.as_u64())
        .ok_or(PfError::Schema(SchemaError::MissingVersion))? as u32;

    if ver > SCHEMA_VERSION {
        return Err(PfError::Schema(SchemaError::TooNew { found: ver, supported: SCHEMA_VERSION }));
    }
    for (from, migrate) in migration_table() {
        if ver == *from {
            migrate(&mut value)?;
            ver += 1;
            value["schemaVersion"] = serde_json::json!(ver);
        }
    }
    if ver != SCHEMA_VERSION {
        return Err(PfError::Schema(SchemaError::UnsupportedVersion { found: ver }));
    }
    serde_json::from_value(value).map_err(|e| PfError::Schema(SchemaError::Deserialize(e.to_string())))
}
```

Nguyên tắc migration:
1. **Thêm field**: dùng `#[serde(default)]` + migration no-op (backward compatible, thường không cần bump nếu default an toàn — nhưng vẫn khuyến nghị bump khi ngữ nghĩa thay đổi).
2. **Xoá/đổi tên field**: bắt buộc bump version + hàm migration chuyển đổi Value.
3. **Đổi ngữ nghĩa** (vd opacity từ f32 0..1 sang u8 0..255): bump + hàm chuyển giá trị.
4. Migration chỉ chạy trên `project.json`; asset PNG bất biến theo version (PNG là chuẩn ổn định). Nếu format asset đổi, migration cũng phải xử lý asset (hiếm).
5. **INV-MIG-1**: migration là thuần và idempotent theo bước; chạy `vN → vN+1 → ... → vCurrent` tuần tự.

---

# 8. Error taxonomy

## 8.1 Enum lỗi Rust (thiserror)

Một enum gốc `PfError` gom nhóm theo domain; mỗi nhóm là sub-enum để `01`..`07` mở rộng độc lập.

```rust
use thiserror::Error;

#[derive(Debug, Error)]
pub enum PfError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("image decode failed: {0}")]
    Decode(DecodeError),

    #[error("image encode failed: {0}")]
    Encode(EncodeError),

    #[error("project/schema error: {0}")]
    Schema(SchemaError),

    #[error("palette error: {0}")]
    Palette(PaletteError),

    #[error("tileset error: {0}")]
    Tileset(TilesetError),

    #[error("selection error: {0}")]
    Selection(SelectionError),

    #[error("limit exceeded: {0}")]
    Limit(LimitError),

    #[error("invalid argument: {0}")]
    InvalidArg(String),

    #[error("history error: {0}")]
    History(String),

    #[error("plugin error: {0}")]
    Plugin(PluginError),

    #[error("internal invariant violated: {0}")]
    Internal(String),
}

#[derive(Debug, Error)]
pub enum DecodeError {
    #[error("unsupported format: {0}")] UnsupportedFormat(String),
    #[error("corrupt data")] Corrupt,
    #[error("image too large: {w}x{h}")] TooLarge { w: u32, h: u32 },
}

#[derive(Debug, Error)]
pub enum EncodeError {
    #[error("unsupported target: {0}")] UnsupportedTarget(String),
    #[error("write failed: {0}")] Write(String),
}

#[derive(Debug, Error)]
pub enum SchemaError {
    #[error("missing schemaVersion")] MissingVersion,
    #[error("file version {found} is newer than supported {supported}")]
    TooNew { found: u32, supported: u32 },
    #[error("unsupported schema version {found}")] UnsupportedVersion { found: u32 },
    #[error("deserialize failed: {0}")] Deserialize(String),
    #[error("migration failed: {0}")] Migration(String),
    #[error("dangling reference: {kind} id {id}")] DanglingRef { kind: &'static str, id: u32 },
}

#[derive(Debug, Error)]
pub enum PaletteError {
    #[error("too many colors: {count} > {max}")] TooManyColors { count: usize, max: usize },
    #[error("palette entry {0} not found")] EntryNotFound(u32),
    #[error("cannot modify locked entry {0}")] EntryLocked(u32),
    #[error("unsupported palette format: {0}")] UnsupportedFormat(String),
}

#[derive(Debug, Error)]
pub enum TilesetError {
    #[error("tile ({col},{row}) out of grid {columns}x{rows}")]
    OutOfGrid { col: u32, row: u32, columns: u32, rows: u32 },
    #[error("tile size {tw}x{th} does not divide source {sw}x{sh}")]
    NonDivisible { tw: u32, th: u32, sw: u32, sh: u32 },
    #[error("source layer {0} not found")] SourceMissing(u32),
}

#[derive(Debug, Error)]
pub enum SelectionError {
    #[error("selection out of bounds")] OutOfBounds,
    #[error("empty selection")] Empty,
}

#[derive(Debug, Error)]
pub enum LimitError {
    #[error("canvas {w}x{h} exceeds max {max}")] CanvasDim { w: u32, h: u32, max: u32 },
    #[error("total pixels {pixels} exceeds max {max}")] TotalPixels { pixels: u64, max: u64 },
    #[error("layer count {count} exceeds max {max}")] LayerCount { count: usize, max: usize },
    #[error("memory budget exceeded: {used} > {budget} bytes")] Memory { used: usize, budget: usize },
}

#[derive(Debug, Error)]
pub enum PluginError {
    #[error("plugin '{0}' not found")] NotFound(String),
    #[error("plugin '{name}' failed: {message}")] Failed { name: String, message: String },
    #[error("incompatible plugin api version: {0}")] IncompatibleApi(String),
}

/// Result thống nhất toàn backend.
pub type PfResult<T> = Result<T, PfError>;
```

## 8.2 Serialize sang frontend

Mọi Tauri command trả `Result<T, PfError>`. `PfError` **không** derive `Serialize` trực tiếp (vì chứa `std::io::Error` không serialize được); thay vào đó impl `Serialize` thủ công qua một DTO ổn định:

```rust
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorDto {
    /// Mã ổn định machine-readable, kebab-case, dùng để i18n & xử lý ở FE.
    pub code: String,
    /// Nhóm để FE nhóm/hiển thị.
    pub kind: ErrorKind,
    /// Thông điệp người đọc (đã format, tiếng Anh; FE có thể map i18n theo code).
    pub message: String,
    /// Có nên gợi ý người dùng thử lại không.
    pub retryable: bool,
    /// Dữ liệu phụ tuỳ lỗi (vd { "w":9000,"h":9000,"max":4096 }).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ErrorKind {
    Io, Decode, Encode, Schema, Palette, Tileset,
    Selection, Limit, InvalidArg, History, Plugin, Internal,
}

impl PfError {
    pub fn code(&self) -> &'static str {
        match self {
            PfError::Io(_)                                   => "io",
            PfError::Decode(DecodeError::UnsupportedFormat(_)) => "decode-unsupported-format",
            PfError::Decode(DecodeError::Corrupt)            => "decode-corrupt",
            PfError::Decode(DecodeError::TooLarge{..})       => "decode-too-large",
            PfError::Schema(SchemaError::TooNew{..})         => "schema-too-new",
            PfError::Limit(LimitError::CanvasDim{..})        => "limit-canvas-dim",
            // ... đầy đủ cho từng biến thể
            _ => "internal",
        }
    }
    pub fn kind(&self) -> ErrorKind {
        match self {
            PfError::Io(_) => ErrorKind::Io,
            PfError::Decode(_) => ErrorKind::Decode,
            PfError::Encode(_) => ErrorKind::Encode,
            PfError::Schema(_) => ErrorKind::Schema,
            PfError::Palette(_) => ErrorKind::Palette,
            PfError::Tileset(_) => ErrorKind::Tileset,
            PfError::Selection(_) => ErrorKind::Selection,
            PfError::Limit(_) => ErrorKind::Limit,
            PfError::InvalidArg(_) => ErrorKind::InvalidArg,
            PfError::History(_) => ErrorKind::History,
            PfError::Plugin(_) => ErrorKind::Plugin,
            PfError::Internal(_) => ErrorKind::Internal,
        }
    }
    pub fn retryable(&self) -> bool {
        matches!(self, PfError::Io(_) | PfError::Plugin(PluginError::Failed{..}))
    }
    pub fn to_dto(&self) -> ErrorDto {
        ErrorDto {
            code: self.code().to_string(),
            kind: self.kind(),
            message: self.to_string(),
            retryable: self.retryable(),
            details: None, // biến thể mang dữ liệu có thể điền details tại đây
        }
    }
}

impl serde::Serialize for PfError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        self.to_dto().serialize(s)
    }
}
```

```ts
export type ErrorKind =
  | 'io' | 'decode' | 'encode' | 'schema' | 'palette' | 'tileset'
  | 'selection' | 'limit' | 'invalid-arg' | 'history' | 'plugin' | 'internal';

export interface ErrorDto {
  code: string;         // vd 'limit-canvas-dim'
  kind: ErrorKind;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown> | null;
}

/** Wrapper gọi Tauri command: chuẩn hoá lỗi về ErrorDto. */
export async function invokeSafe<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try { return await invoke<T>(cmd, args); }
  catch (e) { throw normalizeError(e); } // e đã là ErrorDto do serialize ở trên
}
```

**Hợp đồng lỗi**: FE **không** parse `message` để ra quyết định; chỉ dùng `code`/`kind`/`retryable`. `message` chỉ để log/hiển thị fallback. `code` là bề mặt API ổn định — đổi `code` là breaking change.

## 8.3 Ghi chú IPC nhị phân (liên quan lỗi & pixel data)

- Pixel data lớn KHÔNG đi qua JSON. Dùng Tauri v2 **Channel** hoặc raw response bytes để trả `PixelSnapshot.bytes` (ArrayBuffer). Header (`PixelBufferHeader`) đi kèm dạng JSON.
- Lỗi trên đường binary vẫn quy về `PfError` → `ErrorDto` qua kênh JSON tương ứng.
- Chi tiết danh mục command và chữ ký ở `08-ipc-contract`.

---

# 9. Invariants & Limits

## 9.1 Hằng số giới hạn (canonical)

```rust
// -------- Kích thước --------
pub const MAX_CANVAS_DIM: u32   = 4096;          // mỗi trục, pixel-grid space
pub const MAX_TOTAL_PIXELS: u64 = 4096 * 4096;   // 16 MPix cho một buffer/canvas
pub const MAX_IMPORT_DIM: u32   = 16384;         // ảnh gốc import (image space)
pub const MAX_IMPORT_PIXELS: u64 = 128 * 1024 * 1024; // 128 MPix guard khi decode

// -------- Số lượng entity --------
pub const MAX_PALETTE_COLORS: usize = 256;       // theo Color Count README
pub const MAX_PALETTES: usize       = 64;
pub const MAX_LAYERS: usize         = 512;
pub const MAX_FRAMES: usize         = 1024;
pub const MAX_TILESETS: usize       = 64;

// -------- Tile --------
pub const MIN_TILE_DIM: u32 = 1;
pub const MAX_TILE_DIM: u32 = 1024;

// -------- Viewport --------
pub const ZOOM_MIN: f32 = 0.01;   // 1%
pub const ZOOM_MAX: f32 = 64.0;   // 6400% ("infinite zoom" bị chặn thực tế)

// -------- Bộ nhớ / History --------
pub const HISTORY_MAX_STEPS: usize    = 500;                 // trần số bước
pub const HISTORY_MEM_BUDGET: usize   = 256 * 1024 * 1024;   // 256 MB cho undo/redo
pub const DOCUMENT_MEM_SOFT_CAP: usize = 1024 * 1024 * 1024; // cảnh báo mềm 1 GB
```

Rationale các mốc:

| Hằng số | Giá trị | Lý do |
|---------|---------|-------|
| `MAX_CANVAS_DIM = 4096` | 4096 | Pixel art thực tế ≤ vài trăm px/cạnh; 4096 dư cho tileset lớn. `4096²×4×512 layers` là quá tải → chặn tổng bằng `MAX_TOTAL_PIXELS`. |
| `MAX_TOTAL_PIXELS = 16 MPix` | 16.7M | Một buffer RGBA8 16 MPix = 64 MB — chấp nhận được; nhân layer bị chặn bởi memory budget. |
| `MAX_IMPORT_DIM = 16384` | 16384 | Chặn ảnh gốc bất thường trước decode (chống decode-bomb), phù hợp giới hạn thực tế crate `image`. |
| `MAX_PALETTE_COLORS = 256` | 256 | Trực tiếp từ README (Color Count tối đa 256, indexed mode 8-bit). |
| `ZOOM_MAX = 64x` | 64 | Đủ để chỉnh từng pixel; trên nữa vô nghĩa và tốn fill-rate. |
| `HISTORY_MEM_BUDGET = 256MB` | 256MB | Undo lưu delta (rất nhỏ), 256MB đủ cho hàng trăm nghìn pixel-delta; vượt thì cắt bớt đầu stack. |

## 9.2 Bảng invariants (đánh số, kiểm chứng được)

| ID | Invariant | Nơi enforce |
|----|-----------|-------------|
| INV-ARCH-1..3 | (xem §1) | toàn hệ |
| INV-COORD-1 | Gốc top-left, y-down mọi không gian | core + renderer |
| INV-COORD-2 | Ô `(px,py)` = `[px,px+1)×[py,py+1)`, tâm `+0.5` | tools, hit-test |
| INV-BUF-1 | `data.len() == stride * height` | `PixelBuffer` ctor/mutators |
| INV-BUF-2 | `stride >= width*4` | `PixelBuffer` ctor |
| INV-LAYER-1 | `layers` sắp theo z-order (0 dưới cùng) | Document ops |
| INV-DOC-1 | `layers.len() ≥ 1 && frames.len() ≥ 1` | Document ops |
| INV-DOC-2 | Mỗi `(Layer,Frame)` có Cel hoặc coi trống | Cel map |
| INV-DOC-3 | `colorMode == indexed ⇒ activePaletteId.is_some()` | Document validate |
| INV-VP-1 | `zoom ∈ [ZOOM_MIN, ZOOM_MAX]` | Viewport setters |
| INV-ID-1..4 | (xem §6.3) | IdAllocator, load/merge |
| INV-TILE-1 | `col < columns && row < rows` | Tileset ops |
| INV-TILE-2 | `columns == floor(srcW / tileW)` (t.tự rows) | Tileset build |
| INV-PAL-1 | `palette.entries.len() ≤ MAX_PALETTE_COLORS` | Palette ops |
| INV-PAL-2 | Index màu trỏ theo vị trí trong `entries`; Sort ⇒ remap | palette-system |
| INV-CMD-1 | `apply∘undo` round-trip bit-perfect | history |
| INV-CMD-2 | History cắt bớt khi vượt budget/steps | history |
| INV-FS-1 | Ghi `project.json` atomic (temp+rename) | persistence |
| INV-FS-2 | Ghi assets trước, manifest sau cùng | persistence |
| INV-MIG-1 | Migration tuần tự, thuần, idempotent theo bước | load |
| INV-LIMIT-1 | Mọi tạo/resize canvas kiểm tra `MAX_CANVAS_DIM` & `MAX_TOTAL_PIXELS` trước cấp phát | image-pipeline |

## 9.3 Hàm validate tham chiếu

```rust
pub fn validate_canvas(w: u32, h: u32) -> PfResult<()> {
    if w == 0 || h == 0 || w > MAX_CANVAS_DIM || h > MAX_CANVAS_DIM {
        return Err(PfError::Limit(LimitError::CanvasDim { w, h, max: MAX_CANVAS_DIM }));
    }
    let pixels = w as u64 * h as u64;
    if pixels > MAX_TOTAL_PIXELS {
        return Err(PfError::Limit(LimitError::TotalPixels { pixels, max: MAX_TOTAL_PIXELS }));
    }
    Ok(())
}

/// Kiểm tra toàn vẹn tham chiếu sau khi load (dangling refs).
pub fn validate_document(p: &ProjectFile) -> PfResult<()> {
    use std::collections::HashSet;
    let layer_ids: HashSet<u32> = p.layers.iter().map(|l| l.id.raw()).collect();
    let frame_ids: HashSet<u32> = p.frames.iter().map(|f| f.id.raw()).collect();

    for c in &p.cels {
        if !layer_ids.contains(&c.layer_id.raw()) {
            return Err(PfError::Schema(SchemaError::DanglingRef { kind: "layer", id: c.layer_id.raw() }));
        }
        if !frame_ids.contains(&c.frame_id.raw()) {
            return Err(PfError::Schema(SchemaError::DanglingRef { kind: "frame", id: c.frame_id.raw() }));
        }
    }
    for ts in &p.tilesets {
        if !layer_ids.contains(&ts.source_layer_id.raw()) {
            return Err(PfError::Schema(SchemaError::DanglingRef { kind: "layer", id: ts.source_layer_id.raw() }));
        }
    }
    if let Some(ap) = p.active_palette_id {
        if !p.palettes.iter().any(|pl| pl.id == ap) {
            return Err(PfError::Schema(SchemaError::DanglingRef { kind: "palette", id: ap.raw() }));
        }
    }
    Ok(())
}
```

---

# 10. Phụ lục: quy tắc mở rộng cho plugin (liên quan core types)

Để thoả INV-ARCH-3 ("mọi thứ là plugin được"):

1. Plugin **không** được thêm biến thể vào core enum đóng (`BlendMode`, `PfError`...) tại compile-time của core. Thay vào đó plugin dùng `PfError::Plugin(PluginError)` cho lỗi, và các mở rộng dữ liệu đặt trong `metadata`/`extra` field riêng của plugin (namespaced), không chạm core struct.
2. Plugin thao tác ảnh qua cùng `PixelBuffer` + `Command`/`CommandRecord` → mọi thao tác plugin (AI Upscale, AI Cleanup, Terrain Generator...) tự động vào Undo history mà không cần thay core.
3. Mọi ID plugin tạo phải xin từ `IdAllocator` của Document (không tự sinh) để giữ INV-ID-1.
4. Chi tiết contract: xem `07-plugin-system`.

**Ghi chú tương thích tương lai (SQLite)**: khi chuyển storage sang SQLite (README §4), `project.json` schema ở §7.3 trở thành mapping bảng; `schemaVersion` và migration (§7.4) tái dùng cùng cơ chế. Core types (§5) **không đổi** — chỉ tầng persistence thay.
