# PixelForge — Tileset Editor, Sprite Sheet & Terrain/Autotile

> Mã tài liệu: `05-tileset-spritesheet`
> Trạng thái: Draft 1.0 — đặc tả kỹ thuật miền (domain spec)
> Đối tượng đọc: engineer backend (Rust), frontend (Vue/TS), tác giả plugin Terrain/Autotile.
> **Nguồn sự thật về kiểu dữ liệu**: `00-foundation`. Khi có mâu thuẫn định nghĩa kiểu, `00-foundation` thắng.

Tài liệu này đặc tả **Tileset Editor**, **Sprite Sheet slicing** và **Terrain Generator / Autotile**. Nó xây trực tiếp trên `00-foundation` §5.9 (Tile/Tileset), §3 (Coordinate), §5.4 (PixelBuffer), §5.2 (Color/OKLab), §5.11 (Command), §6 (ID), §8 (Error), §9 (Limits).

## Tham chiếu chéo

| Doc | Quan hệ |
|-----|---------|
| `00-foundation` | §3 hệ toạ độ, §5.2 `Rgba8`/`Oklab`, §5.4 `PixelBuffer`, §5.9 `Tile`/`Tileset`/`TileTransform`/`Rotation`, §5.11 `CommandRecord`, §6 `Id`/`IdAllocator`, §8 `PfError`, §9 limits/invariants. |
| `01-image-pipeline` | Cung cấp source `PixelBuffer` (đã convert), kênh alpha cho Auto Slice; ΔE_OK dùng chung. |
| `02-canvas-renderer` | Renderer thực thi Seamless Preview (blit NxN, toroidal offset). Doc này cung cấp **toán fetch/score**; renderer cung cấp **pixel lên màn hình**. |
| `03-undo-history` | Mở rộng `CommandRecord` cho tileset/terrain (§6 doc này). Mọi tile-tool đi qua Command. |
| `04-palette-system` | Không phụ thuộc trực tiếp; terrain color chỉ để hiển thị. |
| `06-export` | Tiêu thụ `TilesetMetadata` (§8) để xuất Godot/Unity/PNG+metadata. Lật trục (nếu engine cần) chỉ ở tầng export (INV-COORD-1). |
| `07-plugin-system` | Terrain Generator là plugin điển hình; §7 doc này định nghĩa contract dữ liệu terrain. |
| `08-ipc-contract` | Chốt chữ ký Tauri command liệt kê ở §9 doc này. |

---

# 1. Mục đích & phạm vi

Trong phạm vi:

1. **Grid model** đầy đủ: `tileWidth/tileHeight` (16/32/64 và tuỳ ý), `origin` (margin), `spacing` (gap), suy ra `columns/rows`, ánh xạ tile ⇄ vùng pixel, **atlas layout**.
2. **Tile identity & stable ID**: quan hệ giữa vị trí grid `(col,row)` và `TileId` ổn định; hành vi khi re-grid.
3. **Seamless / Wraparound Preview**: thuật toán tile NxN, kỹ thuật toroidal-offset, **phát hiện cạnh không khớp** bằng ΔE_OK.
4. **Auto Slice / Sprite Sheet**: Detect Transparent Area (connected-components trên alpha), Detect Bounding Box từng sprite, gom nhóm (reading order), Manual Slice, **dedup tile bằng hash**, **atlas packing**.
5. **Tile tools**: Duplicate/Delete/Rename/Flip/Rotate/Move và tác động lên metadata + pixel (qua Command).
6. **Terrain/Autotile**: Godot terrain modes (Match Sides 3×3-minimal, Match Corners 2×2, Match Corners-and-Sides blob), Wang/Blob tiles, bitmask 4-bit & 8-bit, **bảng tra cứu bitmask → tile**.
7. **JSON Schema metadata** cho tile/tileset (dimensions, grid, danh sách tile với `id/name/flags/terrain bits/collision`) — dành cho `06-export`.

Ngoài phạm vi: thuật toán render pixel lên canvas (`02-canvas-renderer`), decode/convert/dither (`01-image-pipeline`), format `.tres`/`.meta` cụ thể của engine đích (`06-export`).

Ràng buộc kiến trúc kế thừa: mọi thao tác pixel nằm ở **Rust**; Canvas là renderer duy nhất; Terrain Generator phải mô hình hoá được như **plugin** (INV-ARCH-1..3, `00-foundation` §1).

---

# 2. Grid model

## 2.1 `GridSpec` — mô tả lưới nguồn

Grid model của Tileset Editor phải hỗ trợ **margin (offset)** và **spacing (padding giữa các ô)** — đây là chuẩn của atlas thực tế (Tiled TMX `margin`/`spacing`, Godot `texture_region_size` + `separation` + `margins`). Core `Tileset` trong `00-foundation` §5.9 chỉ có `tileWidth/tileHeight/columns/rows`; ta bổ sung **additive, backward-compatible** bằng `GridSpec`.

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GridSpec {
    pub tile_width: u32,   // 16 | 32 | 64 (preset README); cho phép bất kỳ >0
    pub tile_height: u32,
    #[serde(default)] pub origin_x: u32,  // margin trái (image/pixel-grid space)
    #[serde(default)] pub origin_y: u32,  // margin trên
    #[serde(default)] pub spacing_x: u32, // gap ngang giữa 2 ô kề
    #[serde(default)] pub spacing_y: u32, // gap dọc giữa 2 hàng kề
}

impl GridSpec {
    pub const fn uniform(size: u32) -> Self {
        Self { tile_width: size, tile_height: size, origin_x: 0, origin_y: 0, spacing_x: 0, spacing_y: 0 }
    }

    /// Số cột chứa trọn vẹn trong bề rộng nguồn. Phần dư ở mép bị bỏ (INV-TILE-2').
    pub fn columns(&self, source_width: u32) -> u32 {
        let period = self.tile_width + self.spacing_x;
        if period == 0 || source_width < self.origin_x + self.tile_width { return 0; }
        1 + (source_width - self.origin_x - self.tile_width) / period
    }
    pub fn rows(&self, source_height: u32) -> u32 {
        let period = self.tile_height + self.spacing_y;
        if period == 0 || source_height < self.origin_y + self.tile_height { return 0; }
        1 + (source_height - self.origin_y - self.tile_height) / period
    }

    /// Vùng pixel (pixel-grid space) của ô (col,row). Không kiểm biên — gọi sau validate.
    pub fn tile_rect(&self, col: u32, row: u32) -> Rect {
        Rect {
            x: (self.origin_x + col * (self.tile_width  + self.spacing_x)) as i32,
            y: (self.origin_y + row * (self.tile_height + self.spacing_y)) as i32,
            w: self.tile_width,
            h: self.tile_height,
        }
    }
}
```

```ts
export interface GridSpec {
  tileWidth: number; tileHeight: number;
  originX: number; originY: number;      // margin
  spacingX: number; spacingY: number;     // gap
}
export const uniformGrid = (size: number): GridSpec =>
  ({ tileWidth: size, tileHeight: size, originX: 0, originY: 0, spacingX: 0, spacingY: 0 });
```

Sơ đồ (origin=2, spacing=1, tile=4):

```
 col0        col1
┌─────────────────────────────►  x (pixel-grid, y-down)
│  margin(originX=2)
│  ┌──────┐ gap ┌──────┐
│  │ 4×4  │ 1px │ 4×4  │   row0
│  └──────┘     └──────┘
│  gap(spacingY=1)
│  ┌──────┐     ┌──────┐
│  │ 4×4  │     │ 4×4  │   row1
▼  └──────┘     └──────┘
```

## 2.2 Mở rộng core `Tileset` (additive, backward-compatible)

`00-foundation` §5.9 `Tileset` giữ nguyên; bổ sung các field grid với `#[serde(default)]` (bằng 0 tái tạo đúng hành vi cũ — tuân quy tắc migration `00-foundation` §7.4 mục 1: thêm field default an toàn không phá vỡ):

```rust
// Mở rộng struct Tileset của 00-foundation §5.9 — CHỈ thêm field, không đổi field cũ.
#[serde(default)] pub origin_x: u32,
#[serde(default)] pub origin_y: u32,
#[serde(default)] pub spacing_x: u32,
#[serde(default)] pub spacing_y: u32,
```

