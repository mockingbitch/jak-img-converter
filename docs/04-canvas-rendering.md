# PixelForge — 02: Canvas Rendering Architecture (Frontend)

> Mã tài liệu: `02-canvas-renderer`
> Trạng thái: Draft 1.0 — đặc tả bổ sung, phụ thuộc `00-foundation`
> Đối tượng đọc: engineer frontend (Vue 3 + TypeScript + Pinia), tác giả plugin renderer.

Tài liệu này đặc tả **tầng render Canvas** ở frontend: cách frontend nhận và giữ pixel data, cách compositing nhiều Layer, mô hình Camera/Viewport và các phép quy đổi toạ độ, chiến lược render (2D Canvas / OffscreenCanvas / WebGL), cơ chế dirty-rect / tile redraw, vòng lặp `requestAnimationFrame`, và các layer overlay (grid, marquee, brush preview, checkerboard).

Tài liệu **tuân thủ** `00-foundation` và khi có mâu thuẫn về kiểu dữ liệu/toạ độ/invariant thì `00-foundation` thắng. Cụ thể tham chiếu:

| Phần foundation | Nội dung dùng ở đây |
|-----------------|---------------------|
| `00-foundation §3` | Ba không gian toạ độ, công thức Screen⇄Pixel-grid, INV-COORD-1/2 |
| `00-foundation §5.4` | `PixelBuffer` / `PixelBufferHeader` / `PixelSnapshot` |
| `00-foundation §5.5` | `Layer`, `BlendMode`, `opacity: u8` |
| `00-foundation §5.8` | `Viewport` (zoomCss, pan, gridVisible, pixelPreview), INV-VP-1 |
| `00-foundation §9` | `ZOOM_MIN/MAX`, `MAX_CANVAS_DIM`, `MAX_TOTAL_PIXELS` |

Tham chiếu chéo doc khác:

| Doc | Quan hệ |
|-----|---------|
| `01-image-pipeline` | Sản xuất `PixelBuffer` canonical (Rust), gửi snapshot qua IPC để renderer blit |
| `03-undo-history` | `apply`/`undo` phát sinh dirty-rect → gọi `invalidateComposite` |
| `04-palette-system` | Chế độ `indexed`; đổi palette ⇒ full composite invalidate |
| `05-tileset-spritesheet` | Seamless Preview dùng cùng renderer với camera riêng |
| `07-plugin-system` | `IRenderer` là contract để plugin renderer (WebGL/WebGPU) thay backend |
| `08-ipc-contract` | Kênh binary chuyển `PixelSnapshot.bytes` (ArrayBuffer) |

---

# 1. Nguyên tắc kế thừa & phạm vi

Ràng buộc kiến trúc bắt buộc (từ README §8, §17 và `00-foundation §1`):

- **INV-ARCH-1**: Pixel buffer canonical sống ở Rust. Frontend chỉ giữ **bản chiếu (mirror)** để render; không coi mirror là source of truth ngoài phạm vi một stroke đang diễn ra.
- **INV-ARCH-2**: **Canvas là renderer duy nhất** cho pixel. Không render pixel bằng DOM (không dùng `<div>`/`<img>`/CSS grid cho từng pixel). *Lưu ý:* WebGL/WebGPU vẫn là `<canvas>` (`getContext('webgl2'|'webgpu')`) nên **không** vi phạm ràng buộc này — ràng buộc chỉ cấm DOM-per-pixel.
- **INV-ARCH-3**: Mọi tính năng phải mô hình hoá được như plugin → renderer phải nằm sau một **interface đóng, ổn định** (`IRenderer`, §10) để thay backend mà không đổi caller.

Phạm vi **bao gồm**: biểu diễn buffer ở frontend, compositing + cache, Camera/Viewport, dirty-rect/tile redraw, RAF loop, overlay, grid/checkerboard/cursor, mục tiêu hiệu năng, TS interfaces.

Phạm vi **không** bao gồm: thuật toán xử lý ảnh (xem `01-image-pipeline`), Command Pattern (xem `03-undo-history`), danh mục Tauri command (xem `08-ipc-contract`). Ở đây chỉ mô tả renderer **tiêu thụ** dữ liệu và **phát tín hiệu dirty** khi state đổi.

Ba tầng logic (theo README §15 `src/engine/renderer`):

```
Vue components (SFC)           chỉ UI + interaction; KHÔNG chứa toạ độ math, KHÔNG giữ pixel
   │  (props/events, refs)
   ▼
useRenderEngine() composable   cầu nối Vue ⇄ engine; markRaw singleton
   │
   ▼
RenderEngine (plain TS class)  Camera + BufferStore + Compositor + Overlay + RAF loop
   │  IRenderer
   ▼
Canvas backends                CanvasRenderer2D (baseline) | (future) WebglRenderer
```

---

# 2. Biểu diễn PixelBuffer ở frontend

## 2.1 Quan hệ với buffer Rust

`00-foundation §5.4` định nghĩa `PixelBuffer` (RGBA8, straight alpha, row-major, `stride`). Qua IPC (`08-ipc-contract §8.3`), frontend nhận một `PixelSnapshot`:

```ts
// Mirror của 00-foundation §5.4
export interface PixelBufferHeader {
  width: number; height: number; stride: number; format: PixelFormat; // 'rgba8'
}
export interface PixelSnapshot { header: PixelBufferHeader; bytes: ArrayBuffer }
```

Bytes đến qua **binary channel / ArrayBuffer** (không qua JSON — Quy ước S5). Frontend bọc thành `Uint8ClampedArray` rồi dựng `ImageData`.

**Bất biến trọng yếu về stride (INV-RENDER-BUF-1)**: `ImageData` yêu cầu dữ liệu **packed** (`stride === width*4`). Nếu Rust gửi `stride > width*4` (view con, align SIMD tương lai), frontend **phải repack** trước khi tạo `ImageData`. Ở v0.1 `stride === width*4` nên đường nhanh là zero-copy wrap:

```ts
/** Dựng ImageData từ snapshot. Zero-copy khi packed; repack khi stride lớn hơn. */
export function snapshotToImageData(snap: PixelSnapshot): ImageData {
  const { width, height, stride } = snap.header;
  const packedStride = width * 4;
  if (stride === packedStride) {
    // Zero-copy: view thẳng lên ArrayBuffer.
    const view = new Uint8ClampedArray(snap.bytes, 0, packedStride * height);
    return new ImageData(view, width, height);
  }
  // Repack row-by-row (stride > width*4).
  const src = new Uint8Array(snap.bytes);
  const dst = new Uint8ClampedArray(packedStride * height);
  for (let y = 0; y < height; y++) {
    dst.set(src.subarray(y * stride, y * stride + packedStride), y * packedStride);
  }
  return new ImageData(dst, width, height);
}
```

> `ImageData.data` **luôn** là sRGB straight-alpha, `R,G,B,A`, top-to-bottom, left-to-right — trùng khớp quy ước `00-foundation §3.3`. Không cần đảo trục hay đảo byte.

## 2.2 Vì sao `putImageData` KHÔNG đủ để composite

`ctx.putImageData()` **bỏ qua** `globalAlpha`, `globalCompositeOperation` và transform hiện tại. Do đó nó chỉ dùng để **nạp pixel thô** vào một canvas trung gian, **không** dùng để vẽ layer có `opacity`/`blendMode` lên composite. Đường compositing chính phải qua `drawImage()` (tôn trọng alpha + blend + transform). Chi tiết ở §3.