Có thể lấy `GridSpec` từ `Tileset`:

```rust
impl Tileset {
    pub fn grid(&self) -> GridSpec {
        GridSpec { tile_width: self.tile_width, tile_height: self.tile_height,
                   origin_x: self.origin_x, origin_y: self.origin_y,
                   spacing_x: self.spacing_x, spacing_y: self.spacing_y }
    }
}
```

**Refinement INV-TILE-2 → INV-TILE-2'**: `columns == GridSpec::columns(sourceWidth)`, `rows == GridSpec::rows(sourceHeight)`. Khi `origin=spacing=0` quy về đúng `00-foundation` INV-TILE-2.

## 2.3 Tile identity & stable ID

Nguyên tắc: **`(col,row)` là vị trí không gian; `TileId` là danh tính bền vững.** Mọi tham chiếu lâu dài (Undo history, terrain assignment, export metadata) dùng `TileId`, không dùng `(col,row)`.

| Khái niệm | Định nghĩa | Nguồn |
|-----------|-----------|-------|
| Grid cell | Ô `(col,row)` suy ra thuần từ `GridSpec` + kích thước source. Không có ID. | tính toán |
| `Tile` | Bản ghi **được người dùng đưa vào** danh sách `Tileset.tiles`, mang `TileId` ổn định, tham chiếu `(col,row)` + `TileTransform`. | `00-foundation` §5.9 |
| `TileId` | `Id<Tile>` cấp bởi `IdAllocator` của Document (§6 foundation). Không tái sử dụng. | INV-ID-1 |

Một Tileset **không nhất thiết** có Tile cho mọi grid cell; chỉ những ô "được nạp" (auto-slice điền, hoặc user thêm) mới có `Tile`. Ánh xạ nhanh `(col,row) → TileId`:

```rust
pub struct TileIndex {
    by_cell: std::collections::HashMap<(u32, u32), TileId>, // occupancy
    by_id:   std::collections::HashMap<u32, usize>,          // TileId.raw -> vị trí trong tiles[]
}
```

**Chính sách re-grid** (đổi `tileWidth/tileHeight`): là thao tác **structural rebuild** — không thể giữ danh tính (kích thước ô đổi ⇒ `(col,row)` cũ vô nghĩa). Phát lệnh `SetGrid` (§6) lưu snapshot `tiles` trước/sau; **TileId mới được cấp** cho các ô sau khi slice lại; terrain assignment trỏ TileId cũ bị **invalidate** (báo lỗi mềm, để user gán lại).

**Đổi `origin/spacing` mà giữ nguyên `tileWidth/tileHeight`**: giữ được danh tính vì `(col,row)` không đổi ý nghĩa; chỉ vùng pixel dịch. `SetGrid` giữ nguyên `tiles` (cùng TileId), chỉ đổi field grid.

Invariants:
- **INV-TS-ID-1**: mọi `Tile.id` duy nhất trong một Tileset; cấp từ `IdAllocator` Document.
- **INV-TS-ID-2**: `by_cell` là song ánh giữa các ô đã nạp và TileId (không hai Tile cùng `(col,row)` trừ khi cố ý overlay — mặc định cấm; xem §6 Duplicate).

## 2.4 Atlas layout

"Atlas" = source `PixelBuffer`/Layer mà tile lấy pixel từ đó. Có hai bố cục:

| Layout | Mô tả | Dùng khi |
|--------|-------|----------|
| **Grid-packed** | Mọi tile nằm đúng ô `(col,row)` liên tục, `spacing/origin` theo `GridSpec`. Địa chỉ hoá thuần toán học. | Tileset chuẩn để export Godot/Unity. |
| **Free/atlas-packed** | Tile đặt tại toạ độ tuỳ ý (kết quả packing từ sprite rời), lưu `SpritePlacement` per tile. | Output của Auto Slice → Sprite Sheet. |

Địa chỉ hoá grid-packed = `GridSpec::tile_rect(col,row)`. Free-packed cần bảng placement (§5.8). Tileset editor luôn quy chuẩn về **grid-packed** trước khi export (packing sinh atlas mới + đặt `origin=spacing=0`).

**Giới hạn** (thêm vào `00-foundation` §9): `MAX_TILES_PER_TILESET = 65_536`, `MAX_ATLAS_DIM = MAX_CANVAS_DIM (4096)`, `MAX_TILESETS = 64` (foundation).

---

# 3. Tile geometry & transform baking

Tile **tham chiếu** vùng source (không copy) — Duplicate/Move rẻ; chỉ `06-export` mới "bake" transform ra pixel (`00-foundation` §5.9 rationale).

## 3.1 Resolve vùng & sample có transform

```rust
/// Sample 1 pixel của tile ở toạ độ LOCAL (0..tw, 0..th) sau khi áp transform.
/// (tx,ty) là toạ độ trong khung tile ĐÃ biến đổi; hàm quy ngược về source.
pub fn tile_sample(
    src: &PixelBuffer, rect: Rect, t: &TileTransform, tw: u32, th: u32, tx: u32, ty: u32,
) -> Rgba8 {
    // 1) undo rotation (clockwise theo INV-COORD, y-down). Với R90/R270 và tile không vuông,
    //    khung sau xoay có kích thước (th, tw); caller phải dùng out_size() để lặp.
    let (mut ux, mut uy) = match t.rotate {
        Rotation::R0   => (tx, ty),
        Rotation::R90  => (ty, tw - 1 - tx),          // CW 90°
        Rotation::R180 => (tw - 1 - tx, th - 1 - ty),
        Rotation::R270 => (th - 1 - ty, tx),          // CW 270°
    };
    // 2) undo flip (áp trong không gian source-tile gốc kích thước tw×th)
    if t.flip_h { ux = tw - 1 - ux; }
    if t.flip_v { uy = th - 1 - uy; }
    // 3) map vào source buffer
    src.get(rect.x as u32 + ux, rect.y as u32 + uy)
}

/// Kích thước khung tile sau transform (R90/R270 hoán đổi cạnh).
pub fn out_size(t: &TileTransform, tw: u32, th: u32) -> (u32, u32) {
    match t.rotate { Rotation::R90 | Rotation::R270 => (th, tw), _ => (tw, th) }
}
```

**Quy ước xoay** (bám INV-COORD-1, y-down ⇒ chiều dương xoay là **thuận kim đồng hồ**, `00-foundation` §3.3). Với tile không vuông, R90/R270 hoán đổi `(tw,th)`; grid-packed tileset thường **vuông** (16/32/64) nên hiếm gặp, nhưng API phải đúng cho tile chữ nhật (sprite sheet).

## 3.2 Trích cạnh (dùng cho seam & autotile matching)

```rust
/// Cột/hàng biên của một vùng tile, đọc theo hướng cố định để so khớp.
pub fn edge_top(b: &PixelBuffer, r: Rect)    -> Vec<Rgba8> { (0..r.w).map(|x| b.get(r.x as u32 + x, r.y as u32)).collect() }
pub fn edge_bottom(b: &PixelBuffer, r: Rect) -> Vec<Rgba8> { (0..r.w).map(|x| b.get(r.x as u32 + x, r.y as u32 + r.h - 1)).collect() }
pub fn edge_left(b: &PixelBuffer, r: Rect)   -> Vec<Rgba8> { (0..r.h).map(|y| b.get(r.x as u32, r.y as u32 + y)).collect() }
pub fn edge_right(b: &PixelBuffer, r: Rect)  -> Vec<Rgba8> { (0..r.h).map(|y| b.get(r.x as u32 + r.w - 1, r.y as u32 + y)).collect() }
```

---

# 4. Seamless / Wraparound Preview

Mục tiêu: kiểm tra một tile có **lát (tile) liền mạch** không, và **định vị cạnh không khớp**.

## 4.1 Mô hình NxN + toroidal offset

Preview lát tile `N×N` (mặc định 3×3). Renderer (`02-canvas-renderer`) chỉ cần blit lặp buffer với phép **wrap toạ độ**; doc này định nghĩa **fetch toroidal** và **kỹ thuật offset nửa-ô** để đẩy seam vào giữa khung nhìn (nơi mắt dễ soi nhất).

```rust
/// Fetch có bao vòng (toroidal). x,y có thể âm hoặc >= w,h.
#[inline] pub fn sample_wrapped(b: &PixelBuffer, x: i32, y: i32) -> Rgba8 {
    let w = b.width() as i32; let h = b.height() as i32;
    b.get(x.rem_euclid(w) as u32, y.rem_euclid(h) as u32)
}

/// Trạng thái preview (persist tuỳ chọn để khôi phục phiên).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeamlessPreview {
    pub repeat: u32,          // N của NxN (>=1, mặc định 3)
    pub offset_half: bool,    // true => dịch (w/2, h/2) toroidal để lộ seam ở giữa
    pub show_seam_overlay: bool,
}
impl Default for SeamlessPreview {
    fn default() -> Self { Self { repeat: 3, offset_half: false, show_seam_overlay: false } }
}
```

Sơ đồ 3×3 (mỗi ô là **cùng một** tile A; seam nằm ở các đường kẻ giữa):

```
┌─────┬─────┬─────┐        offset_half = true:
│  A  │  A  │  A  │        seam gốc (mép) bị đẩy vào TÂM mỗi ô
├─────┼─────┼─────┤        → nhìn 1 ô đã đủ soi 2 seam (dọc & ngang)
│  A  │  A  │  A  │
├─────┼─────┼─────┤
│  A  │  A  │  A  │
└─────┴─────┴─────┘
```

**Rationale offset nửa-ô**: seam của texture tileable luôn nằm ở biên; sau `sample_wrapped(x + w/2, y + h/2)` biên chuyển vào giữa ô — chỉ cần render **một** ô đã thấy cả seam dọc lẫn ngang, tiết kiệm fill-rate và dễ nhận diện đứt gãy.

## 4.2 Phát hiện cạnh không khớp (ΔE_OK)

Một tile lát liền mạch khi **cột phải nối cột trái** (bản sao bên phải) và **hàng dưới nối hàng trên** liên tục. Đo bằng khoảng cách cảm quan OKLab (`00-foundation` §5.2) giữa cặp pixel sẽ nằm cạnh nhau sau khi lát, có tính alpha.

```rust
pub const SEAM_DELTA_E_THRESHOLD: f32 = 0.02; // OKLab; tunable qua settings
pub const SEAM_ALPHA_THRESHOLD:  i32 = 8;     // chênh alpha coi là đứt

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EdgeSeam { pub mean_delta_e: f32, pub max_delta_e: f32, pub worst_index: u32 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeamReport {
    pub horizontal: EdgeSeam, // right col vs left col
    pub vertical:   EdgeSeam, // bottom row vs top row
    pub max_delta_e: f32,
    pub seamless: bool,
    /// Chỉ số pixel dọc mỗi biên vượt ngưỡng — FE tô overlay đỏ (screen space qua Viewport).
    pub h_hotspots: Vec<u32>,
    pub v_hotspots: Vec<u32>,
}

#[inline] fn seam_delta(a: Rgba8, b: Rgba8) -> f32 {
    // Chênh alpha lớn => coi là seam mạnh (biên hard-edge sprite).
    if (a.a as i32 - b.a as i32).abs() >= SEAM_ALPHA_THRESHOLD { return f32::INFINITY; }
    if a.a == 0 && b.a == 0 { return 0.0; } // cùng trong suốt, bỏ qua
    a.to_oklab().distance(b.to_oklab())
}

/// So biên phải↔trái và dưới↔trên của MỘT vùng tile r trong source buffer.
pub fn seam_report(src: &PixelBuffer, r: Rect) -> SeamReport {
    let left = edge_left(src, r);   let right = edge_right(src, r);
    let top  = edge_top(src, r);    let bottom = edge_bottom(src, r);

    let scan = |a: &[Rgba8], b: &[Rgba8]| -> (EdgeSeam, Vec<u32>) {
        let mut sum = 0.0f32; let mut max = 0.0f32; let mut worst = 0u32; let mut hot = vec![];
        for i in 0..a.len() {
            let d = seam_delta(a[i], b[i]);
            let d = if d.is_infinite() { 1.0 } else { d }; // clamp ∞ để trung bình hữu hạn
            sum += d;
            if d > max { max = d; worst = i as u32; }
            if d > SEAM_DELTA_E_THRESHOLD { hot.push(i as u32); }
        }
        (EdgeSeam { mean_delta_e: sum / a.len().max(1) as f32, max_delta_e: max, worst_index: worst }, hot)
    };

    let (h, h_hot) = scan(&right, &left);   // pixel phải kề pixel trái của bản sao
    let (v, v_hot) = scan(&bottom, &top);   // pixel dưới kề pixel trên của bản sao
    let max_delta_e = h.max_delta_e.max(v.max_delta_e);
    SeamReport {
        seamless: max_delta_e <= SEAM_DELTA_E_THRESHOLD,
        max_delta_e, horizontal: h, vertical: v, h_hotspots: h_hot, v_hotspots: v_hot,
    }
}
```

Trade-off: so **cột↔cột / hàng↔hàng** đơn giản, O(w+h), đủ bắt seam thẳng phổ biến. Nó **không** bắt được sai lệch cấu trúc bên trong (pattern lệch pha) — với các trường hợp đó dùng thêm cross-correlation (hoãn, chỉ thêm khi có nhu cầu). `f32::INFINITY` cho chênh alpha đảm bảo sprite có nền trong suốt luôn báo "không seamless" đúng kỳ vọng.

---

# 5. Auto Slice / Sprite Sheet

## 5.1 Chế độ slice

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "kebab-case")]
pub enum SliceParams {
    /// Cắt theo lưới đều (Manual Slice dạng grid).
    Grid { grid: GridSpec },
    /// Phát hiện vùng đặc (connected components trên alpha) rồi bounding-box từng sprite.
    TransparentArea(AutoSliceParams),
    /// Danh sách rect do người dùng vẽ tay.
    Manual { rects: Vec<Rect> },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoSliceParams {
    /// Pixel coi là "đặc" khi alpha >= alpha_threshold.
    #[serde(default = "default_alpha")] pub alpha_threshold: u8, // mặc định 8
    /// 4 hoặc 8 connectivity.
    #[serde(default = "default_conn")]  pub connectivity: u8,    // 4 | 8
    /// Bỏ component nhỏ hơn (chống noise).
    #[serde(default = "default_minarea")] pub min_area: u32,     // px, mặc định 1
    /// Nở box thêm `padding` px trước khi gộp box chồng lấn (0 = không gộp).
    #[serde(default)] pub merge_padding: u32,
    /// Dung sai băng-hàng khi sort reading order.
    #[serde(default = "default_rowtol")] pub row_tolerance: u32, // mặc định 4
}
fn default_alpha() -> u8 { 8 } fn default_conn() -> u8 { 8 }
fn default_minarea() -> u32 { 1 } fn default_rowtol() -> u32 { 4 }
```

```ts
export type SliceParams =
  | { mode: 'grid'; grid: GridSpec }
  | { mode: 'transparent-area'; alphaThreshold: number; connectivity: 4 | 8;
      minArea: number; mergePadding: number; rowTolerance: number }
  | { mode: 'manual'; rects: Rect[] };

export interface SpriteRegion { index: number; bounds: Rect; area: number }
```

## 5.2 Connected-components trên kênh alpha (union-find một lượt)

Detect Transparent Area = tìm các cụm pixel đặc liền nhau. Dùng **union-find** một lượt (line-based) — O(N·α) và dễ song song hoá theo dải sau này (rayon).

```
FUNCTION connected_components(buf, params) -> Vec<Rect>:
    W, H = buf.width, buf.height
    # 1) mask nhị phân: solid nếu alpha >= threshold
    solid[y][x] = (buf.get(x,y).a >= params.alpha_threshold)

    # 2) union-find trên nhãn tạm
    uf = UnionFind(capacity = W*H / 2)     # cấp phát lười
    label = array[W*H] init 0              # 0 = chưa gán
    next  = 1
    neighbors = (params.connectivity == 8)
                ? [(-1,0), (0,-1), (-1,-1), (1,-1)]   # W, N, NW, NE (đã duyệt trước)
                : [(-1,0), (0,-1)]                    # W, N