## 2.3 Giữ buffer NGOÀI reactivity của Vue/Pinia

**Vấn đề**: Vue 3 dùng `Proxy` cho reactivity. Đưa một `Uint8ClampedArray` (một buffer 64×36 = 9.216 phần tử; canvas lớn 2048² = **16.7 triệu** phần tử) vào `reactive()` / `ref()` sâu / Pinia state sẽ:

1. Bọc mảng trong `Proxy` → **mọi** truy cập chỉ số đi qua bẫy `get`/`set` với `track()`/`trigger()`. Vòng lặp per-pixel (dither preview, flood-fill) trở nên chậm hàng chục–hàng trăm lần.
2. Pinia devtools cố serialize/deepclone state → đóng băng UI, ngốn RAM.
3. `trigger` khi ghi pixel làm invalidate reactive effect dây chuyền, gây re-render Vue vô nghĩa (Vue không vẽ pixel — Canvas vẽ).

**Quy tắc (INV-RENDER-1)**: **Pixel bytes KHÔNG BAO GIỜ nằm trong reactive graph của Vue/Pinia.** Pinia chỉ giữ **metadata + revision counters** (số nguyên). Bytes sống trong một singleton **plain object** được `markRaw`.

Kiến trúc tách state:

```
Pinia store (reactive)                     RenderEngine.BufferStore (markRaw, NON-reactive)
├── layers: Layer[]        (metadata)      ├── Map<CelKey, LayerRaster>
├── activePaletteId                        │      └── { imageData, bounds, revision }
├── viewport: Viewport                     ├── scratchCanvas / compositeCanvas
└── revisions: {                           └── (không đi qua Proxy)
      content: number,   // bump ⇒ RAF
      composite: number,
      overlay: number
    }
```

Cầu nối: khi engine cập nhật raster xong, nó **bump** `revisions.content` (một `number`) trong store; component chỉ `watch` số này để biết "đã có frame mới" (ví dụ cập nhật minimap), **không** đọc bytes. Ngược lại, thao tác người dùng (tool) gọi trực tiếp phương thức engine, engine cập nhật raster + đánh dirty; store chỉ phản ánh metadata (layer name, opacity...).

```ts
export type CelKey = `${LayerId}:${FrameId}`;
export const celKey = (l: LayerId, f: FrameId): CelKey => `${l}:${f}` as CelKey;

/** Bản chiếu render của một Cel. KHÔNG reactive. */
export interface LayerRaster {
  readonly imageData: ImageData;   // sRGB straight; data.buffer là ArrayBuffer thật
  readonly width: number;
  readonly height: number;
  offset: { x: number; y: number }; // pixel-grid space (00-foundation §3.2 Layer offset)
  revision: number;                 // bump mỗi lần bytes đổi ⇒ dùng invalidate cache
}

/** Kho raster + canvas trung gian. Được markRaw, đặt NGOÀI Pinia. */
export class BufferStore {
  private rasters = new Map<CelKey, LayerRaster>();
  // scratch + composite là OffscreenCanvas nếu có, else HTMLCanvasElement (§4.4)
  scratch!: RenderSurface;
  composite!: RenderSurface;

  get(l: LayerId, f: FrameId): LayerRaster | undefined { return this.rasters.get(celKey(l, f)); }

  /** Nạp/thay raster từ IPC snapshot. Zero-copy khi packed. */
  put(l: LayerId, f: FrameId, snap: PixelSnapshot, offset = { x: 0, y: 0 }): LayerRaster {
    const imageData = snapshotToImageData(snap);
    const prev = this.rasters.get(celKey(l, f));
    const raster: LayerRaster = {
      imageData, width: snap.header.width, height: snap.header.height,
      offset, revision: (prev?.revision ?? 0) + 1,
    };
    this.rasters.set(celKey(l, f), raster);
    return raster;
  }
}
```

Composable phía Vue trả về singleton đã `markRaw`:

```ts
import { markRaw } from 'vue';
let _engine: RenderEngine | null = null;

/** Trả engine singleton; markRaw để Vue không bao giờ proxy nó. */
export function useRenderEngine(): RenderEngine {
  if (!_engine) _engine = markRaw(new RenderEngine());
  return _engine;
}
```

**Trade-off**: tách state làm mất tính "một nguồn state duy nhất" của Pinia cho pixel, đổi lại hiệu năng bắt buộc phải có. Bù lại bằng hợp đồng rõ ràng: *metadata trong Pinia, bytes trong engine, revision counter làm cầu*. Đây cũng là cách cô lập để sau này chuyển compositing sang Web Worker (§4.4) mà không đụng Pinia.

---

# 3. Compositing nhiều Layer

## 3.1 Nguyên lý & thứ tự

- Composite chạy ở **1:1 pixel-grid resolution** (canvas nội bộ có kích thước `docW × docH`), **không** ở screen resolution. Đây là mấu chốt: zoom/pan **không** làm bẩn composite (§5).
- Duyệt layer **từ dưới lên** (`layers[0]` dưới cùng — INV-LAYER-1). Chỉ composite layer `visible === true`.
- Nền composite bắt đầu **trong suốt** (`clearRect`). Layer **được vẽ đầu tiên** dùng `'source-over'` bất kể `blendMode` (blend với nền trống là vô nghĩa; ví dụ `multiply` với 0 sẽ ra 0). Các layer sau dùng op đã map.

## 3.2 Ánh xạ `BlendMode` → `globalCompositeOperation`

Canvas 2D hỗ trợ hầu hết blend mode của `00-foundation §5.5`, **trừ `subtract`** (không có op tương đương native).

| `BlendMode` (00-foundation) | `globalCompositeOperation` | Ghi chú |
|-----------------------------|----------------------------|---------|
| `normal` | `source-over` | mặc định |
| `multiply` | `multiply` | |
| `screen` | `screen` | |
| `overlay` | `overlay` | |
| `darken` | `darken` | |
| `lighten` | `lighten` | |
| `add` (linear dodge) | `lighter` | xấp xỉ; `lighter` cộng theo premultiplied |
| `difference` | `difference` | |
| `subtract` | **không native** | fallback §3.5 |

```ts
const BLEND_TO_GCO: Record<BlendMode, GlobalCompositeOperation | 'subtract'> = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay',
  darken: 'darken', lighten: 'lighten', add: 'lighter', difference: 'difference',
  subtract: 'subtract', // sentinel: xử lý riêng
};
```

> **Không gian màu blend (INV-RENDER-BLEND-1)**: Canvas 2D thực hiện blend trong **gamma space (sRGB)**, không phải linear. PixelForge chấp nhận ngữ nghĩa này cho hiển thị on-screen (Canvas là renderer duy nhất; những gì thấy trên màn là chuẩn hiển thị). Nếu export cần composite chính xác linear, việc đó do **Rust** làm ở `06-export`, không rò rỉ vào renderer. Với pixel art, đa số layer là `normal` nên khác biệt hiếm khi lộ.

## 3.3 Thuật toán composite (dirty-rect, sync)

Chỉ dùng **một** `scratchCanvas` (doc-sized) tái sử dụng, tránh cấp phát per-layer.

```
FUNCTION composite(dr: GridRect):   // dr = dirty rect trong pixel-grid space
  compositeCtx.clearRect(dr.x, dr.y, dr.w, dr.h)
  first ← true
  FOR layer IN visibleLayersBottomToTop():
    raster ← bufferStore.get(layer.id, activeFrameId)
    IF raster is empty OR raster không giao dr: CONTINUE

    // (a) nạp pixel layer vào scratch, chỉ vùng dr (putImageData bỏ qua alpha/blend → OK ở bước nạp)
    scratchCtx.putImageData(raster.imageData,
        raster.offset.x, raster.offset.y,          // dx,dy
        dr.x - raster.offset.x, dr.y - raster.offset.y, dr.w, dr.h)  // dirty sub-rect trong raster-local

    // (b) vẽ scratch→composite với opacity + blend (drawImage TÔN TRỌNG alpha/blend)
    op ← first ? 'source-over' : BLEND_TO_GCO[layer.blendMode]
    IF op === 'subtract': compositeSubtract(dr); CONTINUE          // §3.5
    compositeCtx.globalAlpha = layer.opacity / 255
    compositeCtx.globalCompositeOperation = op
    compositeCtx.drawImage(scratchCanvas, dr.x, dr.y, dr.w, dr.h,   // src rect
                                          dr.x, dr.y, dr.w, dr.h)   // dst rect
    first ← false
  compositeCtx.globalAlpha = 1
  compositeCtx.globalCompositeOperation = 'source-over'
```

Chi phí ~ `O(dr.area × numVisibleLayers)`. Với một stroke pencil `dr` chỉ vài chục px → gần như tức thời. Full recomposite (`dr = toàn canvas`) chỉ xảy ra khi đổi palette (indexed), đổi thứ tự layer, hoặc load document.

**Lưu ý `putImageData` + sub-rect (INV-RENDER-BLEND-2)**: `putImageData(img, dx, dy, dirtyX, dirtyY, dirtyW, dirtyH)` chỉ ghi vùng con nhưng vùng con tính theo **toạ độ trong `img`** (raster-local), còn `dx,dy` là gốc đặt. Vì scratch được ghi đè toàn bộ vùng `dr` ở mỗi layer nên **không** rò pixel giữa các layer.

## 3.4 Cache composite

- **INV-RENDER-4**: `compositeCanvas` là cache tồn tại xuyên frame. **Zoom và pan KHÔNG BAO GIỜ invalidate composite** — chúng chỉ đổi cách blit composite lên screen (§5).
- Invalidate composite (đánh dirty rect) chỉ khi: pixel một layer đổi (edit / undo / redo), đổi `opacity`/`blendMode`/`visible`, đổi z-order, thêm/xoá layer, đổi `activePaletteId` (indexed mode), resize canvas.
- Dirty rect tích luỹ (union) giữa các lần đến khi frame kế composite (§5.3).

Bảng tác nhân → phạm vi invalidate:

| Tác nhân | `invalidateComposite` rect | `invalidateContent` |
|----------|----------------------------|---------------------|
| Stroke pencil/eraser | bbox stroke (grid) | cùng rect (screen) |
| Bucket fill | bbox vùng fill | cùng rect |
| Đổi opacity/blend/visible 1 layer | full (layer phủ toàn canvas) | full |
| Reorder / add / remove layer | full | full |
| Đổi palette (indexed) | full | full |
| Pan / Zoom | — (không) | full (blit lại) |
| Cursor/brush di chuyển | — | — (chỉ overlay) |

## 3.5 Fallback cho `subtract`

Canvas 2D không có `subtract`. Ba lựa chọn, chọn theo bối cảnh:

1. **Per-pixel trên scratch (baseline)**: sau khi có `dr` của composite hiện tại (dưới layer subtract), đọc `compositeCtx.getImageData(dr)` + raster layer, tính `out = clamp(dst - src*alpha)` theo từng kênh trong `Uint8ClampedArray`, rồi `putImageData` lại. Chi phí `O(dr.area)`, chấp nhận được vì `subtract` hiếm và đã giới hạn bởi dirty rect.
2. **WebGL renderer plugin** (§4.3): shader blend đầy đủ, gồm `subtract`, chạy GPU.
3. Đánh dấu layer `subtract` là "cần GPU"; nếu backend hiện tại là 2D, hiển thị badge cảnh báo và dùng (1).

```ts
function compositeSubtract(cx: RenderCtx, dr: GridRect, src: ImageData, alpha: number) {
  const dst = cx.getImageData(dr.x, dr.y, dr.w, dr.h);
  const d = dst.data, s = src.data; // giả định đã packed & cùng kích thước dr
  for (let i = 0; i < d.length; i += 4) {
    const sa = (s[i + 3] / 255) * alpha;
    d[i]     = Math.max(0, d[i]     - s[i]     * sa);
    d[i + 1] = Math.max(0, d[i + 1] - s[i + 1] * sa);
    d[i + 2] = Math.max(0, d[i + 2] - s[i + 2] * sa);
    // alpha giữ theo 'source-over' (dst.a không giảm)
  }
  cx.putImageData(dst, dr.x, dr.y);
}
```

---

# 4. Chiến lược render: 2D Canvas vs OffscreenCanvas vs WebGL/WebGPU

## 4.1 So sánh & quyết định

| Tiêu chí | **Canvas 2D** (chọn baseline) | OffscreenCanvas + Worker | WebGL2 / WebGPU |
|----------|-------------------------------|--------------------------|-----------------|
| Blend mode native | Đủ trừ `subtract` | như 2D (chạy trong worker) | Toàn quyền qua shader |
| Nearest-neighbor pixel-perfect | `imageSmoothingEnabled=false` | như 2D | texture filter `NEAREST` |
| Độ phức tạp | Thấp | Trung (worker, transfer) | Cao (shader, context loss) |
| Off main-thread | Không | Có (composite trong worker) | Một phần |
| Canvas rất lớn (vài nghìn px) | Tốt với tile+cull | Tốt hơn (không block UI) | Tốt nhất |
| Hỗ trợ WebKitGTK (Linux) / WKWebView (macOS) | **Ổn định, phổ quát** | OffscreenCanvas 2D còn hạn chế trên WebKit cũ | WebGL2 ổn; WebGPU còn thử nghiệm |
| Rủi ro | Thấp | Feature-detect | Context loss, driver |

**Quyết định**: **`CanvasRenderingContext2D` là backend baseline duy nhất cho v0.1–v0.4.** Lý do: phủ đủ nhu cầu pixel art, đơn giản, chạy đồng nhất trên cả hai target Tauri (macOS WKWebView, Linux WebKitGTK), và thoả "Canvas là renderer duy nhất".

**Kiến trúc mở**: mọi backend nằm sau interface `IRenderer` (§10). Do đó:
- **OffscreenCanvas + Worker** là *progressive enhancement*: feature-detect, nếu có thì chuyển compositor sang worker; main thread chỉ blit + overlay.
- **WebGL2/WebGPU renderer** là *plugin tương lai* (`WebglRenderer implements IRenderer`), thoả INV-ARCH-3. Vì `<canvas webgl2>` vẫn là canvas, không vi phạm INV-ARCH-2.