    FOR y in 0..H:
      FOR x in 0..W:
        IF NOT solid[y][x]: CONTINUE
        found = []
        FOR (dx,dy) in neighbors:
          nx, ny = x+dx, y+dy
          IF in_bounds(nx,ny) AND solid[ny][nx] AND label[ny*W+nx] != 0:
            found.push(label[ny*W+nx])
        IF found.empty():
          label[y*W+x] = next; uf.make_set(next); next += 1
        ELSE:
          m = min(found)
          label[y*W+x] = m
          FOR l in found: uf.union(m, l)     # nối các nhãn kề nhau

    # 3) gộp nhãn về root, tích luỹ bounding box + area
    boxes = HashMap<root, {minx,miny,maxx,maxy,area}>
    FOR y in 0..H: FOR x in 0..W:
      IF label[y*W+x] == 0: CONTINUE
      r = uf.find(label[y*W+x])
      b = boxes.entry(r).or_default()
      b.minx=min(b.minx,x); b.maxx=max(b.maxx,x)
      b.miny=min(b.miny,y); b.maxy=max(b.maxy,y)
      b.area += 1

    # 4) đổi sang Rect + lọc min_area
    result = []
    FOR b in boxes.values():
      IF b.area >= params.min_area:
        result.push(Rect{ x:b.minx, y:b.miny, w:b.maxx-b.minx+1, h:b.maxy-b.miny+1 })
    RETURN result
```

`connectivity=8` gom các sprite dính chéo thành một; `4` tách chúng. Mặc định `8` khớp trực giác "một nhân vật là một sprite".

## 5.3 Detect Bounding Box + gộp + gom nhóm (reading order)

```
FUNCTION auto_slice(buf, params) -> Vec<Rect>:
    boxes = connected_components(buf, params)

    # (tuỳ chọn) gộp các box chồng lấn sau khi nở merge_padding
    IF params.merge_padding > 0:
        boxes = merge_overlapping(boxes, params.merge_padding)

    # sort READING ORDER: theo băng-hàng (row band) rồi trái→phải
    RETURN sort_reading_order(boxes, params.row_tolerance)

FUNCTION merge_overlapping(boxes, pad) -> Vec<Rect>:
    # union-find trên các box: hai box union nếu (box nở pad) giao nhau
    uf = UnionFind(len(boxes))
    FOR i,j in pairs(boxes):
        IF inflate(boxes[i], pad).intersects(inflate(boxes[j], pad)):
            uf.union(i, j)
    groups = group_by_root(uf)
    RETURN [ bounding_union(g) for g in groups ]   # box bao trọn mỗi nhóm

FUNCTION sort_reading_order(boxes, row_tol) -> Vec<Rect>:
    boxes.sort_by(|a,b| a.y.cmp(b.y))              # sơ bộ theo y
    bands = []                                     # mỗi band: {y_ref, items}
    FOR b in boxes:
        band = bands.find(|bd| abs(bd.y_ref - b.y) <= row_tol)
        IF band: band.items.push(b)
        ELSE: bands.push({ y_ref: b.y, items: [b] })
    FOR band in bands: band.items.sort_by(|a,b| a.x.cmp(b.x))  # trái→phải
    RETURN bands.flat_map(|bd| bd.items)           # trên→dưới, trái→phải
```

`row_tolerance` xử lý sprite trong cùng hàng nhưng lệch y vài px (nhân vật cao/thấp khác nhau) — vẫn coi cùng band. Đây là index gán cho tile theo thứ tự đọc, ổn định để user tham chiếu.

## 5.4 Manual Slice

`SliceParams::Manual { rects }` hoặc `SliceParams::Grid { grid }`. Manual bỏ qua toàn bộ CC; chỉ validate `rects` nằm trong `[0,W)×[0,H)` và diện tích > 0, rồi đưa thẳng vào pipeline dedup/pack như auto. FE vẽ rect bằng Selection tool (`00-foundation` §5.7) và gửi qua IPC.

## 5.5 Dedup tile bằng hash

Nhiều ô/sprite trùng nội dung (tile lặp) → gộp về một để tiết kiệm atlas & metadata.

```rust
/// Hash nội dung 64-bit (FNV-1a) trên RGBA thô của một vùng, đọc theo R0.
pub fn content_hash(src: &PixelBuffer, r: Rect) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for y in 0..r.h { for x in 0..r.w {
        let c = src.get(r.x as u32 + x, r.y as u32 + y);
        for byte in [c.r, c.g, c.b, c.a] {
            h ^= byte as u64; h = h.wrapping_mul(0x100000001b3);
        }
    }}
    h
}

/// Hash bất biến với dihedral (8 orientation: 4 rotate × flip_h). Trả (hash_min, transform
/// biến canonical -> orientation gốc) để tile trùng-qua-lật-xoay dedup về 1 + tham chiếu transform.
pub fn canonical_dihedral_hash(src: &PixelBuffer, r: Rect) -> (u64, TileTransform) {
    let mut best = u64::MAX; let mut best_t = TileTransform::default();
    for &flip_h in &[false, true] {
      for &rot in &[Rotation::R0, Rotation::R90, Rotation::R180, Rotation::R270] {
        let t = TileTransform { flip_h, flip_v: false, rotate: rot };
        let h = hash_transformed(src, r, &t);
        if h < best { best = h; best_t = t; }
      }
    }
    (best, best_t)
}
```

```
FUNCTION dedup(src, regions, allow_dihedral) -> (unique: Vec<Rect>, remap: Vec<TileRef>):
    table = HashMap<u64, unique_index>
    unique = []; remap = []
    FOR reg in regions:
        (key, t) = allow_dihedral ? canonical_dihedral_hash(src, reg)
                                   : (content_hash(src, reg), TileTransform::R0)
        IF key in table:
            u = table[key]
            remap.push(TileRef{ unique: u, transform: relative_transform(unique[u], reg, t) })
        ELSE:
            u = unique.len(); table[key] = u
            unique.push(reg); remap.push(TileRef{ unique: u, transform: TileTransform::R0 })
    RETURN (unique, remap)
```

Trade-off: `content_hash` chặt (chỉ dedup bản y hệt) — nhanh, an toàn. `canonical_dihedral_hash` dedup mạnh hơn (tile là bản lật/xoay của nhau) và điền `TileTransform` cho ô lặp, giảm số tile atlas rõ rệt cho terrain — nhưng đắt 8× hash. Mặc định tắt dihedral cho sprite (giữ đúng hướng animation), bật cho terrain/tileset.

## 5.6 Atlas packing

Gói các `unique` region rời thành một atlas grid-packed. Dùng **shelf packing** (deterministic, đủ tốt cho tile đồng kích thước) với tuỳ chọn `extrude`/`padding` chống color-bleed khi engine dùng linear filter.

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackParams {
    pub max_width: u32,     // <= MAX_ATLAS_DIM
    #[serde(default)] pub padding: u32,   // gap trong suốt giữa tile
    #[serde(default)] pub extrude: u32,   // nhân đôi pixel biên ra ngoài (bleed guard)
    #[serde(default)] pub power_of_two: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpritePlacement { pub source_index: u32, pub dest: Rect }

pub struct AtlasResult { pub atlas: PixelBuffer, pub placements: Vec<SpritePlacement> }
```

```
FUNCTION pack_shelf(sizes: Vec<(w,h)>, p: PackParams) -> (placements, atlas_w, atlas_h):
    # sort giảm dần theo chiều cao để shelf gọn (giữ index gốc)
    order = argsort(sizes, key = -h)
    x = 0; shelf_y = 0; shelf_h = 0; atlas_w = 0
    placements = array(len(sizes))
    step = |d| d + 2*p.extrude + p.padding
    FOR i in order:
        (w,h) = sizes[i]
        IF x + step(w) > p.max_width:          # xuống shelf mới
            shelf_y += shelf_h; x = 0; shelf_h = 0
        placements[i] = Rect{ x: x + p.extrude, y: shelf_y + p.extrude, w, h }
        x += step(w); shelf_h = max(shelf_h, step(h)); atlas_w = max(atlas_w, x)
    atlas_h = shelf_y + shelf_h
    IF p.power_of_two: atlas_w = next_pow2(atlas_w); atlas_h = next_pow2(atlas_h)
    RETURN (placements, atlas_w, atlas_h)

FUNCTION build_atlas(src, unique_rects, p) -> AtlasResult:
    sizes = [ (r.w, r.h) for r in unique_rects ]
    (placements, aw, ah) = pack_shelf(sizes, p)
    ASSERT aw <= MAX_ATLAS_DIM && ah <= MAX_ATLAS_DIM   # else PfError::Limit(...)
    atlas = PixelBuffer::new(aw, ah)                    # toàn transparent
    FOR i, dst in placements:
        blit(src, unique_rects[i], atlas, dst.x, dst.y)
        IF p.extrude > 0: extrude_border(atlas, dst, p.extrude)  # copy biên ra ngoài
    RETURN AtlasResult{ atlas, placements: [SpritePlacement{i, dst}] }
```