**Trade-off**: chọn 2D là chấp nhận trần hiệu năng thấp hơn GPU và tự xử lý `subtract`. Đổi lại time-to-market, độ ổn định cross-platform, và ít bề mặt lỗi. Nâng cấp GPU về sau **không** phá caller nhờ `IRenderer`.

## 4.2 Nearest-neighbor pixel-perfect

Hai cách phóng to giữ pixel sắc cạnh; PixelForge dùng cách (A) làm chính, (B) làm phòng hờ.

**(A) `imageSmoothingEnabled = false` + `drawImage` scale (CHÍNH)**
Backing store ở device resolution; blit composite (1:1) lên content canvas với hệ số zoom, tắt smoothing → nearest neighbor trong backing store, sắc nét, kiểm soát hoàn toàn.

```ts
contentCtx.imageSmoothingEnabled = false; // + các prefix cũ nếu cần
// transform: grid space → device space
contentCtx.setTransform(zoomDev, 0, 0, zoomDev, -pan.x * zoomDev, -pan.y * zoomDev);
contentCtx.drawImage(compositeSurface, 0, 0); // scale bằng nearest
```

**(B) CSS `image-rendering: pixelated` (PHÒNG HỜ)**
Đặt trên phần tử `<canvas>` để chặn trình duyệt resample khi CSS size ≠ backing store (dpr lẻ). Không dùng làm cơ chế phóng to chính vì mất kiểm soát và một số engine vẫn mờ ở dpr phân số.

```css
canvas.pf-content { image-rendering: pixelated; image-rendering: crisp-edges; }
```

**INV-RENDER-3**: bất cứ khi vẽ pixel content đều `imageSmoothingEnabled=false`. Overlay (grid/marquee) là vector, không bị ảnh hưởng.

> Không dùng cách "render composite 1:1 rồi để CSS `transform: scale()` phóng to" cho pipeline chính: nó đẩy scaling sang compositor của webview, khó đồng bộ với DPR và overlay.

## 4.3 Interface backend & lựa chọn runtime

```ts
export type RendererKind = 'canvas2d' | 'canvas2d-worker' | 'webgl2';

export interface RendererCaps { offscreen: boolean; webgl2: boolean; webgpu: boolean; }

export function detectCaps(): RendererCaps {
  return {
    offscreen: typeof OffscreenCanvas !== 'undefined'
             && typeof (OffscreenCanvas.prototype as any).getContext === 'function',
    webgl2: !!document.createElement('canvas').getContext('webgl2'),
    webgpu: 'gpu' in navigator,
  };
}

/** Chọn backend: ưu tiên worker nếu có; WebGL chỉ khi plugin bật. */
export function pickRenderer(caps: RendererCaps, prefer?: RendererKind): RendererKind {
  if (prefer === 'webgl2' && caps.webgl2) return 'webgl2';
  if (caps.offscreen) return 'canvas2d-worker';
  return 'canvas2d';
}
```

## 4.4 OffscreenCanvas + Worker (tuỳ chọn)

- `compositeCanvas` và `scratchCanvas` là `OffscreenCanvas`, `transferControlToOffscreen()` sang worker. Worker chạy `composite()` (§3.3) khi nhận message `{ dirtyRect, layerOrder, blend/opacity/visible, rasterRevisions }`.
- Raster bytes chuyển sang worker bằng **transferable** `ArrayBuffer` (zero-copy), hoặc `SharedArrayBuffer` nếu môi trường cho phép (cần COOP/COEP; trong Tauri webview có thể bật). Khi transfer thường (không shared), main thread mất quyền sở hữu buffer — do đó BufferStore phải giữ **một bản** ở worker.
- Main thread: chỉ `drawImage(offscreenBitmap|transferToImageBitmap())` để blit + vẽ overlay.

**Trade-off**: worker gỡ compositing khỏi main thread (mượt khi canvas lớn / stroke dày) nhưng thêm chi phí message + quản lý sở hữu buffer + phải feature-detect (WebKitGTK cũ có thể thiếu OffscreenCanvas 2D). Vì vậy để làm *tuỳ chọn*, mặc định tắt ở v0.1.

## 4.5 Trừu tượng surface

Để dùng chung code cho `OffscreenCanvas` và `HTMLCanvasElement`:

```ts
export type RenderSurface = HTMLCanvasElement | OffscreenCanvas;
export type RenderCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function makeSurface(w: number, h: number, caps: RendererCaps): RenderSurface {
  if (caps.offscreen) return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
```

---

# 5. Camera / Viewport & quy đổi toạ độ

## 5.1 Mô hình Camera

`00-foundation §5.8` định nghĩa `Viewport` persist (`zoom = zoomCss`, `panX/panY` = toạ độ pixel-grid tại screen origin, `gridVisible`, `pixelPreview`). Renderer bổ sung **state runtime không persist**: `dpr`, kích thước viewport (CSS px), zoom stops.

```ts
export interface Viewport { // mirror 00-foundation §5.8 (persist)
  zoom: number;   // zoomCss = CSS px / grid px (CHƯA nhân dpr). INV-VP-1: ∈ [ZOOM_MIN, ZOOM_MAX]
  panX: number; panY: number; // pixel-grid space
  gridVisible: boolean; pixelPreview: boolean;
}

export interface CameraRuntime {
  dpr: number;          // devicePixelRatio hiện tại (runtime, không persist)
  viewCssW: number;     // kích thước phần tử canvas (CSS px)
  viewCssH: number;
}

export interface GridRect { x: number; y: number; w: number; h: number } // pixel-grid space (int)
export interface ScreenRect { x: number; y: number; w: number; h: number } // device px
```

Đại lượng dẫn xuất: `zoomDev = zoom * dpr` (device px / grid px). **INV-RENDER-2**: backing store canvas có kích thước `round(viewCssW*dpr) × round(viewCssH*dpr)`; CSS size = `viewCssW × viewCssH`.

## 5.2 Công thức quy đổi (bám `00-foundation §3.2`)

Chuột/hit-test làm việc ở **CSS px**; blit làm việc ở **device px**.

```
# CSS space (dùng cho input chuột)
grid.x = panX + cssX / zoom
grid.y = panY + cssY / zoom
screen_css.x = (grid.x - panX) * zoom

# Ô chứa điểm CSS (00-foundation INV-COORD-2: floor)
cell.px = floor(panX + cssX / zoom)
cell.py = floor(panY + cssY / zoom)

# Device space (dùng cho drawImage transform)
setTransform(zoomDev, 0, 0, zoomDev, -panX*zoomDev, -panY*zoomDev)
```

`CameraController` là **nơi duy nhất** chứa toạ độ math (INV-RENDER-7); component không tự tính:

```ts
export class CameraController {
  constructor(private vp: Viewport, private rt: CameraRuntime) {}

  get zoomDev(): number { return this.vp.zoom * this.rt.dpr; }

  screenToGrid(cssX: number, cssY: number): { x: number; y: number } {
    return { x: this.vp.panX + cssX / this.vp.zoom, y: this.vp.panY + cssY / this.vp.zoom };
  }
  gridToScreen(gx: number, gy: number): { x: number; y: number } {
    return { x: (gx - this.vp.panX) * this.vp.zoom, y: (gy - this.vp.panY) * this.vp.zoom };
  }
  cellAt(cssX: number, cssY: number): { px: number; py: number } {
    return {
      px: Math.floor(this.vp.panX + cssX / this.vp.zoom),
      py: Math.floor(this.vp.panY + cssY / this.vp.zoom),
    };
  }

  /** Vùng grid đang thấy trong viewport (dùng để cull blit/grid/tile). */
  visibleGridRect(): GridRect {
    const tl = this.screenToGrid(0, 0);
    const br = this.screenToGrid(this.rt.viewCssW, this.rt.viewCssH);
    const x = Math.floor(tl.x), y = Math.floor(tl.y);
    return { x, y, w: Math.ceil(br.x) - x, h: Math.ceil(br.y) - y };
  }
}
```

## 5.3 Zoom: mức, liên tục, "infinite", anchor tại con trỏ

- `Viewport.zoom` bị chặn `[ZOOM_MIN, ZOOM_MAX] = [0.01, 64]` (`00-foundation §9`, INV-VP-1). "Infinite Zoom" (README §8) hiểu là **liên tục & mượt**, nhưng có trần thực tế 64× để tránh phí fill-rate.
- **Zoom stops** cho phím tắt / nút (bội số của 100%):

```ts
export const ZOOM_STOPS = [
  0.125, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64,
] as const; // 1 = 100% (1 CSS px / grid px)
export const ZOOM_MIN = 0.01, ZOOM_MAX = 64; // = 00-foundation §9
```

- **Zoom-at-cursor (INV-RENDER-8)**: giữ nguyên điểm grid dưới con trỏ. Với con trỏ `(cssX, cssY)`, zoom cũ `z0` → mới `z1`:

```
g   = pan + cursorCss / z0        // điểm grid dưới con trỏ (bất biến)
pan'= g - cursorCss / z1          // ⇒ panX' = panX + cssX/z0 - cssX/z1
```

```ts
zoomAtCursor(cssX: number, cssY: number, factor: number) {
  const z0 = this.vp.zoom;
  const z1 = clamp(z0 * factor, ZOOM_MIN, ZOOM_MAX);
  this.vp.panX += cssX / z0 - cssX / z1;
  this.vp.panY += cssY / z0 - cssY / z1;
  this.vp.zoom = z1;
}
zoomToStop(dir: 1 | -1, cssX: number, cssY: number) {
  const cur = this.vp.zoom;
  const next = dir > 0
    ? ZOOM_STOPS.find(s => s > cur + 1e-6) ?? ZOOM_MAX
    : [...ZOOM_STOPS].reverse().find(s => s < cur - 1e-6) ?? ZOOM_MIN;
  this.zoomAtCursor(cssX, cssY, next / cur);
}
fit(docW: number, docH: number, pad = 1) {
  const z = Math.min(this.rt.viewCssW / (docW * pad), this.rt.viewCssH / (docH * pad));
  this.vp.zoom = clamp(z, ZOOM_MIN, ZOOM_MAX);
  this.vp.panX = docW / 2 - this.rt.viewCssW / (2 * this.vp.zoom); // canh giữa
  this.vp.panY = docH / 2 - this.rt.viewCssH / (2 * this.vp.zoom);
}
```

- **Pan**: `panBy(dxCss, dyCss)` → `panX -= dxCss / zoom` (kéo nội dung theo chuột). Pan/zoom chỉ đánh `invalidateContent` (blit lại), **không** `invalidateComposite`.

## 5.4 DPR & resize

- Theo dõi bằng `ResizeObserver` (kích thước phần tử) + lắng nghe thay đổi `devicePixelRatio` (qua `matchMedia('(resolution: ...)')` hoặc so sánh mỗi frame). Khi đổi:
  1. Cập nhật backing store: `canvas.width = round(cssW*dpr)`, `canvas.height = round(cssH*dpr)` cho **cả ba** canvas (bg, content, overlay).
  2. `invalidateContent(full)`, `invalidateOverlay()`. **Không** đụng composite (nó ở grid resolution, độc lập DPR).
- `zoom` (zoomCss) **không đổi** theo DPR — chỉ `zoomDev` đổi. Điều này giữ trải nghiệm "100% = 1 pixel art pixel trên 1 CSS px" ổn định giữa màn Retina và thường.

---

# 6. Kiến trúc nhiều canvas & vòng lặp render

## 6.1 Ba lớp canvas chồng (DOM z-order)

Tách content khỏi overlay để **thay đổi overlay không recomposite content** (INV-RENDER-5), và checkerboard tĩnh gần như không vẽ lại.

```
┌─────────────────────────────────────────────┐  z=3  <canvas.pf-overlay>
│  Grid · Selection marquee · Brush preview ·  │       (vector; redraw theo overlay-dirty)
│  Cursor · Symmetry/Mirror guides             │       imageSmoothingEnabled = true
├─────────────────────────────────────────────┤  z=2  <canvas.pf-content>
│  Composite đã scale (nearest neighbor)       │       imageSmoothingEnabled = false
├─────────────────────────────────────────────┤  z=1  <canvas.pf-bg>
│  Checkerboard transparency (screen-space)    │       redraw chỉ khi resize/dpr/theme
└─────────────────────────────────────────────┘
        (tất cả position:absolute, cùng CSS box)
```

Ba canvas cùng CSS box, `position:absolute; inset:0`. Chỉ overlay nhận pointer events (hoặc container nhận rồi forward). Content không nhận sự kiện để tránh hit-test nhầm.

## 6.2 Trạng thái dirty & RAF driver

**INV-RENDER-6**: duy nhất **một** `requestAnimationFrame` driver trong engine; chỉ vẽ khi có dirty. Idle = 0 redraw.

```ts
interface DirtyState {
  compositeRect: GridRect | null; // union vùng cần recomposite (null = sạch)
  contentFull: boolean;           // blit lại toàn content (pan/zoom/resize)
  contentRect: ScreenRect | null; // blit lại vùng (edit cục bộ)
  overlay: boolean;
}

class RenderEngine {
  private dirty: DirtyState = { compositeRect: null, contentFull: false, contentRect: null, overlay: false };
  private rafId = 0;

  private schedule() { if (!this.rafId) this.rafId = requestAnimationFrame(this.frame); }

  invalidateComposite(rect?: GridRect) {
    this.dirty.compositeRect = rect ? unionGrid(this.dirty.compositeRect, rect) : FULL_GRID;
    // recomposite ⇒ phải blit lại ít nhất vùng đó
    this.invalidateContent(rect ? this.gridRectToScreen(rect) : undefined);
  }
  invalidateContent(rect?: ScreenRect) {
    if (!rect) this.dirty.contentFull = true;
    else this.dirty.contentRect = unionScreen(this.dirty.contentRect, rect);
    this.schedule();
  }
  invalidateOverlay() { this.dirty.overlay = true; this.schedule(); }

  private frame = (now: number) => {
    this.rafId = 0;
    // 1) recomposite nếu cần (grid resolution)
    if (this.dirty.compositeRect) { this.compositor.composite(this.dirty.compositeRect); this.dirty.compositeRect = null; }
    // 2) blit content (scale nearest)
    if (this.dirty.contentFull) { this.blitFull(); this.dirty.contentFull = false; this.dirty.contentRect = null; }
    else if (this.dirty.contentRect) { this.blitRect(this.dirty.contentRect); this.dirty.contentRect = null; }
    // 3) overlay (grid, marquee, preview, cursor)
    if (this.dirty.overlay || this.marchingAntsTick(now)) { this.overlay.draw(now); this.dirty.overlay = false; }
    this.stats.record(now);
  };
}
```