Trade-off: shelf O(n log n), lãng phí đôi chút nếu kích thước lệch nhau — chấp nhận được vì tile thường đồng cỡ. Với sprite kích thước rất khác nhau, nâng cấp **MaxRects (BSSF)** cho lấp đầy tốt hơn; hoãn tới khi cần. `extrude` nhân đôi pixel biên (không dùng padding trong suốt cho tile lát liền) để chống viền đen khi engine bật bilinear/mipmap.

---

# 6. Tile tools & tích hợp Command

Mọi tool đi qua Command Pattern (`00-foundation` §5.11), round-trip bit-perfect (INV-CMD-1). Phân biệt **metadata-only** (rẻ, không chạm pixel) và **pixel-affecting** (phát thêm `DrawPixels` trên source Layer). Mở rộng `CommandRecord` cho miền tileset (foundation cho phép: enum core `"… mở rộng khi thêm tool"`).

## 6.1 Bảng tác động

| Tool | Loại | Metadata effect | Pixel effect | CommandRecord phát ra |
|------|------|-----------------|--------------|-----------------------|
| **Rename** | meta | `Tile.name` ← new | — | `RenameTile` |
| **Flip** | meta | `Tile.transform.flip_h/flip_v` toggle | — (bake ở export) | `SetTileTransform` |
| **Rotate** | meta | `Tile.transform.rotate` += 90° CW | — | `SetTileTransform` |
| **Delete** | tuỳ | gỡ `Tile` khỏi `tiles[]` + `by_cell` | tuỳ chế độ: clear ô về transparent | `RemoveTile` (+ `DrawPixels` nếu clear pixel) |
| **Duplicate** | pixel | thêm `Tile` mới (TileId mới) ở ô đích | copy pixel vùng nguồn → ô đích trên source Layer | `AddTile` + `DrawPixels` |
| **Move** | pixel | cập nhật `(col,row)` của Tile | di chuyển pixel nguồn→đích (nguồn về transparent) | `MoveTile` + `DrawPixels` |

Rationale tách hai loại: Flip/Rotate/Rename **không đổi pixel** (chỉ transform tham chiếu) ⇒ Undo cực rẻ và không đụng buffer. Duplicate/Move/Delete-with-clear **đổi pixel source** ⇒ tái dùng đúng cơ chế `PixelPatch` delta của foundation (chỉ lưu pixel thay đổi, không snapshot cả tile).

## 6.2 Mở rộng `CommandRecord`

```rust
// Bổ sung biến thể vào enum CommandRecord của 00-foundation §5.11.
// Vẫn adjacently tagged: #[serde(tag="type", content="data", rename_all="kebab-case")]
    AddTileset      { tileset: Tileset },
    RemoveTileset   { tileset: Tileset },                                   // lưu full để undo
    SetGrid         { tileset_id: TilesetId, before: GridSnapshot, after: GridSnapshot },
    AddTile         { tileset_id: TilesetId, tile: Tile, at: usize },
    RemoveTile      { tileset_id: TilesetId, tile: Tile, at: usize },
    RenameTile      { tileset_id: TilesetId, id: TileId, before: Option<String>, after: Option<String> },
    SetTileTransform{ tileset_id: TilesetId, id: TileId, before: TileTransform, after: TileTransform },
    MoveTile        { tileset_id: TilesetId, id: TileId, before: [u32;2], after: [u32;2] },
    // Terrain (§7):
    SetTerrainAssignment { set_id: TerrainSetId, tile_id: TileId,
                           before: Option<u8>, after: Option<u8> },
```

```rust
/// Snapshot grid + danh sách tile để undo được re-grid (structural).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GridSnapshot { pub grid: GridSpec, pub tiles: Vec<Tile> }
```

```ts
export type TilesetCommand =
  | { type: 'add-tileset'; data: { tileset: Tileset } }
  | { type: 'remove-tileset'; data: { tileset: Tileset } }
  | { type: 'set-grid'; data: { tilesetId: TilesetId; before: GridSnapshot; after: GridSnapshot } }
  | { type: 'add-tile'; data: { tilesetId: TilesetId; tile: Tile; at: number } }
  | { type: 'remove-tile'; data: { tilesetId: TilesetId; tile: Tile; at: number } }
  | { type: 'rename-tile'; data: { tilesetId: TilesetId; id: TileId; before: string | null; after: string | null } }
  | { type: 'set-tile-transform'; data: { tilesetId: TilesetId; id: TileId; before: TileTransform; after: TileTransform } }
  | { type: 'move-tile'; data: { tilesetId: TilesetId; id: TileId; before: [number, number]; after: [number, number] } }
  | { type: 'set-terrain-assignment'; data: { setId: TerrainSetId; tileId: TileId; before: number | null; after: number | null } };
```

Pixel-affecting tool phát **hai** command atomically (bọc trong 1 composite/transaction ở `03-undo-history`): meta command + `DrawPixels(PixelPatch)` — để một lần Undo hoàn tác trọn thao tác.

**Flip/Rotate compose** (transform mới = transform cũ ∘ thao tác):

```rust
pub fn apply_rotate_cw(t: &mut TileTransform) {
    t.rotate = match t.rotate {
        Rotation::R0 => Rotation::R90, Rotation::R90 => Rotation::R180,
        Rotation::R180 => Rotation::R270, Rotation::R270 => Rotation::R0,
    };
}
pub fn apply_flip_h(t: &mut TileTransform) { t.flip_h = !t.flip_h; }
```

---

# 7. Terrain Generator / Autotile

Terrain Generator là **plugin** (INV-ARCH-3): nó tạo/gán tile qua cùng `Tile`/`Command`/`IdAllocator`, không sửa core struct. §7 định nghĩa **contract dữ liệu** và **thuật toán** terrain.

## 7.1 Khái niệm & mapping Godot

| Thuật ngữ | Định nghĩa | Số tile |
|-----------|-----------|---------|
| **Wang edge tiles** | Mỗi CẠNH mang 1 màu terrain; ghép khi cạnh chung cùng màu. Nhị phân (2 màu) trên 4 cạnh ⇒ dùng mask **4-bit cardinal**. | 16 |
| **Wang corner tiles** | Mỗi GÓC mang 1 màu; nhị phân trên 4 góc ⇒ mask **4-bit corner (2×2)**. | 16 |
| **Blob tiles** | 8 neighbor (side+corner) với luật "corner chỉ tính khi 2 side kề cùng set" ⇒ **8-bit** rút gọn. | 47 (48 biến thể) |

Ánh xạ sang **Godot 4 TileSet terrain modes**:

| Godot mode | Enum doc này | Bit dùng | LUT |
|------------|--------------|----------|-----|
| `TERRAIN_MODE_MATCH_SIDES` (3×3 minimal) | `TerrainMode::Cardinal4` | N,E,S,W | 16-entry (§7.5) |
| `TERRAIN_MODE_MATCH_CORNERS` (2×2) | `TerrainMode::Corner2x2` | TL,TR,BR,BL | 16-entry (§7.6) |
| `TERRAIN_MODE_MATCH_CORNERS_AND_SIDES` (3×3 full) | `TerrainMode::Blob8` | 8 neighbor | 47-entry (§7.4) |

## 7.2 Quy ước bitmask neighbor

Trục y-down (INV-COORD-1). Bit đánh **thuận kim đồng hồ từ N**, cardinals và corners xen kẽ:

```
        N=bit0
  NW=bit7  ┌───┐  NE=bit1
   W=bit6  │ C │  E=bit2
  SW=bit5  └───┘  SE=bit3
        S=bit4
```

```rust
pub const N:  u8 = 1 << 0;  pub const NE: u8 = 1 << 1;
pub const E:  u8 = 1 << 2;  pub const SE: u8 = 1 << 3;
pub const S:  u8 = 1 << 4;  pub const SW: u8 = 1 << 5;
pub const W:  u8 = 1 << 6;  pub const NW: u8 = 1 << 7;

pub const MASK_CARDINAL: u8 = N | E | S | W;  // 0b0101_0101

/// (dx,dy) theo từng bit — dùng để duyệt neighbor.
pub const NEIGHBOR_OFFSETS: [(u8, i32, i32); 8] = [
    (N,0,-1),(NE,1,-1),(E,1,0),(SE,1,1),(S,0,1),(SW,-1,1),(W,-1,0),(NW,-1,-1),
];
```

## 7.3 Luật rút gọn Blob (256 → 47)

Corner chỉ có nghĩa khi **cả hai side kề** cùng set (nếu không, hình học corner không tồn tại):

```rust
/// Xoá corner bit không hợp lệ. Idempotent.
pub fn reduce_blob_mask(mut m: u8) -> u8 {
    if m & (N | E) != (N | E) { m &= !NE; }
    if m & (E | S) != (E | S) { m &= !SE; }
    if m & (S | W) != (S | W) { m &= !SW; }
    if m & (W | N) != (W | N) { m &= !NW; }
    m
}
```

## 7.4 Sinh LUT Blob (deterministic)

Thay vì gõ tay 47 dòng (dễ sai), **sinh** LUT bằng liệt kê 256 mask → rút gọn → tập canonical sắp xếp:

```rust
pub const NUM_BLOB_TILES: usize = 47; // = số reduced-mask phân biệt (blob47)

/// (raw_to_index[256], index_to_mask[47]).
pub fn build_blob_lut() -> ([u8; 256], Vec<u8>) {
    use std::collections::BTreeSet;
    let mut canon = BTreeSet::new();
    for m in 0u16..=255 { canon.insert(reduce_blob_mask(m as u8)); }
    let index_to_mask: Vec<u8> = canon.into_iter().collect(); // sorted => index ổn định
    debug_assert_eq!(index_to_mask.len(), NUM_BLOB_TILES);
    let mut raw_to_index = [0u8; 256];
    for m in 0u16..=255 {
        let r = reduce_blob_mask(m as u8);
        raw_to_index[m as usize] = index_to_mask.binary_search(&r).unwrap() as u8;
    }
    (raw_to_index, index_to_mask)
}
```

`index_to_mask` chính là **bảng bitmask → tile** cho blob (47 phần tử canonical). Vài mốc: `0x00`→isolated, `0xFF`→center (bao trọn), `MASK_CARDINAL & ...` cho các cạnh/góc. Một số công cụ dùng 48 (thêm 1 biến thể "full" phụ) hoặc 54 (thêm inner-corner) — ta chốt **47** làm chuẩn tối thiểu, plugin có thể khai báo nhiều tile hơn và tự map.

## 7.5 Bảng LUT Cardinal 4-bit (16 tile) — tường minh

Mask chỉ dùng `N,E,S,W`. Chuẩn hoá về chỉ số 0..15 bằng nén 4 bit cardinal:

```rust
/// Nén mask cardinal (bit N,E,S,W rải trong u8) về 0..15: [W S E N].
#[inline] pub fn pack_cardinal(m: u8) -> u8 {
    (m & N != 0) as u8 | (((m & E != 0) as u8) << 1)
    | (((m & S != 0) as u8) << 2) | (((m & W != 0) as u8) << 3)
}
```

| Index | N | E | S | W | Hình dạng tile (cạnh MỞ = nối ra) |
|:----:|:-:|:-:|:-:|:-:|-----------------------------------|
| 0  | · | · | · | · | isolated (chấm đơn) |
| 1  | ● | · | · | · | đầu mút, nối lên (N) |
| 2  | · | ● | · | · | đầu mút, nối phải (E) |
| 3  | ● | ● | · | · | góc ┗ (N+E) |
| 4  | · | · | ● | · | đầu mút, nối xuống (S) |
| 5  | ● | · | ● | · | dọc │ (N+S) |
| 6  | · | ● | ● | · | góc ┏ (E+S) |
| 7  | ● | ● | ● | · | chữ T, hở trái ┣ |
| 8  | · | · | · | ● | đầu mút, nối trái (W) |
| 9  | ● | · | · | ● | góc ┛ (N+W) |
| 10 | · | ● | · | ● | ngang ─ (E+W) |
| 11 | ● | ● | · | ● | chữ T, hở dưới ┻ |
| 12 | · | · | ● | ● | góc ┓ (S+W) |
| 13 | ● | · | ● | ● | chữ T, hở phải ┫ |
| 14 | · | ● | ● | ● | chữ T, hở trên ┳ |
| 15 | ● | ● | ● | ● | ngã tư ╋ |

## 7.6 Bảng LUT Corner 2×2 (16 tile) — tường minh

Mask 4 góc `TL,TR,BR,BL` (mỗi góc = terrain đích có mặt tại góc đó). Chuẩn Godot "Match Corners".

```rust
pub const C_TL: u8 = 1 << 0; pub const C_TR: u8 = 1 << 1;
pub const C_BR: u8 = 1 << 2; pub const C_BL: u8 = 1 << 3;
```

| Index | TL | TR | BR | BL | Ý nghĩa |
|:----:|:--:|:--:|:--:|:--:|---------|
| 0  | · | · | · | · | rỗng (toàn nền) |
| 1  | ● | · | · | · | 1 góc trên-trái |
| 3  | ● | ● | · | · | cạnh trên |
| 5  | ● | · | ● | · | chéo TL+BR |
| 7  | ● | ● | ● | · | thiếu góc BL |
| 15 | ● | ● | ● | ● | đầy (toàn terrain) |

(16 tổ hợp; bảng trên trích các mốc — LUT đầy đủ = identity 0..15 vì 4 góc độc lập, không có luật rút gọn như blob.)

## 7.7 Kiểu dữ liệu Terrain

Terrain persist dạng **additive field** `terrainSets: Vec<TerrainSet>` (default `[]`) trong `ProjectFile`, hoặc plugin-namespaced sidecar cho INV-ARCH-3 chặt. TileId assignment trỏ tile trong `Tileset`.

```rust
pub enum TerrainMarker {}      pub enum TerrainSetMarker {}
pub type TerrainId    = Id<TerrainMarker>;
pub type TerrainSetId = Id<TerrainSetMarker>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TerrainMode { Cardinal4, Corner2x2, Blob8 }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Terrain { pub id: TerrainId, pub name: String, pub color: Rgba8 } // color chỉ để UI

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerrainSet {
    pub id: TerrainSetId,
    pub name: String,
    pub tileset_id: TilesetId,
    pub mode: TerrainMode,
    pub terrains: Vec<Terrain>,
    /// Gán: với terrain nào + mask (peering bits) nào thì dùng tile nào.
    pub assignments: Vec<TerrainAssignment>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerrainAssignment {
    pub terrain_id: TerrainId,
    pub mask: u8,       // Cardinal4/Corner2x2: 0..15; Blob8: reduced mask (0..=255)
    pub tile_id: TileId,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OutOfBoundsPolicy { Same, Different, Wrap } // neighbor ngoài map coi như: cùng / khác / bao vòng
```

```ts
export type TerrainMode = 'cardinal4' | 'corner2x2' | 'blob8';
export type OutOfBoundsPolicy = 'same' | 'different' | 'wrap';
export interface Terrain { id: TerrainId; name: string; color: Rgba8 }
export interface TerrainAssignment { terrainId: TerrainId; mask: number; tileId: TileId }
export interface TerrainSet {
  id: TerrainSetId; name: string; tilesetId: TilesetId; mode: TerrainMode;
  terrains: Terrain[]; assignments: TerrainAssignment[];
}
```

## 7.8 Thuật toán autotile (map → tile per-cell)

Đầu vào: lưới terrain do người dùng "sơn" (`cell[y][x] = TerrainId | none`). Đầu ra: TileId cho mỗi ô.