- **Coalescing**: nhiều `invalidate*` trong cùng frame gộp lại, chỉ vẽ một lần / frame.
- **Marching ants**: `marchingAntsTick` trả `true` mỗi `MARCHING_ANTS_PERIOD_MS` (≈120ms) khi có selection → chỉ overlay dirty, content không đụng.
- Khi kéo tool liên tục, chỉ đánh dirty; frame gộp. Không vẽ đồng bộ trong event handler.

## 6.3 Blit content

```ts
private blitFull() {
  const { contentCtx: c } = this;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, this.backingW, this.backingH);
  c.imageSmoothingEnabled = false;
  const zd = this.cam.zoomDev, p = this.cam.pan;
  c.setTransform(zd, 0, 0, zd, -p.x * zd, -p.y * zd);
  // Cull: chỉ vẽ vùng grid đang thấy (quan trọng với canvas lớn / zoom nhỏ)
  const v = clampToDoc(this.cam.visibleGridRect(), this.docW, this.docH);
  c.drawImage(this.composite, v.x, v.y, v.w, v.h, v.x, v.y, v.w, v.h);
}
```

`blitRect` tương tự nhưng giới hạn `clip()` theo vùng screen dirty → dùng khi edit cục bộ ở zoom lớn (chỉ vài chục px screen thay đổi).

---

# 7. Overlay: Grid, Checkerboard, Cursor/Brush Preview, Marquee

Overlay vẽ trên `pf-overlay` (vector, `imageSmoothingEnabled` mặc định). Toạ độ tính qua `CameraController` (CSS→device nhân dpr).

## 7.1 Grid theo zoom (ẩn khi zoom nhỏ)

Hai cấp lưới:

| Lưới | Bước (grid px) | Điều kiện hiển thị | Màu (theme-aware) |
|------|----------------|--------------------|-------------------|
| **Pixel grid** (1×1 ô) | 1 | `zoomDev ≥ GRID_PIXEL_MIN_ZOOM_DEV` **và** `gridVisible` | mảnh, α thấp |
| **Tile/major grid** | `GRID_MAJOR_EVERY` (mặc định 8; hoặc `tileWidth` khi ở Tileset Editor) | `zoomDev * every ≥ GRID_MAJOR_MIN_PX` | đậm hơn |

```ts
export const GRID_PIXEL_MIN_ZOOM_DEV = 8;  // ẩn pixel-grid khi mỗi ô < 8 device px
export const GRID_MAJOR_MIN_PX = 6;         // khoảng cách tối thiểu giữa 2 đường major
export const GRID_MAJOR_EVERY = 8;          // ô

function drawGrid(cx: RenderCtx, cam: CameraController, docW: number, docH: number) {
  const zd = cam.zoomDev;
  const v = clampToDoc(cam.visibleGridRect(), docW, docH); // CHỈ vẽ vùng thấy (cull)
  cx.save();
  // Lưới pixel
  if (zd >= GRID_PIXEL_MIN_ZOOM_DEV) drawGridLines(cx, cam, v, 1, PIXEL_GRID_STYLE);
  // Lưới major
  if (zd * GRID_MAJOR_EVERY >= GRID_MAJOR_MIN_PX) drawGridLines(cx, cam, v, GRID_MAJOR_EVERY, MAJOR_GRID_STYLE);
  cx.restore();
}
```

**Vẽ đường sắc nét (crisp)**: đường 1 device px phải đặt tại toạ độ `+0.5` device để không bị anti-alias mờ 2px:

```
for gx in [v.x .. v.x+v.w] step 'every':
  screenDev.x = round((gx - panX) * zoomDev) + 0.5
  moveTo(screenDev.x, top); lineTo(screenDev.x, bottom)
```

**Cull bắt buộc**: chỉ lặp qua đường trong `visibleGridRect`, không lặp toàn canvas — nếu không, canvas 4096 rộng ở zoom nhỏ sẽ vẽ hàng nghìn đường vô ích. Đây là điểm giúp overlay giữ 60fps trên canvas lớn.

## 7.2 Checkerboard transparency

- Vẽ trên `pf-bg`, **screen-space tĩnh**: phủ toàn viewport bằng `CanvasPattern` ô cờ hai màu (theme-aware). Redraw **chỉ** khi resize/dpr/theme đổi (INV-RENDER-CHK-1) → chi phí ~0 khi pan/zoom.
- Content (trong suốt) nằm trên checkerboard → pixel `a<255` lộ nền cờ.

```ts
export const CHECKER_SIZE_DEVICE = 8; // cạnh ô cờ (device px), cố định screen-space
function buildCheckerPattern(cx: RenderCtx, dark: boolean): CanvasPattern {
  const s = CHECKER_SIZE_DEVICE, t = makeSurface(s * 2, s * 2, /*caps*/);
  const tc = t.getContext('2d')! as RenderCtx;
  const [a, b] = dark ? ['#2b2b2b', '#363636'] : ['#ffffff', '#cfcfcf'];
  tc.fillStyle = a; tc.fillRect(0, 0, s * 2, s * 2);
  tc.fillStyle = b; tc.fillRect(0, 0, s, s); tc.fillRect(s, s, s, s);
  return cx.createPattern(t as any, 'repeat')!;
}
```

**Trade-off**: checker tĩnh screen-space (kiểu Photoshop) rẻ nhất nhưng không "dán" theo pixel khi pan. Phương án grid-aligned (kiểu Aseprite, ô cờ theo pixel-grid) đẹp hơn về mặt "mỗi pixel một ô" nhưng phải vẽ lại mỗi lần pan và scale theo zoom. Mặc định chọn **tĩnh screen-space**; cho phép cấu hình `checkerMode: 'screen' | 'grid'` (grid mode vẽ trên `pf-content` phía sau composite, dùng chung transform).

## 7.3 Brush preview & cursor

- Preview vẽ theo `Viewport.pixelPreview` và tool hiện tại. Với Pencil kích thước `n`, tô outline các ô sẽ bị ảnh hưởng tại `cellAt(cursorCss)`, kèm màu foreground bán trong suốt.
- **Mirror/Symmetry** (README §7): nếu bật, preview cả các ô đối xứng qua trục X/Y (hoặc tâm) — dùng cùng phép phản chiếu mà tool áp dụng, để WYSIWYG.
- Di chuyển con trỏ chỉ `invalidateOverlay()` — content/composite không đụng.

```ts
interface BrushPreview {
  cells: { px: number; py: number }[];  // ô chính + ô đối xứng (grid space)
  color: Rgba8;                          // foreground
  outlineOnly: boolean;                  // pixelPreview=false ⇒ chỉ viền
}
```

## 7.4 Selection marquee (marching ants)

- Vẽ viền `SelectionRecord.bounds` + đường bao mask (contour) bằng `setLineDash([4,4])` + `lineDashOffset = -(phase)`. `phase` tăng theo `MARCHING_ANTS_PERIOD_MS`.
- Vẽ hai nét chồng (đen + trắng lệch pha) để thấy trên mọi nền.
- Chỉ overlay dirty; không ảnh hưởng content.