```
FUNCTION autotile(map: Grid<Option<TerrainId>>, set: TerrainSet, oob: OutOfBoundsPolicy)
        -> Grid<Option<TileId>>:
    (raw_to_index, _) = build_blob_lut()       # chỉ dùng khi Blob8
    lut = index_assignment_table(set)          # (terrain_id, canonical_index) -> TileId

    out = Grid::filled(none)
    FOR (x,y) in map.cells():
        t = map[y][x]
        IF t == none: CONTINUE

        mask = 0
        bits = (set.mode == Corner2x2) ? CORNER_OFFSETS : NEIGHBOR_OFFSETS
        FOR (bit, dx, dy) in bits:
            (nx, ny) = neighbor(x, y, dx, dy, map, oob)
            IF matches_terrain(map, nx, ny, t, oob):   # cùng terrain (hoặc peering-compatible)
                mask |= bit

        canonical = MATCH set.mode:
            Cardinal4  => pack_cardinal(mask & MASK_CARDINAL)   # 0..15
            Corner2x2  => mask                                  # 0..15 (đã là corner bits)
            Blob8      => raw_to_index[reduce_blob_mask(mask)]  # 0..46

        out[y][x] = lut.get((t, canonical))     # none => tile thiếu, FE cảnh báo
    RETURN out

FUNCTION matches_terrain(map, nx, ny, t, oob):
    IF in_bounds(nx, ny): RETURN map[ny][nx] == t
    MATCH oob:
        Same => true          # coi biên map như cùng terrain (liền mép)
        Different => false     # biên là "khác" (vẽ viền quanh map)
        Wrap => RETURN map[wrap(ny)][wrap(nx)] == t
```

`index_assignment_table` xây từ `set.assignments` (map `(terrain_id, mask) → tile_id`). Với Corner2x2, `CORNER_OFFSETS` lấy 4 góc (mỗi góc quyết định bởi ô chéo + 2 ô cạnh — Godot dùng peering theo góc; ở mô hình nhị phân đơn giản: góc set nếu ô chéo tương ứng cùng terrain).

**Terrain Generator (plugin)** dùng chính pipeline này: nhận map (paint), gọi `autotile`, rồi phát `CommandRecord` để đặt tile — tự động vào Undo history (INV-ARCH-3, `03-undo-history`).

Invariants:
- **INV-TERRAIN-1**: `assignments` không được có hai bản ghi cùng `(terrain_id, mask)` khác `tile_id` (nhập nhằng) → `PfError::Tileset`.
- **INV-TERRAIN-2**: `mask` phải nằm trong miền hợp lệ của `mode` (Cardinal4/Corner2x2: 0..=15; Blob8: là reduced-mask, `reduce_blob_mask(mask)==mask`).
- **INV-TERRAIN-3**: mọi `tile_id`/`terrain_id` trong `assignments` phải tồn tại (validate như `00-foundation` §9.3 dangling-ref).

---

# 8. JSON Schema metadata cho tile/tileset (export)

Đây là **metadata sidecar để export** (`tileset.json` cho Godot/Unity, tiêu thụ bởi `06-export`), **tách khỏi** `project.json` (persist model). Nó chứa dữ liệu "đóng băng" cho engine đích: dimensions, grid, danh sách tile với `id/name/flags/terrain bits/collision`.

## 8.1 Kiểu Rust/TS

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TilesetMetadata {
    pub format_version: u32,          // = 1
    pub image: ImageRef,              // atlas PNG đã export (grid-packed)
    pub grid: GridSpec,               // origin/spacing của atlas export (thường 0)
    pub columns: u32,
    pub rows: u32,
    pub tile_count: u32,
    pub tiles: Vec<TileMeta>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub terrains: Vec<TerrainMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageRef { pub path: String, pub width: u32, pub height: u32 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileMeta {
    pub id: u32,                      // TileId.raw ổn định
    #[serde(skip_serializing_if = "Option::is_none")] pub name: Option<String>,
    pub col: u32, pub row: u32,
    pub x: u32, pub y: u32,           // toạ độ pixel trong atlas (grid-packed)
    #[serde(default)] pub flip_h: bool,
    #[serde(default)] pub flip_v: bool,
    #[serde(default)] pub rotate: Rotation,     // r0|r90|r180|r270
    #[serde(default)] pub flags: u32,           // bit-flags người dùng (walkable, ...)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terrain: Option<TerrainBits>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collision: Option<Collision>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub properties: std::collections::BTreeMap<String, serde_json::Value>, // namespaced plugin data
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerrainBits { pub set: String, pub terrain: String, pub mask: u8 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerrainMeta { pub name: String, pub mode: TerrainMode, pub terrains: Vec<String> }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collision { pub shapes: Vec<CollisionShape> }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum CollisionShape {
    Rect { x: f32, y: f32, w: f32, h: f32 },          // local tile-space, y-down
    Polygon { points: Vec<[f32; 2]> },                // >=3 điểm, CW
}
```

```ts
export interface TilesetMetadata {
  formatVersion: number;
  image: { path: string; width: number; height: number };
  grid: GridSpec;
  columns: number; rows: number; tileCount: number;
  tiles: TileMeta[];
  terrains?: { name: string; mode: TerrainMode; terrains: string[] }[];
}
export interface TileMeta {
  id: number; name?: string; col: number; row: number; x: number; y: number;
  flipH?: boolean; flipV?: boolean; rotate?: Rotation;
  flags?: number;
  terrain?: { set: string; terrain: string; mask: number };
  collision?: { shapes: CollisionShape[] };
  properties?: Record<string, unknown>;
}
export type CollisionShape =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'polygon'; points: [number, number][] };
```

## 8.2 JSON Schema (draft 2020-12)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://pixelforge.app/schema/tileset-metadata-1.json",
  "title": "PixelForgeTilesetMetadata",
  "type": "object",
  "required": ["formatVersion", "image", "grid", "columns", "rows", "tileCount", "tiles"],
  "additionalProperties": false,
  "properties": {
    "formatVersion": { "type": "integer", "const": 1 },
    "image": {
      "type": "object",
      "required": ["path", "width", "height"],
      "additionalProperties": false,
      "properties": {
        "path":   { "type": "string" },
        "width":  { "type": "integer", "minimum": 1, "maximum": 4096 },
        "height": { "type": "integer", "minimum": 1, "maximum": 4096 }
      }
    },
    "grid": { "$ref": "#/$defs/grid" },
    "columns":   { "type": "integer", "minimum": 0 },
    "rows":      { "type": "integer", "minimum": 0 },
    "tileCount": { "type": "integer", "minimum": 0, "maximum": 65536 },
    "tiles": {
      "type": "array", "maxItems": 65536,
      "items": {
        "type": "object",
        "required": ["id", "col", "row", "x", "y"],
        "additionalProperties": false,
        "properties": {
          "id":    { "type": "integer", "minimum": 1 },
          "name":  { "type": ["string", "null"] },
          "col":   { "type": "integer", "minimum": 0 },
          "row":   { "type": "integer", "minimum": 0 },
          "x":     { "type": "integer", "minimum": 0 },
          "y":     { "type": "integer", "minimum": 0 },
          "flipH": { "type": "boolean" },
          "flipV": { "type": "boolean" },
          "rotate":{ "enum": ["r0", "r90", "r180", "r270"] },
          "flags": { "type": "integer", "minimum": 0 },
          "terrain": {
            "type": "object",
            "required": ["set", "terrain", "mask"],
            "additionalProperties": false,
            "properties": {
              "set":     { "type": "string" },
              "terrain": { "type": "string" },
              "mask":    { "type": "integer", "minimum": 0, "maximum": 255 }
            }
          },
          "collision": {
            "type": "object",
            "required": ["shapes"],
            "additionalProperties": false,
            "properties": {
              "shapes": {
                "type": "array",
                "items": {
                  "oneOf": [
                    { "type": "object", "required": ["kind","x","y","w","h"],
                      "additionalProperties": false,
                      "properties": {
                        "kind": { "const": "rect" },
                        "x": { "type": "number" }, "y": { "type": "number" },
                        "w": { "type": "number", "minimum": 0 },
                        "h": { "type": "number", "minimum": 0 } } },
                    { "type": "object", "required": ["kind","points"],
                      "additionalProperties": false,
                      "properties": {
                        "kind": { "const": "polygon" },
                        "points": { "type": "array", "minItems": 3,
                          "items": { "type": "array", "minItems": 2, "maxItems": 2,
                                     "items": { "type": "number" } } } } }
                  ]
                }
              }
            }
          },
          "properties": { "type": "object" }
        }
      }
    },
    "terrains": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["name", "mode", "terrains"],
        "additionalProperties": false,
        "properties": {
          "name": { "type": "string" },
          "mode": { "enum": ["cardinal4", "corner2x2", "blob8"] },
          "terrains": { "type": "array", "items": { "type": "string" } }
        }
      }
    }
  },
  "$defs": {
    "grid": {
      "type": "object",
      "required": ["tileWidth", "tileHeight", "originX", "originY", "spacingX", "spacingY"],
      "additionalProperties": false,
      "properties": {
        "tileWidth":  { "type": "integer", "minimum": 1, "maximum": 1024 },
        "tileHeight": { "type": "integer", "minimum": 1, "maximum": 1024 },
        "originX":    { "type": "integer", "minimum": 0 },
        "originY":    { "type": "integer", "minimum": 0 },
        "spacingX":   { "type": "integer", "minimum": 0 },
        "spacingY":   { "type": "integer", "minimum": 0 }
      }
    }
  }
}
```

## 8.3 Ví dụ

```json
{
  "formatVersion": 1,
  "image": { "path": "tileset.png", "width": 96, "height": 32 },
  "grid": { "tileWidth": 32, "tileHeight": 32, "originX": 0, "originY": 0, "spacingX": 0, "spacingY": 0 },
  "columns": 3, "rows": 1, "tileCount": 3,
  "tiles": [
    { "id": 12, "name": "grass_full", "col": 0, "row": 0, "x": 0,  "y": 0,
      "flags": 1,
      "terrain": { "set": "ground", "terrain": "grass", "mask": 255 } },
    { "id": 13, "name": "grass_edge_n", "col": 1, "row": 0, "x": 32, "y": 0,
      "terrain": { "set": "ground", "terrain": "grass", "mask": 20 } },
    { "id": 14, "name": "water", "col": 2, "row": 0, "x": 64, "y": 0,
      "flags": 2,
      "collision": { "shapes": [ { "kind": "rect", "x": 0, "y": 0, "w": 32, "h": 32 } ] } }
  ],
  "terrains": [
    { "name": "ground", "mode": "blob8", "terrains": ["grass", "water"] }
  ]
}
```

Toạ độ collision là **tile-local, y-down** (INV-COORD-1); lật trục sang Godot (y-up) **chỉ** thực hiện ở `06-export`, không rò rỉ vào metadata này.

---

# 9. IPC command surface (chốt chi tiết ở `08-ipc-contract`)

Mọi command trả `Result<T, PfError>` (serialize thành `ErrorDto`, `00-foundation` §8). Pixel data không đi JSON — atlas kết quả trả qua binary channel (`00-foundation` §8.3); command trả `PixelBufferHeader` + placement JSON.

| Command | Args | Trả về | Ghi chú |
|---------|------|--------|---------|
| `tileset_create` | `{ sourceLayerId, grid: GridSpec }` | `Tileset` | slice grid ban đầu |
| `tileset_set_grid` | `{ tilesetId, grid: GridSpec }` | `Tileset` | phát `SetGrid` |
| `tileset_tile_tool` | `{ tilesetId, tool, args }` | `CommandReceipt` | Duplicate/Delete/Rename/Flip/Rotate/Move |
| `spritesheet_auto_slice` | `{ layerId, params: SliceParams }` | `SpriteRegion[]` | không mutate; preview |
| `spritesheet_pack_atlas` | `{ layerId, regions, allowDihedral, pack: PackParams }` | `{ header, placements }` | dedup + pack; bytes qua channel |
| `tileset_seam_report` | `{ layerId, rect }` | `SeamReport` | §4.2 |
| `terrain_autotile` | `{ terrainSetId, map, oob }` | `TileId[][]` | §7.8 |
| `tileset_export_metadata` | `{ tilesetId, terrainSetId? }` | `TilesetMetadata` | cho `06-export` |

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandReceipt { pub command: CommandRecord, pub label: String }
```

---

# 10. Invariants & Limits (miền tileset)

Hằng số bổ sung `00-foundation` §9:

```rust
pub const MAX_TILES_PER_TILESET: usize = 65_536;
pub const MAX_ATLAS_DIM: u32           = 4096;   // = MAX_CANVAS_DIM
pub const MAX_SLICE_COMPONENTS: usize  = 100_000; // guard CC (chống ảnh nhiễu)
pub const MAX_TERRAIN_SETS: usize      = 32;
pub const MAX_TERRAINS_PER_SET: usize  = 32;
pub const SEAM_PREVIEW_MAX_REPEAT: u32 = 16;      // NxN tối đa
```

| ID | Invariant | Nơi enforce |
|----|-----------|-------------|
| INV-TILE-2' | `columns == GridSpec::columns(srcW)`, `rows == GridSpec::rows(srcH)` (có origin/spacing) | `tileset_set_grid` |
| INV-TS-ID-1 | `Tile.id` duy nhất trong Tileset, cấp từ `IdAllocator` | tileset ops |
| INV-TS-ID-2 | Không hai Tile cùng `(col,row)` (trừ overlay có chủ đích) | `AddTile`/`MoveTile` |
| INV-SLICE-1 | Số component ≤ `MAX_SLICE_COMPONENTS`; vượt ⇒ `PfError::Limit` | `connected_components` |
| INV-SLICE-2 | Mọi `SliceParams::Manual` rect ⊂ `[0,W)×[0,H)`, diện tích > 0 | validate slice |
| INV-PACK-1 | `atlas_w ≤ MAX_ATLAS_DIM && atlas_h ≤ MAX_ATLAS_DIM` | `build_atlas` |
| INV-SEAM-1 | `repeat ∈ [1, SEAM_PREVIEW_MAX_REPEAT]` | preview |
| INV-TERRAIN-1..3 | (xem §7.8) | terrain ops / validate |
| INV-DEDUP-1 | `content_hash` va chạm ⇒ so byte trực tiếp trước khi coi là trùng (chống hash-collision) | `dedup` |

Ghi chú INV-DEDUP-1: FNV-1a 64-bit có xác suất va chạm cực thấp nhưng không zero; production **phải** verify bằng `memcmp` vùng pixel trước khi gộp để giữ đúng ảnh (an toàn tuyệt đối, chi phí không đáng kể vì chỉ so khi trùng hash).

---

# 11. Tổng kết rationale & trade-offs

| Quyết định | Lý do | Đánh đổi |
|-----------|-------|----------|
| Grid có `origin/spacing` (additive default 0) | Tương thích atlas thực tế (Tiled/Godot); backward-compatible với foundation | Thêm 4 field, công thức column phức tạp hơn |
| Tile tham chiếu source (không copy) | Duplicate/Flip/Rotate rẻ, non-destructive; bake khi export | Cần resolve rect + transform mỗi lần đọc |
| `TileId` ổn định, `(col,row)` là vị trí | Undo/terrain/export tham chiếu bền vững qua re-grid | Re-grid đổi tileWidth phải rebuild + reassign |
| Seam bằng ΔE_OK cột↔cột/hàng↔hàng | O(w+h), sát cảm quan, bắt seam thẳng phổ biến | Không bắt lệch pha cấu trúc bên trong |
| CC union-find một lượt | O(N·α), dễ song song rayon sau | Cần verify byte khi dedup (INV-DEDUP-1) |
| Shelf packing mặc định | Deterministic, đủ tốt cho tile đồng cỡ | Lãng phí với sprite lệch cỡ → cần MaxRects sau |
| Blob LUT **sinh** thay vì gõ tay | Không sai sót 47 dòng; deterministic, ổn định index | Cần chạy `build_blob_lut()` khởi tạo (cache `OnceLock`) |
| Terrain là additive field / plugin sidecar | Tuân INV-ARCH-3 (mọi thứ là plugin); core không đổi | Assignment TileId có thể dangling sau re-grid → validate |
| Metadata export tách khỏi `project.json` | Đóng băng dữ liệu cho engine; y-flip chỉ ở export | Hai schema song song cần đồng bộ khi thêm field |