```ts
export const MARCHING_ANTS_PERIOD_MS = 120;
```

---

# 8. Hiệu năng: mục tiêu & kỹ thuật

## 8.1 Mục tiêu (SLO)

| Thao tác | Mục tiêu | Điều kiện |
|----------|----------|-----------|
| Pan / Zoom | **60 fps** (≤ 16.6ms/frame) | canvas ≤ 2048×2048 grid, 1 backend 2D |
| Stroke pencil (drag) | ≤ 16ms/frame, không rớt input | dirty rect nhỏ |
| Bucket fill blit | ≤ 32ms | dirty = bbox vùng fill |
| Full recomposite (đổi palette/order) | ≤ 100ms | 8 layer, 1024² |
| Idle | 0 redraw, 0% CPU | RAF chỉ chạy khi dirty |
| Marching ants | cập nhật mỗi 120ms, chỉ overlay | selection lớn |
| Canvas lớn (4096×4096) pan/zoom | ≥ 30 fps | tile cache + culling bật |

## 8.2 Kỹ thuật (đã áp dụng ở trên) + tile cache

1. **Composite cache 1:1** — zoom/pan chỉ blit lại, không recomposite (§3.4, §5.3).
2. **Dirty-rect** ở cả composite (grid) lẫn blit (screen).
3. **Tách overlay/content/bg** — overlay động (cursor/ants) không recomposite content.
4. **RAF coalescing** — nhiều invalidate/frame gộp một lần vẽ (§6.2).
5. **Viewport culling** — chỉ blit/vẽ grid vùng `visibleGridRect` (§6.3, §7.1).
6. **Không reactivity trên bytes** — bulk typed-array, không Proxy (§2.3).
7. **`imageSmoothingEnabled=false`** — nearest neighbor rẻ hơn resample chất lượng cao.
8. **Reuse objects** — một `scratchCanvas`, tái dùng `ImageData`/`Uint8ClampedArray`, tránh GC churn trong hot path.
9. **Tile cache + culling cho canvas rất lớn**:

```
Chia composite thành tile TILE_SIZE×TILE_SIZE (grid space).
Mỗi tile: 1 ImageBitmap/canvas cache + cờ dirty.
composite(dr): chỉ re-render tile giao dr.
blit: chỉ drawImage tile giao visibleGridRect (cull).
```

```ts
export const TILE_SIZE = 256; // grid px; cân bằng số drawImage vs kích thước cache
```

**Trade-off tile**: giảm chi phí recomposite/blit khi canvas lớn nhưng tăng số lệnh `drawImage` (một/tile) và bộ nhớ cache. Bật tile khi `docW*docH > TILE_CACHE_THRESHOLD` (mặc định `1024*1024`), dưới ngưỡng dùng single composite surface cho đơn giản.

10. **OffscreenCanvas worker** (tuỳ chọn §4.4) khi cần gỡ tải main thread.

## 8.3 Ngân sách bộ nhớ

| Cấu trúc | Kích thước | Ghi chú |
|----------|-----------|---------|
| Mỗi `LayerRaster` | `w*h*4` byte | mirror; lazy, chỉ layer non-empty & đang mở |
| `compositeSurface` | `docW*docH*4` | 16 MPix ⇒ 64 MB |
| `scratchSurface` | `docW*docH*4` (hoặc tile) | 1 cái, tái dùng |
| Tile cache | Σ tile phủ ⇒ ~ `docW*docH*4` | chỉ khi bật tile |
| 3 canvas màn (bg/content/overlay) | `backingW*backingH*4` mỗi cái | theo viewport, không theo doc |

Tổng phải nằm dưới `DOCUMENT_MEM_SOFT_CAP = 1 GB` (`00-foundation §9`). Vượt → cảnh báo mềm, giải phóng raster của layer ẩn lâu, hoặc chuyển tile cache sang tái dựng theo yêu cầu.

---

# 9. Invariants & hằng số của tầng renderer

Bổ sung cho `00-foundation §9` (những hằng số toạ độ/zoom/canvas vẫn lấy từ foundation).

## 9.1 Hằng số renderer (canonical cho doc này)

```ts
// Zoom (đồng bộ 00-foundation §9)
export const ZOOM_MIN = 0.01, ZOOM_MAX = 64;
export const ZOOM_STOPS = [0.125,0.25,0.5,1,2,3,4,6,8,12,16,24,32,48,64] as const;

// Grid
export const GRID_PIXEL_MIN_ZOOM_DEV = 8;   // device px/ô tối thiểu để hiện pixel-grid
export const GRID_MAJOR_MIN_PX = 6;          // khoảng cách tối thiểu 2 đường major
export const GRID_MAJOR_EVERY = 8;           // ô giữa 2 đường major

// Overlay
export const MARCHING_ANTS_PERIOD_MS = 120;
export const CHECKER_SIZE_DEVICE = 8;

// Tile / cache
export const TILE_SIZE = 256;                       // grid px
export const TILE_CACHE_THRESHOLD = 1024 * 1024;    // bật tile khi docPixels vượt ngưỡng

// Loop
export const TARGET_FRAME_MS = 16.6;
```

## 9.2 Bảng invariants (renderer)

| ID | Invariant | Nơi enforce |
|----|-----------|-------------|
| INV-RENDER-1 | Pixel bytes không nằm trong reactive graph Vue/Pinia (markRaw, ngoài store) | BufferStore, composable |
| INV-RENDER-2 | Backing store = `round(css*dpr)`; CSS size = viewport css | resize handler |
| INV-RENDER-3 | `imageSmoothingEnabled=false` khi vẽ pixel content (nearest) | blit |
| INV-RENDER-4 | Composite cache ở grid resolution; zoom/pan không invalidate nó | compositor, camera |
| INV-RENDER-5 | Overlay và content ở canvas riêng; đổi overlay không recomposite content | canvas stack |
| INV-RENDER-6 | Một RAF driver; chỉ vẽ khi dirty | render loop |
| INV-RENDER-7 | Mọi quy đổi toạ độ qua `CameraController`; không math rời rạc trong component | camera |
| INV-RENDER-8 | Zoom clamp `[ZOOM_MIN,ZOOM_MAX]`, anchor tại con trỏ | camera |
| INV-RENDER-BUF-1 | `ImageData` yêu cầu packed; `stride>width*4` phải repack | snapshotToImageData |
| INV-RENDER-BLEND-1 | Blend on-screen là gamma-space (Canvas 2D); export chính xác ở Rust | compositor |
| INV-RENDER-BLEND-2 | Layer vẽ đầu tiên dùng `source-over`; scratch ghi đè theo dr, không rò | compositor |
| INV-RENDER-CHK-1 | Checkerboard screen-space chỉ redraw khi resize/dpr/theme | bg layer |
| (kế thừa) INV-COORD-1/2, INV-VP-1, INV-LAYER-1 | xem `00-foundation` | core + renderer |

---

# 10. TypeScript interfaces (contract renderer)

Đặt trong `src/engine/renderer/`. Là bề mặt ổn định để backend (2D / worker / WebGL) thay thế lẫn nhau (INV-ARCH-3).

```ts
// ---------- Rect & camera ----------
export interface GridRect  { x: number; y: number; w: number; h: number } // pixel-grid, int
export interface ScreenRect{ x: number; y: number; w: number; h: number } // device px
export const FULL_GRID = Symbol('full-grid');

export interface CameraSnapshot {
  zoom: number; panX: number; panY: number;     // zoomCss + pan (grid)
  dpr: number; zoomDev: number;
  viewCssW: number; viewCssH: number;
}

// ---------- Layer stack đưa cho renderer (metadata, KHÔNG bytes) ----------
export interface RenderLayer {
  id: LayerId;
  opacity: number;      // 0..255 (00-foundation §5.5)
  blendMode: BlendMode; // §3.2
  visible: boolean;
}
export interface RenderDocument {
  width: number; height: number;    // pixel-grid space (INV-LIMIT: ≤ MAX_CANVAS_DIM)
  colorMode: ColorMode;             // 'rgba' | 'indexed'
  activeFrameId: FrameId;
  layers: RenderLayer[];            // z-order: [0] dưới cùng
}

// ---------- Overlay ----------
export interface GridStyle { colorLight: string; colorDark: string; widthDev: number; alpha: number }
export interface OverlayState {
  gridVisible: boolean;
  pixelPreview: boolean;
  brush?: BrushPreview;             // §7.3
  selection?: SelectionRecord;      // marquee (00-foundation §5.7)
  symmetry?: { axisX?: number; axisY?: number }; // trục đối xứng (grid space)
  cursorCell?: { px: number; py: number } | null;
}
export interface BrushPreview {
  cells: { px: number; py: number }[];
  color: Rgba8;
  outlineOnly: boolean;
}

// ---------- Thống kê hiệu năng ----------
export interface RenderStats {
  fps: number; lastFrameMs: number; compositeMs: number; blitMs: number;
  dirtyPixelsLastFrame: number; tilesRedrawn: number;
}

// ---------- Contract chính ----------
export interface IRenderer {
  readonly kind: RendererKind;
  readonly stats: Readonly<RenderStats>;

  /** Gắn 3 canvas (bg/content/overlay) vào container, tạo surfaces. */
  mount(container: HTMLElement, caps: RendererCaps): void;
  destroy(): void;

  /** Nạp/đổi cấu trúc document (kích thước, layer order/metadata). Full invalidate. */
  setDocument(doc: RenderDocument): void;

  /** Cập nhật raster mirror của 1 cel từ IPC snapshot (zero-copy khi packed). */
  setLayerRaster(layerId: LayerId, frameId: FrameId, snap: PixelSnapshot,
                 offset?: { x: number; y: number }): void;

  /** Cập nhật metadata layer (opacity/blend/visible/order) — không đụng bytes. */
  setLayers(layers: RenderLayer[]): void;

  /** Đánh dirty. rect = FULL_GRID hoặc undefined ⇒ toàn canvas. */
  invalidateComposite(rect?: GridRect | typeof FULL_GRID): void;
  invalidateContent(rect?: ScreenRect): void;
  invalidateOverlay(): void;

  /** Camera. */
  setViewport(vp: Viewport): void;
  getCamera(): CameraSnapshot;
  screenToGrid(cssX: number, cssY: number): { x: number; y: number };
  gridToScreen(gx: number, gy: number): { x: number; y: number };
  cellAt(cssX: number, cssY: number): { px: number; py: number };
  zoomAtCursor(cssX: number, cssY: number, factor: number): void;
  panBy(dxCss: number, dyCss: number): void;
  fit(pad?: number): void;

  /** Overlay state (grid/marquee/brush/cursor). */
  setOverlay(o: OverlayState): void;

  /** Viewport/DPR đổi. */
  resize(cssW: number, cssH: number, dpr: number): void;

  /** Lấy composite hiện tại (dùng cho thumbnail/minimap/export preview). */
  snapshotComposite(): ImageData;
}
```

Compositor tách riêng để tái dùng cho Seamless Preview (`05-tileset-spritesheet`) và thumbnail:

```ts
export interface ICompositor {
  composite(dirty: GridRect | typeof FULL_GRID): void;   // §3.3
  readonly surface: RenderSurface;                       // composite cache (grid res)
}
```

Backend baseline: `class CanvasRenderer2D implements IRenderer`. Backend worker: `class Canvas2DWorkerRenderer implements IRenderer`. Backend GPU tương lai (plugin): `class WebglRenderer implements IRenderer`. Caller (Vue component, tool) chỉ phụ thuộc `IRenderer`.

---

# 11. Luồng dữ liệu end-to-end (tóm tắt)

```
IMPORT/CONVERT (01-image-pipeline, Rust)
   │ PixelBuffer canonical (RGBA8, straight)
   ▼ IPC binary channel (08-ipc-contract): PixelBufferHeader(JSON) + bytes(ArrayBuffer)
setLayerRaster(): snapshotToImageData() → LayerRaster (markRaw, ngoài Pinia)
   │ invalidateComposite(fullOrRect) + invalidateContent
   ▼
RAF frame: composite(dirtyRect) [grid res, cache]  →  blit(scale nearest, cull)  →  overlay
   ▲                                                                              │
   │ EDIT (tool): ghi trực tiếp LayerRaster.imageData vùng nhỏ                    │ cursor/marquee
   │ + gửi Command tới Rust (03-undo-history) để cập nhật canonical               ▼
   └────────────── invalidateComposite(strokeBBox) ────────────── invalidateOverlay()
```

Quan hệ với `03-undo-history`: khi `apply`/`undo` một `Command` ở Rust trả về vùng thay đổi, frontend cập nhật `LayerRaster` tương ứng (từ snapshot vùng đó) và `invalidateComposite(changedRect)`. Renderer **không** biết Command Pattern — nó chỉ nhận raster mới + dirty rect.

Quan hệ với chế độ `indexed` (`04-palette-system`): frontend luôn render từ raster **RGBA8** (đã giải-index sẵn bởi Rust khi gửi snapshot). Đổi palette ⇒ Rust gửi lại snapshot ⇒ `invalidateComposite(FULL_GRID)`.

---

# 12. Phụ lục: renderer như plugin (INV-ARCH-3)

Để một plugin renderer (ví dụ GPU/WebGL, hoặc renderer chuyên cho Seamless Preview) thay/bổ sung mà không đụng core:

1. Plugin implement `IRenderer` (hoặc `ICompositor` nếu chỉ thay tầng composite). Core chọn backend qua `pickRenderer()` / cấu hình.
2. Plugin **không** thêm biến thể vào `BlendMode` core (enum đóng — `00-foundation §10`). Blend "lạ" (vd `subtract` GPU, hoặc mode riêng) khai báo trong metadata namespaced của plugin và tự composite; nếu backend hiện tại không hỗ trợ, hiển thị badge + fallback per-pixel (§3.5).
3. Plugin dùng lại `CameraController`, `BufferStore`, `GridRect`/`ScreenRect`, và hệ toạ độ `00-foundation §3` — không định nghĩa hệ toạ độ riêng (giữ INV-COORD-1/2).
4. Mọi surface plugin tạo vẫn là `<canvas>` (2D/webgl2/webgpu) — giữ INV-ARCH-2 (không DOM-per-pixel).

Chi tiết hợp đồng plugin: xem `07-plugin-system`. Danh mục Tauri command chuyển snapshot/dirty: xem `08-ipc-contract`.
