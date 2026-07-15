# PixelForge — Đặc tả bổ sung: Pinia State Management Architecture

> Mã tài liệu: `09-state-management`
> Trạng thái: Draft 1.0 — đặc tả **bổ sung** (supplementary) cho tầng frontend state
> Đối tượng đọc: engineer frontend (Vue 3 + TypeScript + Pinia), tác giả plugin đóng góp store/panel.
> Nguồn sự thật về kiểu dữ liệu: `00-foundation` (khi mâu thuẫn, `00-foundation` thắng).

Tài liệu này đặc tả **kiến trúc quản lý state ở frontend** bằng Pinia: danh mục store, state shape, getters/actions, phối hợp cross-store, mô hình reactivity cho pixel buffer lớn, persistence, và cách tích hợp với **Undo System** (`03-undo-history`) cùng **lớp API Tauri** (`08-ipc-contract`).

Tham chiếu chéo:

| Doc | Liên quan phần |
|-----|----------------|
| `00-foundation` | §3 Coordinate, §5 Core types (Document/Layer/Palette/Tile/Viewport/Command), §5.4 PixelBuffer, §5.12 IPC map, §8 Error, §9 Limits |
| `01-image-pipeline` | Convert/Quantize/Dither — nguồn của `documentStore` sau import |
| `02-canvas-renderer` | Renderer tiêu thụ `canvasStore.revision` + `pixelCache` |
| `03-undo-history` | `historyStore` là mirror của History trong Rust; `CommandRecord` |
| `04-palette-system` | `paletteStore` ops (Extract/Merge/Replace/Sort) |
| `05-tileset-spritesheet` | `tilesetStore` |
| `06-export` | `exportStore` |
| `07-plugin-system` | `pluginStore`, quy tắc plugin đóng góp store |
| `08-ipc-contract` | Chữ ký Tauri command mà actions gọi |

---

# 1. Mục đích & phạm vi

Mục tiêu:

1. Chốt **ranh giới sở hữu dữ liệu** giữa các store — mỗi slice của Document thuộc đúng một store, không nhân bản.
2. Định nghĩa **state shape** (interface TS) cho 12 store, cùng getters/actions chính và ràng buộc.
3. Đặc tả **mô hình reactivity** an toàn với pixel buffer lớn (không đưa bytes/ImageData vào reactive state).
4. Quy định **cơ chế phối hợp cross-store**, tránh circular dependency và duplicate state.
5. Mô tả tích hợp **Undo** (transaction bọc nhiều store) và **lớp API Tauri** (typed invoke + error normalization).
6. Xác định **persistence**: cái gì lưu, ở đâu, bằng cơ chế nào.

Ngoài phạm vi: thuật toán render (`02`), thuật toán ảnh (`01`), danh mục command đầy đủ (`03`), chữ ký IPC đầy đủ (`08`).

## 1.1 Nguyên tắc kiến trúc state (kế thừa + bổ sung)

Kế thừa từ `00-foundation`:

- **INV-ARCH-1**: pixel buffer canonical sống ở Rust. Frontend **không** giữ bản sao ghi được của pixel data ngoài phạm vi một thao tác vẽ đang diễn ra.
- **INV-ARCH-2**: Canvas là renderer duy nhất. Store không render DOM-pixel.
- **INV-ARCH-3**: mọi tính năng mô hình hoá được như plugin ⇒ store phải mô-đun, không hard-code tính năng cụ thể vào core store.

Bổ sung riêng cho tầng state (đánh số `INV-STATE-*`, kiểm chứng được — xem bảng tổng hợp §11):

- **INV-STATE-1 (Single source of truth)**: Rust `Document` là nguồn chân lý. Store frontend là **projection/cache**. Khi nghi ngờ lệch, store **re-hydrate** từ Rust, không "sửa tại chỗ" để đoán.
- **INV-STATE-2 (Disjoint ownership)**: mỗi field của Document/Project do **đúng một store** sở hữu (§3.1). Store khác chỉ đọc qua getter/action, không copy.
- **INV-STATE-3 (No raw pixels in reactive state)**: bytes RGBA8, `ImageData`, `ImageBitmap`, `OffscreenCanvas`, `ArrayBuffer`, `TypedArray` **không bao giờ** nằm trong `ref`/`reactive` deep. Chỉ metadata (`PixelBufferHeader`, cờ, `revision`) là reactive (§4).
- **INV-STATE-4 (Mutation qua action)**: mọi thay đổi document-data đi qua action; action gọi lớp API Tauri; UI **không** gọi `invoke` trực tiếp.
- **INV-STATE-5 (Undo bao trọn)**: mọi mutation làm thay đổi Document phải nằm trong một `Command`/transaction (§7); state thay đổi ngoài history chỉ được phép cho dữ liệu **không thuộc Document** (tool options, UI, settings, viewport ephemeral).

---

# 2. Tổng quan store & sở hữu dữ liệu

## 2.1 Danh mục 12 store

| Store | id | Sở hữu (persist) | Sở hữu (ephemeral) | Persist qua |
|-------|-----|------------------|--------------------|-------------|
| `documentStore` | `document` | `canvas`, `layers`, `frames`, `cels` (metadata), `metadata`, mirror `idAllocator.nextId` | `activeLayerId`, `activeFrameId`, `isHydrated` | Project (`.pixelforge`) qua Rust |
| `canvasStore` (canvas/viewport) | `canvas` | `Viewport` slice (`zoom/pan/grid/pixelPreview`) | `dpr`, `viewportSize`, `revision`, dirty rects, `pixelCache` (non-reactive) | Project (Viewport) qua Rust |
| `toolStore` | `tool` | — | `activeTool`, `options`, `primaryColor`, `secondaryColor`, `isDrawing` | Một phần vào Settings (defaults) |
| `paletteStore` | `palette` | `palettes`, `activePaletteId` | `selectedEntryId` | Project qua Rust |
| `tilesetStore` | `tileset` | `tilesets` | `activeTilesetId`, `activeTileId` | Project qua Rust |
| `selectionStore` | `selection` | `selection` (SelectionRecord) | `mode`, `inProgress`, `floatingBuffer?` | Project (tuỳ chọn) qua Rust |
| `historyStore` | `history` | — (History persist trong project bởi Rust) | mirror stack labels, `canUndo/Redo`, `transactionDepth` | (autosave qua Rust) |
| `uiStore` | `ui` | layout/panel/theme | modals, toasts, `activeWorkspace` transient | localStorage (persistedstate) |
| `settingsStore` | `settings` | toàn bộ preferences | — | Tauri store (config dir) |
| `projectStore` | `project` | `path`, `recentProjects` | `isDirty`, `isSaving`, autosave timer | `recentProjects` → Tauri store |
| `exportStore` | `export` | last export config per target | `progress`, `isExporting` | Settings (defaults) |
| `pluginStore` | `plugin` | enabled set + config | registry (tools/panels/commands) | Tauri store |

**Logical Document = union các slice persist của** `documentStore + canvasStore(Viewport) + paletteStore + tilesetStore + selectionStore`. `projectStore` điều phối serialize/deserialize toàn khối này qua Rust (§7, §9).

## 2.2 Đồ thị phụ thuộc (chiều gọi action)

```
                         ┌─────────────┐
                         │  uiStore    │◀── toast/error từ mọi nơi
                         └─────▲───────┘
                               │ pushError/pushToast
   ┌────────────┐        ┌─────┴───────┐        ┌──────────────┐
   │ settings   │───────▶│  toolStore  │───────▶│ paletteStore │
   │  Store     │defaults └─────┬───────┘ color  └──────┬───────┘
   └────────────┘               │ stroke                │ ops
                                ▼                        ▼
   ┌────────────┐        ┌─────────────┐        ┌──────────────┐
   │ projectStore│──────▶│ historyStore│◀───────│ tilesetStore │
   │ (load/save) │hydrate│ (transaction)│ commit └──────────────┘
   └─────┬───────┘        └─────┬───────┘                ▲
         │ hydrate all          │ apply effect           │ commit
         ▼                      ▼                         │
   ┌──────────────────────────────────────────────────────────┐
   │ documentStore  ◀── canvasStore(revision/cache) ── selectionStore │
   └──────────────────────────────────────────────────────────┘
         │
         ▼  (tất cả actions gọi xuống)
   ┌────────────────────────────────────────────────┐
   │  api/*  →  invokeSafe  →  Tauri  →  Rust Engine  │  (§8)
   └────────────────────────────────────────────────┘
   pluginStore: đăng ký tool/panel/command; chạy plugin qua historyStore.transaction + api
```

**Quy tắc chống circular dependency (INV-STATE-6)**: một store **được phép** `use<Other>Store()` **bên trong action** (lazy, gọi khi cần) nhưng **không** ở top-level module. Không store nào ghi trực tiếp state store khác — chỉ gọi action của nó. Chiều mũi tên trên là một DAG cho các phụ thuộc top-level; phụ thuộc "ngược" (ví dụ documentStore cần báo canvasStore invalidate) thực hiện qua **event/lazy call trong action**, không tạo import vòng ở module scope.

---

# 3. Mô hình Reactivity cho pixel buffer lớn

Đây là quyết định kiến trúc quan trọng nhất của tầng state, trực tiếp thi hành **INV-ARCH-1/2** và **INV-STATE-3**.

## 3.1 Vì sao KHÔNG đưa buffer/ImageData vào reactive state

Vue 3 reactivity dựng trên `Proxy`: khi bạn đưa một object vào `reactive()`/`ref()`, Vue bọc **đệ quy** mọi property lồng nhau bằng Proxy và theo dõi dependency ở mọi lần đọc/ghi. Với pixel data điều này là thảm hoạ:

| Vấn đề | Hệ quả cụ thể |
|--------|----------------|
| Đệ quy proxy trên mảng lớn | Một canvas 256×144 RGBA8 = 147 456 byte; `4096²` = 67 MB. `reactive` cố bọc/track từng phần tử ⇒ chi phí khởi tạo và bộ nhớ khổng lồ. |
| Dep-tracking mỗi truy cập pixel | Vòng lặp vẽ/blit đọc hàng triệu phần tử; mỗi `get` qua Proxy trap ⇒ chậm 10–100×. |
| Trigger effect quá mức | Ghi 1 pixel có thể kích hoạt hàng loạt watcher/computed phụ thuộc mảng ⇒ re-render dây chuyền. |
| Structured clone/devtools | Pinia devtools cố serialize snapshot state ⇒ đóng băng UI khi state chứa MB pixel. |
| TypedArray không hợp Proxy | `Uint8ClampedArray`, `ArrayBuffer`, `ImageBitmap`, `OffscreenCanvas` không có ngữ nghĩa reactive hữu ích; proxy chỉ gây lỗi/chậm. |

Thêm nữa, đưa bytes vào frontend-state **vi phạm INV-ARCH-1** (frontend giữ bản sao ghi được của pixel canonical). Nguồn chân lý là Rust.

## 3.2 Chiến lược: metadata reactive + pixel cache non-reactive + revision counter

Nguyên tắc: **chỉ metadata là reactive; bytes sống trong cache non-reactive; đồng bộ render qua một `revision` counter.**

```ts
// stores/internal/pixelCache.ts  — NẰM NGOÀI Pinia, không reactive.
import { markRaw } from 'vue';
import type { LayerId, FrameId, PixelBufferHeader } from '@/types/core';

export interface CelSnapshot {
  header: PixelBufferHeader;      // metadata nhỏ (width/height/stride/format)
  bitmap: ImageBitmap;            // để blit nhanh lên Canvas 2D / WebGL
  bytes?: Uint8ClampedArray;      // chỉ giữ khi FE cần đọc pixel (vd Picker fallback)
}

const key = (l: LayerId, f: FrameId): string => `${l}:${f}`;

/**
 * Cache pixel theo (layerId, frameId).
 * - Map thường (không phải reactive).
 * - Giá trị markRaw ⇒ Vue KHÔNG bao giờ proxy nếu lỡ tham chiếu từ state.
 * - Renderer đọc trực tiếp; store chỉ giữ `revision` reactive để báo "có thay đổi".
 */
class PixelCache {
  private map = new Map<string, CelSnapshot>();
  get(l: LayerId, f: FrameId): CelSnapshot | undefined { return this.map.get(key(l, f)); }
  put(l: LayerId, f: FrameId, snap: CelSnapshot): void { this.map.set(key(l, f), markRaw(snap)); }
  invalidate(l: LayerId, f: FrameId): void {
    const k = key(l, f); this.map.get(k)?.bitmap.close?.(); this.map.delete(k);
  }
  clear(): void { for (const s of this.map.values()) s.bitmap.close?.(); this.map.clear(); }
}

export const pixelCache = new PixelCache(); // singleton toàn app, ngoài Pinia
```

Trong `canvasStore`, mọi thứ "nặng" dùng `shallowRef` / plain, chỉ `revision` là `ref` số:

```ts
// Reactive: chỉ những gì rẻ và cần trigger render.
const revision = ref(0);                       // counter đơn điệu; renderer watch
const dpr = ref(window.devicePixelRatio || 1);
const viewportSize = shallowRef({ w: 0, h: 0 }); // gán cả object mới ⇒ 1 trigger

// Dirty rects: mảng thô, KHÔNG reactive-deep. Renderer drain trong rAF.
let dirtyRects: Rect[] = [];                   // module-scoped raw
function markCellsDirty(rect: Rect): void { dirtyRects.push(rect); revision.value++; }
function drainDirty(): Rect[] { const d = dirtyRects; dirtyRects = []; return d; }
```

Renderer (`02-canvas-renderer`) **không** watch bytes; nó watch `revision`:

```ts
// Trong component Canvas (setup)
watch(() => canvas.revision, () => scheduleRender());   // chỉ 1 số nguyên
function scheduleRender() { if (!raf) raf = requestAnimationFrame(renderFrame); }
function renderFrame() {
  raf = 0;
  const rects = canvas.drainDirty();               // vùng cần blit lại
  for (const layer of document.layers) {           // metadata reactive
    if (!layer.visible) continue;
    const snap = pixelCache.get(layer.id, document.activeFrameId); // non-reactive
    if (snap) ctx.drawImage(snap.bitmap, ...);
  }
}
```

## 3.3 Bảng: đâu là reactive, đâu là raw

| Dữ liệu | Cơ chế | Reactive? | Lý do |
|---------|--------|-----------|-------|
| `layers[]`, `frames[]`, `palettes[]`, `tilesets[]` (metadata) | `ref<T[]>` | Có (deep) | Nhỏ, UI panel bind trực tiếp |
| `CelRecord[]` (offset/asset/empty) | `ref` | Có | Metadata, không chứa bytes |
| `PixelBufferHeader` | trong `CelSnapshot` | Không cần deep | Đọc lúc render |
| Bytes RGBA8 / `Uint8ClampedArray` | `pixelCache` (markRaw) | **Không** | INV-STATE-3, quá lớn |
| `ImageBitmap` / `ImageData` | `pixelCache` (markRaw) | **Không** | Không có nghĩa reactive; tốn |
| `revision` | `ref<number>` | Có | Tín hiệu render duy nhất |
| `viewport.zoom/pan` | `ref<number>` | Có | Nhỏ, UI hiển thị % zoom |
| Dirty rects | mảng thô | **Không** | Đổi mỗi pixel; chỉ bump revision |
| In-progress stroke scratch | `OffscreenCanvas` (markRaw) | **Không** | Vùng vẽ tạm, xem §3.4 |

## 3.4 Ngoại lệ hợp lệ: scratch buffer khi đang vẽ

INV-ARCH-1 cho phép frontend giữ pixel ghi được **trong phạm vi một thao tác vẽ đang diễn ra**. Ta khai thác điều này để có phản hồi tức thời (không round-trip Rust mỗi lần di chuột):

1. `beginStroke`: tạo `OffscreenCanvas` scratch (markRaw) đúng kích thước cel active.
2. `extendStroke`: vẽ preview stroke vào scratch bằng Canvas 2D API cục bộ; renderer composite `scratch` **đè** lên bitmap cel active. Bump `revision`. Không gọi Rust.
3. `endStroke`: gom stroke thành `PixelPatch` (danh sách `PixelDelta`) hoặc chỉ gửi các điểm; gọi Rust command **một lần**, Rust ghi vào buffer canonical + push History. Nhận lại vùng dirty; invalidate + re-fetch snapshot cel; xoá scratch.

Scratch **không** phải nguồn chân lý và bị huỷ khi commit — không vi phạm INV-ARCH-1.

---

# 4. Đặc tả từng store

Quy ước: dùng **setup-store** (`defineStore(id, () => {...})`) để dễ dùng `shallowRef`/`markRaw`/`computed`. Kiểu core (`Rgba8`, `LayerId`, `Palette`...) import từ `@/types/core` (mirror `00-foundation §5`). Hằng số (`ZOOM_MIN`, `MAX_PALETTE_COLORS`...) từ `@/types/limits` (mirror `00-foundation §9`).

## 4.1 `documentStore` — spine của Document

**Mục đích**: giữ khung xương metadata của Document (canvas, layers, frames, cels-metadata, active selectors, document metadata, mirror nextId). **Không** chứa pixel bytes.

```ts
import type {
  CanvasSpec, Layer, Frame, CelRecord, DocumentMetadata,
  LayerId, FrameId, BlendMode,
} from '@/types/core';

export interface DocumentStateShape {
  canvas: CanvasSpec;
  layers: Layer[];              // z-order: index 0 = dưới cùng (INV-LAYER-1)
  frames: Frame[];              // >= 1 (INV-DOC-1)
  cels: CelRecord[];            // metadata; pixel qua pixelCache/IPC
  metadata: DocumentMetadata;
  nextId: number;               // mirror IdAllocator.nextId (read-only ở FE)
  activeLayerId: LayerId | null;
  activeFrameId: FrameId | null;
  isHydrated: boolean;
}
```

```ts
export const useDocumentStore = defineStore('document', () => {
  const canvas = ref<CanvasSpec>({ width: 0, height: 0, colorMode: 'rgba' });
  const layers = ref<Layer[]>([]);
  const frames = ref<Frame[]>([]);
  const cels = ref<CelRecord[]>([]);
  const metadata = ref<DocumentMetadata>(emptyMeta());
  const nextId = ref(1);
  const activeLayerId = ref<LayerId | null>(null);
  const activeFrameId = ref<FrameId | null>(null);
  const isHydrated = ref(false);

  // --- Getters ---
  const activeLayer = computed(() =>
    layers.value.find(l => l.id === activeLayerId.value) ?? null);
  const activeFrame = computed(() =>
    frames.value.find(f => f.id === activeFrameId.value) ?? null);
  const layerById = computed(() => new Map(layers.value.map(l => [l.id, l])));
  const isEditableTarget = computed(() =>
    !!activeLayer.value && activeLayer.value.visible && !activeLayer.value.locked);
  const celFor = (l: LayerId, f: FrameId) =>
    cels.value.find(c => c.layerId === l && c.frameId === f) ?? null;

  // --- Actions (mutation document-data ⇒ đều qua history + api) ---

  /** Nạp toàn bộ mirror từ ProjectFile do Rust trả về (§7, §8). */
  function hydrate(dto: DocumentDto): void {
    canvas.value = dto.canvas;
    layers.value = dto.layers;
    frames.value = dto.frames;
    cels.value = dto.cels;
    metadata.value = dto.metadata;
    nextId.value = dto.idAllocator.nextId;
    activeLayerId.value = layers.value.at(-1)?.id ?? null; // layer trên cùng
    activeFrameId.value = frames.value[0]?.id ?? null;
    isHydrated.value = true;
    // Slice khác được projectStore phân phối cho các store tương ứng.
    pixelCache.clear(); // buộc re-fetch snapshot theo yêu cầu
    useCanvasStore().bumpRevision();
  }

  /** Đọc lại spine từ Rust khi nghi lệch (INV-STATE-1). */
  async function rehydrate(): Promise<void> {
    const dto = await documentApi.getDocumentMeta(); // metadata-only, không bytes
    hydrate(dto);
  }

  function setActiveLayer(id: LayerId): void {
    if (layerById.value.has(id)) activeLayerId.value = id;
  }

  /** Thêm layer — bọc trong 1 command qua historyStore. */
  async function addLayer(name = 'Layer'): Promise<void> {
    await useHistoryStore().transaction('Add Layer', async () => {
      const at = layers.value.length; // trên cùng
      const layer = await documentApi.addLayer({ name, at });
      layers.value.splice(at, 0, layer);       // optimistic mirror
      nextId.value = Math.max(nextId.value, layer.id + 1);
      activeLayerId.value = layer.id;
    });
  }

  async function removeLayer(id: LayerId): Promise<void> {
    if (layers.value.length <= 1) throw invalidArg('cannot-remove-last-layer'); // INV-DOC-1
    await useHistoryStore().transaction('Remove Layer', async () => {
      await documentApi.removeLayer(id);
      layers.value = layers.value.filter(l => l.id !== id);
      // cel & pixelCache liên quan invalidate
      const af = activeFrameId.value!;
      pixelCache.invalidate(id, af);
      cels.value = cels.value.filter(c => c.layerId !== id);
      if (activeLayerId.value === id) activeLayerId.value = layers.value.at(-1)!.id;
      // tilesetStore phải kiểm tra reference (cross-store, §6)
      useTilesetStore().onLayerRemoved(id);
    });
  }

  async function setLayerProps(id: LayerId, patch: Partial<LayerProps>): Promise<void> {
    await useHistoryStore().transaction('Set Layer Props', async () => {
      const updated = await documentApi.setLayerProps(id, patch);
      const i = layers.value.findIndex(l => l.id === id);
      if (i >= 0) layers.value[i] = updated;
      useCanvasStore().bumpRevision(); // opacity/visible/blend đổi ⇒ render lại
    });
  }

  async function reorderLayer(id: LayerId, to: number): Promise<void> {
    await useHistoryStore().transaction('Reorder Layer', async () => {
      await documentApi.reorderLayer(id, to);
      const i = layers.value.findIndex(l => l.id === id);
      const [l] = layers.value.splice(i, 1);
      layers.value.splice(to, 0, l);
      useCanvasStore().bumpRevision();
    });
  }

  return {
    canvas, layers, frames, cels, metadata, nextId,
    activeLayerId, activeFrameId, isHydrated,
    activeLayer, activeFrame, layerById, isEditableTarget, celFor,
    hydrate, rehydrate, setActiveLayer, addLayer, removeLayer,
    setLayerProps, reorderLayer,
  };
});
```

**Ràng buộc**:
- INV-DOC-1: `layers.length >= 1 && frames.length >= 1` — `removeLayer` từ chối xoá layer cuối.
- INV-LAYER-1: thứ tự `layers` là z-order; mọi reorder giữ semantics index-0-dưới-cùng.
- INV-STATE-1: `nextId` chỉ là mirror; ID thật cấp bởi Rust `IdAllocator`. FE không tự sinh ID (INV-ID-1).
- Mọi action đổi document-data đều bọc `historyStore.transaction` (INV-STATE-5).

## 4.2 `canvasStore` (canvas/viewport) — camera + render state

**Mục đích**: sở hữu slice `Viewport` (persist vào project, `00-foundation §5.8`) và toàn bộ **render state ephemeral** (dpr, viewport size, `revision`, dirty rects, quản lý `pixelCache`). Cung cấp quy đổi toạ độ (`00-foundation §3.2`).

```ts
export interface ViewportSlice {          // persist trong project.json
  zoom: number;                            // zoomCss, ∈ [ZOOM_MIN, ZOOM_MAX] (INV-VP-1)
  panX: number; panY: number;              // pixel-grid ánh xạ tới screen (0,0)
  gridVisible: boolean;
  pixelPreview: boolean;
}
```

```ts
export const useCanvasStore = defineStore('canvas', () => {
  // Viewport slice (persist)
  const zoom = ref(8); const panX = ref(0); const panY = ref(0);
  const gridVisible = ref(true); const pixelPreview = ref(false);

  // Render state (ephemeral)
  const dpr = ref(window.devicePixelRatio || 1);
  const viewportSize = shallowRef({ w: 0, h: 0 });   // device px của <canvas>
  const revision = ref(0);
  let dirty: Rect[] = [];

  // Getters
  const zoomDevice = computed(() => zoom.value * dpr.value); // §3.2 foundation
  const zoomPercent = computed(() => Math.round(zoom.value * 100));

  // Quy đổi screen → cell (00-foundation §3.2, INV-COORD-2)
  function screenToCell(sx: number, sy: number) {
    return {
      px: Math.floor(panX.value + sx / zoomDevice.value),
      py: Math.floor(panY.value + sy / zoomDevice.value),
    };
  }
  function cellToScreen(px: number, py: number) {
    return { x: (px - panX.value) * zoomDevice.value, y: (py - panY.value) * zoomDevice.value };
  }

  // Actions
  function bumpRevision() { revision.value++; }
  function markDirty(rect: Rect) { dirty.push(rect); revision.value++; }
  function drainDirty(): Rect[] { const d = dirty; dirty = []; return d; }
  function invalidateCel(l: LayerId, f: FrameId) { pixelCache.invalidate(l, f); revision.value++; }

  function setZoom(next: number, anchor?: { x: number; y: number }) {
    const z = Math.min(Math.max(next, ZOOM_MIN), ZOOM_MAX); // INV-VP-1
    if (anchor) { // zoom quanh điểm dưới con trỏ: giữ cell dưới anchor cố định
      const before = screenToCell(anchor.x, anchor.y);
      zoom.value = z;
      const after = screenToCell(anchor.x, anchor.y);
      panX.value += before.px - after.px;
      panY.value += before.py - after.py;
    } else { zoom.value = z; }
    revision.value++;
  }
  function panBy(dxDevice: number, dyDevice: number) {
    panX.value -= dxDevice / zoomDevice.value;
    panY.value -= dyDevice / zoomDevice.value;
    revision.value++;
  }
  function toViewportRecord(): ViewportSlice {
    return { zoom: zoom.value, panX: panX.value, panY: panY.value,
             gridVisible: gridVisible.value, pixelPreview: pixelPreview.value };
  }
  function hydrateViewport(v: ViewportSlice) {
    zoom.value = v.zoom; panX.value = v.panX; panY.value = v.panY;
    gridVisible.value = v.gridVisible; pixelPreview.value = v.pixelPreview;
    revision.value++;
  }

  /** Lấy snapshot pixel của một cel từ Rust (binary channel, §8.3 foundation). */
  async function ensureCelSnapshot(l: LayerId, f: FrameId): Promise<void> {
    if (pixelCache.get(l, f)) return;
    const { header, bytes } = await documentApi.getCelSnapshot(l, f); // ArrayBuffer
    const data = new ImageData(new Uint8ClampedArray(bytes), header.width, header.height);
    const bitmap = await createImageBitmap(data);
    pixelCache.put(l, f, { header, bitmap });
    revision.value++;
  }

  return { zoom, panX, panY, gridVisible, pixelPreview, dpr, viewportSize, revision,
    zoomDevice, zoomPercent, screenToCell, cellToScreen, bumpRevision, markDirty,
    drainDirty, invalidateCel, setZoom, panBy, toViewportRecord, hydrateViewport,
    ensureCelSnapshot };
});
```

**Ràng buộc**:
- INV-VP-1: `zoom` clamp `[ZOOM_MIN=0.01, ZOOM_MAX=64]`. dpr **không** persist (renderer nhân runtime).
- INV-STATE-3: `pixelCache` non-reactive; `bytes`/`ImageBitmap` không vào ref.
- Đổi zoom/pan **không** vào history (không thuộc Document data mà UI/session state — nhưng slice Viewport vẫn persist vào project để khôi phục phiên).

## 4.3 `toolStore` — công cụ vẽ & màu hiện hành

**Mục đích**: trạng thái tương tác của Pixel Editor (`README §7`). Không chứa pixel; điều phối stroke.

```ts
export type ToolId =
  | 'pencil' | 'eraser' | 'bucket' | 'picker' | 'line'
  | 'rectangle' | 'circle' | 'selection' | 'move' | 'flip' | 'rotate';

export type SymmetryMode = 'none' | 'x' | 'y' | 'xy';

export interface ToolOptions {
  brushSize: number;        // 1..64 cạnh vuông (pixel-grid)
  shapeFill: boolean;       // rectangle/circle: fill vs outline
  bucketTolerance: number;  // 0..255 (ΔE hoặc RGBA threshold)
  bucketContiguous: boolean;// flood-fill liền vùng vs toàn ảnh
  mirrorX: boolean; mirrorY: boolean; // Mirror
  symmetry: SymmetryMode;             // Symmetry
  snapToGrid: boolean;                // Snap
}

export interface ToolStateShape {
  activeTool: ToolId;
  previousTool: ToolId | null;   // temp-switch (space=pan, alt=picker)
  options: ToolOptions;
  primaryColor: Rgba8;
  secondaryColor: Rgba8;
  isDrawing: boolean;
}
```

```ts
export const useToolStore = defineStore('tool', () => {
  const activeTool = ref<ToolId>('pencil');
  const previousTool = ref<ToolId | null>(null);
  const options = ref<ToolOptions>({ brushSize: 1, shapeFill: false, bucketTolerance: 0,
    bucketContiguous: true, mirrorX: false, mirrorY: false, symmetry: 'none', snapToGrid: false });
  const primaryColor = ref<Rgba8>({ r: 0, g: 0, b: 0, a: 255 });
  const secondaryColor = ref<Rgba8>({ r: 255, g: 255, b: 255, a: 255 });
  const isDrawing = ref(false);

  // Scratch cho stroke (markRaw, không reactive) — §3.4
  let scratch: OffscreenCanvas | null = null;
  let strokePoints: StrokePoint[] = [];

  const usesColor = computed(() => activeTool.value !== 'picker' && activeTool.value !== 'move');

  function setTool(t: ToolId) { previousTool.value = activeTool.value; activeTool.value = t; }
  function pushTempTool(t: ToolId) { if (activeTool.value !== t) { previousTool.value = activeTool.value; activeTool.value = t; } }
  function popTempTool() { if (previousTool.value) { activeTool.value = previousTool.value; previousTool.value = null; } }

  function setPrimaryColor(c: Rgba8) { primaryColor.value = c; }
  function swapColors() { const t = primaryColor.value; primaryColor.value = secondaryColor.value; secondaryColor.value = t; }

  // --- Stroke lifecycle (§3.4) ---
  function beginStroke(px: number, py: number) {
    const doc = useDocumentStore();
    if (!doc.isEditableTarget) return;      // layer khoá/ẩn ⇒ bỏ
    isDrawing.value = true;
    strokePoints = [{ px, py }];
    scratch = markRaw(createScratchFor(doc.activeLayer!.id, doc.activeFrameId!));
    paintPreview();                          // vẽ vào scratch cục bộ
  }
  function extendStroke(px: number, py: number) {
    if (!isDrawing.value) return;
    strokePoints.push({ px, py });
    paintPreview();
    useCanvasStore().markDirty(strokeBounds()); // chỉ bump revision + vùng dirty
  }
  async function endStroke() {
    if (!isDrawing.value) return;
    isDrawing.value = false;
    const doc = useDocumentStore();
    const layerId = doc.activeLayer!.id, frameId = doc.activeFrameId!;
    // Commit 1 lần xuống Rust; Rust ghi buffer canonical + push History.
    await useHistoryStore().transaction(labelFor(activeTool.value), async () => {
      const effect = await documentApi.applyStroke({
        layerId, frameId, tool: activeTool.value,
        color: primaryColor.value, options: options.value, points: strokePoints,
      });
      // Đồng bộ lại snapshot vùng bị đổi (INV-STATE-1)
      useCanvasStore().invalidateCel(layerId, frameId);
      await useCanvasStore().ensureCelSnapshot(layerId, frameId);
      applyDirty(effect.dirtyRects);
    });
    scratch = null; strokePoints = [];
  }
  function loadDefaults(s: Partial<ToolOptions>) { Object.assign(options.value, s); }

  return { activeTool, previousTool, options, primaryColor, secondaryColor, isDrawing,
    usesColor, setTool, pushTempTool, popTempTool, setPrimaryColor, swapColors,
    beginStroke, extendStroke, endStroke, loadDefaults };
});
```

**Ràng buộc**:
- Chỉ vẽ khi `documentStore.isEditableTarget` (layer visible + không locked).
- Toàn bộ stroke ⇒ **một** `Command` (merge trong Rust, `00-foundation §5.11 merge()`). Undo một lần huỷ cả nét (INV-CMD-1).
- `primaryColor` là **nguồn màu vẽ**; đồng bộ từ `paletteStore` (§6.1).
- Tool state **không** persist vào project; một số `options` mặc định lấy từ `settingsStore`.

## 4.4 `paletteStore`

**Mục đích**: sở hữu `palettes` + `activePaletteId` (`00-foundation §5.3`), điều phối ops của `04-palette-system`.

```ts
export interface PaletteStateShape {
  palettes: Palette[];               // <= MAX_PALETTES (64)
  activePaletteId: PaletteId | null;
  selectedEntryId: PaletteEntryId | null;
}
```

```ts
export const usePaletteStore = defineStore('palette', () => {
  const palettes = ref<Palette[]>([]);
  const activePaletteId = ref<PaletteId | null>(null);
  const selectedEntryId = ref<PaletteEntryId | null>(null);

  const activePalette = computed(() =>
    palettes.value.find(p => p.id === activePaletteId.value) ?? null);
  const colors = computed<Rgba8[]>(() => activePalette.value?.entries.map(e => e.color) ?? []);
  const selectedColor = computed<Rgba8 | null>(() =>
    activePalette.value?.entries.find(e => e.id === selectedEntryId.value)?.color ?? null);
  const isFull = computed(() => (activePalette.value?.entries.length ?? 0) >= MAX_PALETTE_COLORS);

  function hydrate(list: Palette[], active: PaletteId | null) {
    palettes.value = list; activePaletteId.value = active;
    selectedEntryId.value = activePalette.value?.entries[0]?.id ?? null;
  }
  function setActivePalette(id: PaletteId) { activePaletteId.value = id; }

  /** Chọn swatch ⇒ đồng thời set màu vẽ (cross-store, §6.1). */
  function selectEntry(id: PaletteEntryId) {
    selectedEntryId.value = id;
    const c = activePalette.value?.entries.find(e => e.id === id)?.color;
    if (c) useToolStore().setPrimaryColor(c);
  }

  async function replaceColor(entryId: PaletteEntryId, next: Rgba8) {
    await useHistoryStore().transaction('Replace Color', async () => {
      const result = await paletteApi.replaceColor({ paletteId: activePaletteId.value!, entryId, next });
      applyPaletteResult(result);   // cập nhật mirror palette
      // colorMode indexed ⇒ pixel đổi theo; re-fetch snapshot bị ảnh hưởng
      useCanvasStore().bumpRevision();
    });
  }
  async function sortPalette(by: 'hue' | 'luminance' | 'oklab') {
    await useHistoryStore().transaction('Sort Palette', async () => {
      // Sort PHẢI kèm remap index nếu indexed (INV-PAL-2) — Rust xử lý, FE re-hydrate.
      const result = await paletteApi.sort({ paletteId: activePaletteId.value!, by });
      applyPaletteResult(result);
      useDocumentStore().rehydrate();     // index remap có thể chạm nhiều cel
    });
  }
  async function mergeSimilar(threshold: number) { /* paletteApi.mergeSimilar (ΔE OKLab) */ }
  async function extractFromActiveLayer(maxColors: number) { /* paletteApi.extract */ }
  async function importPalette(path: string, fmt: 'gpl' | 'json' | 'hex') { /* paletteApi.import */ }
  async function exportPalette(path: string, fmt: 'gpl' | 'json' | 'hex') { /* paletteApi.export */ }

  return { palettes, activePaletteId, selectedEntryId, activePalette, colors,
    selectedColor, isFull, hydrate, setActivePalette, selectEntry, replaceColor,
    sortPalette, mergeSimilar, extractFromActiveLayer, importPalette, exportPalette };
});
```

**Ràng buộc**:
- INV-PAL-1: `entries.length <= MAX_PALETTE_COLORS`; `isFull` chặn thêm màu.
- INV-PAL-2: Sort ⇒ remap index (Rust); FE `rehydrate` sau sort ở indexed mode.
- INV-DOC-3: nếu `documentStore.canvas.colorMode === 'indexed'` thì `activePaletteId` phải khác `null` (validate khi hydrate).
- Ops phức tạp (merge/extract/quantize) chạy ở Rust (`04`), FE chỉ hiển thị + re-hydrate.

## 4.5 `tilesetStore`

**Mục đích**: sở hữu `tilesets` (`00-foundation §5.9`), điều phối `05-tileset-spritesheet`.

```ts
export interface TilesetStateShape {
  tilesets: Tileset[];               // <= MAX_TILESETS (64)
  activeTilesetId: TilesetId | null;
  activeTileId: TileId | null;
  seamlessPreview: boolean;          // bật xem nối tile 3x3
}
```

Getters chính: `activeTileset`, `activeTile`, `gridDims (columns×rows)`, `tileAt(col,row)`.

Actions chính:

```ts
createTileset(sourceLayerId: LayerId, tileWidth: number, tileHeight: number): Promise<void>;
setActiveTile(id: TileId): void;
duplicateTile(id: TileId): Promise<void>;       // history transaction
deleteTile(id: TileId): Promise<void>;
renameTile(id: TileId, name: string): Promise<void>;
setTileTransform(id: TileId, t: Partial<TileTransform>): Promise<void>; // flip/rotate
moveTile(id: TileId, col: number, row: number): Promise<void>;
onLayerRemoved(layerId: LayerId): void;         // cross-store: gỡ tileset trỏ layer đã xoá
toggleSeamlessPreview(): void;
```

**Ràng buộc**:
- INV-TILE-1: `col < columns && row < rows`.
- INV-TILE-2: `columns == floor(sourceWidth / tileWidth)`; `createTileset` từ chối nếu không chia hết (hoặc cảnh báo phần dư mép, theo `05`).
- Reference an toàn: `sourceLayerId` phải tồn tại; `onLayerRemoved` được `documentStore.removeLayer` gọi để xoá/vô hiệu tileset dangling (INV-STATE-2 + tránh dangling ref như `SchemaError::DanglingRef`).
- Tile **tham chiếu** vùng source (không copy pixel); Seamless Preview chỉ đọc snapshot vùng.

## 4.6 `selectionStore`

**Mục đích**: sở hữu `selection` (SelectionRecord, `00-foundation §5.7`) + trạng thái tương tác vùng chọn.

```ts
export type SelectionMode = 'replace' | 'add' | 'subtract' | 'intersect';
export type SelectionShape = 'rectangle' | 'ellipse' | 'lasso' | 'magic-wand';

export interface SelectionStateShape {
  selection: SelectionRecord | null; // { bounds, maskBase64 }
  shape: SelectionShape;
  mode: SelectionMode;
  inProgress: boolean;
  hasFloating: boolean;              // vùng đang "float" khi Move
}
```

Getters: `hasSelection`, `bounds`, `isPointSelected(px,py)` (giải mã mask base64 lười, cache non-reactive).

Actions chính:

```ts
begin(shape: SelectionShape, mode: SelectionMode, px: number, py: number): void;
update(px: number, py: number): void;        // preview qua canvasStore.markDirty
commit(): Promise<void>;                      // gọi selectionApi ⇒ nhận mask từ Rust
selectAll(): Promise<void>;
clear(): void;
invert(): Promise<void>;
magicWand(px: number, py: number, tolerance: number): Promise<void>;
```

**Ràng buộc**:
- Mask (base64/bitmap) giải mã ra `Uint8Array` giữ trong cache non-reactive (INV-STATE-3); chỉ `bounds` + cờ là reactive.
- Selection **transient**; persist vào project là tuỳ chọn (`00-foundation §5.7`). Khi persist, đi qua `projectStore` như slice khác.
- Move/float buffer là scratch (markRaw), commit về Rust khi thả (giống stroke §3.4).

## 4.7 `historyStore` — mirror Undo/Redo + transaction

**Mục đích**: History canonical sống ở Rust (`03-undo-history`, `00-foundation §5.11`). Store này là **mirror metadata** và là **điểm điều phối transaction** bọc nhiều store.

```ts
export interface HistoryStateShape {
  undoLabels: string[];    // top = thao tác gần nhất, hiển thị "Undo <label>"
  redoLabels: string[];
  canUndo: boolean;
  canRedo: boolean;
  memUsedBytes: number;    // để hiển thị & cảnh báo (HISTORY_MEM_BUDGET)
  transactionDepth: number;
  transactionLabel: string | null;
}

/** Effect trả về từ Rust sau undo/redo/apply — lái invalidation. */
export interface HistoryEffect {
  changedCels: Array<{ layerId: LayerId; frameId: FrameId }>;
  structuralChange: boolean;   // layers/frames/tilesets/palettes đổi ⇒ rehydrate spine
  dirtyRects: Rect[];
}
```

```ts
export const useHistoryStore = defineStore('history', () => {
  const undoLabels = ref<string[]>([]);
  const redoLabels = ref<string[]>([]);
  const canUndo = computed(() => undoLabels.value.length > 0);
  const canRedo = computed(() => redoLabels.value.length > 0);
  const memUsedBytes = ref(0);
  const transactionDepth = ref(0);
  const transactionLabel = ref<string | null>(null);

  /** Bọc N mutation (có thể chạm nhiều store) thành 1 Command trong Rust. */
  async function transaction<T>(label: string, fn: () => Promise<T>): Promise<T> {
    if (transactionDepth.value === 0) { await historyApi.begin(label); transactionLabel.value = label; }
    transactionDepth.value++;
    try {
      const result = await fn();
      transactionDepth.value--;
      if (transactionDepth.value === 0) { await historyApi.commit(); transactionLabel.value = null; await syncMeta(); }
      return result;
    } catch (e) {
      transactionDepth.value--;
      if (transactionDepth.value === 0) {
        await historyApi.abort();          // Rust rollback command trong txn
        transactionLabel.value = null;
        await reconcileAll();              // đồng bộ mọi store từ Rust (INV-STATE-1)
      }
      throw e;
    }
  }

  async function undo(): Promise<void> {
    if (!canUndo.value) return;
    const effect = await historyApi.undo();  // trả HistoryEffect
    await applyEffect(effect);
    await syncMeta();
  }
  async function redo(): Promise<void> {
    if (!canRedo.value) return;
    const effect = await historyApi.redo();
    await applyEffect(effect);
    await syncMeta();
  }

  async function applyEffect(effect: HistoryEffect): Promise<void> {
    const canvas = useCanvasStore();
    for (const { layerId, frameId } of effect.changedCels) {
      canvas.invalidateCel(layerId, frameId);
      await canvas.ensureCelSnapshot(layerId, frameId);
    }
    if (effect.structuralChange) { // layers/palettes/tilesets đổi cấu trúc
      await useDocumentStore().rehydrate();
      // paletteStore/tilesetStore re-hydrate qua projectStore nếu cần
    }
    canvas.bumpRevision();
  }

  async function syncMeta(): Promise<void> {
    const m = await historyApi.meta(); // { undoLabels, redoLabels, memUsedBytes }
    undoLabels.value = m.undoLabels; redoLabels.value = m.redoLabels; memUsedBytes.value = m.memUsedBytes;
    useProjectStore().markDirty();
  }

  return { undoLabels, redoLabels, canUndo, canRedo, memUsedBytes,
    transactionDepth, transactionLabel, transaction, undo, redo };
});
```

**Ràng buộc**:
- INV-STATE-5: mọi mutation document-data đi qua `transaction`.
- INV-CMD-1/2: Rust đảm bảo round-trip bit-perfect và cắt bớt stack theo `HISTORY_MEM_BUDGET`/`HISTORY_MAX_STEPS`; FE chỉ mirror label + mem.
- Transaction **lồng nhau** (nested): chỉ transaction ngoài cùng gọi `begin/commit`; các transaction trong chỉ tăng `depth`. Cho phép một action gọi action khác cũng bọc transaction mà không tạo nhiều Command.
- Undo/redo dùng `HistoryEffect` để invalidate đúng cel (không rehydrate toàn bộ khi chỉ đổi pixel) — cân bằng chính xác vs chi phí.

## 4.8 `uiStore` — panel / layout / theme

**Mục đích**: state trình bày, không thuộc Document. Persist layout để khôi phục phiên.

```ts
export type Workspace = 'convert' | 'editor' | 'palette' | 'tileset' | 'export';
export type ThemePref = 'light' | 'dark' | 'system';

export interface PanelState { visible: boolean; width: number; }  // dock size (px)
export interface ToastItem { id: number; kind: 'info' | 'success' | 'warning' | 'error'; message: string; code?: string; }

export interface UiStateShape {
  activeWorkspace: Workspace;
  theme: ThemePref;
  panels: {
    layers: PanelState; palette: PanelState; tools: PanelState;
    tileset: PanelState; preview: PanelState;
  };
  statusText: string;
  toasts: ToastItem[];
  activeModal: string | null;   // id dialog đang mở
  busy: boolean;                // overlay khi thao tác dài (convert/export)
}
```

Actions chính: `setWorkspace`, `setTheme`, `togglePanel`, `resizePanel`, `pushToast`, `dismissToast`, `pushError(dto: ErrorDto)` (map `ErrorDto.code` → i18n message), `openModal`, `closeModal`, `setBusy`.

```ts
function pushError(dto: ErrorDto) {
  toasts.value.push({ id: nextToastId++, kind: 'error',
    message: i18n(dto.code) ?? dto.message, code: dto.code }); // dùng code, KHÔNG parse message
}
```

**Ràng buộc**: `pushError` chỉ đọc `dto.code`/`kind`/`retryable` (hợp đồng lỗi `00-foundation §8.2`), không parse `message`. Theme `system` theo dõi `prefers-color-scheme`.

## 4.9 `settingsStore` — preferences người dùng

**Mục đích**: cấu hình bền vững, độc lập project. Persist ra config dir qua Tauri store (§8, §9).

```ts
export interface SettingsShape {
  language: string;                 // 'en' | 'vi' | ...
  defaultResizeAlgorithm: 'nearest' | 'bilinear' | 'bicubic' | 'lanczos';
  defaultDithering: 'none' | 'floyd-steinberg' | 'bayer' | 'atkinson' | 'sierra';
  defaultColorCount: number;        // 2..256
  defaultGridVisible: boolean;
  defaultToolOptions: Partial<ToolOptions>;
  autosaveEnabled: boolean;
  autosaveIntervalSec: number;      // vd 120
  recentFilesLimit: number;
  keymap: Record<string, string>;   // action → accelerator
  telemetryOptIn: boolean;
}
```

Actions: `load()` (đọc từ Tauri store lúc bootstrap), `set<Key>(...)`, `resetDefaults()`, `applyToStores()` (đẩy defaults sang `toolStore.loadDefaults`, `canvasStore` grid...).

**Ràng buộc**: ghi có debounce (§9). Không chứa dữ liệu project. Là store nạp **sớm nhất** (§10) vì các store khác đọc default từ đây.

## 4.10 `projectStore` — vòng đời project & điều phối persistence

**Mục đích**: mở/lưu/đóng project `.pixelforge`, theo dõi dirty, autosave, crash recovery (`README §13, §16 v1.0`). Là **coordinator** phân phối/thu thập slice từ các store.

```ts
export interface ProjectStateShape {
  path: string | null;              // đường dẫn bundle .pixelforge
  isDirty: boolean;
  isSaving: boolean;
  lastSavedAt: string | null;       // RFC 3339
  autosaveEnabled: boolean;
  recentProjects: string[];         // persist qua Tauri store
  recoveryAvailable: boolean;
}
```

```ts
export const useProjectStore = defineStore('project', () => {
  const path = ref<string | null>(null);
  const isDirty = ref(false);
  const isSaving = ref(false);
  const lastSavedAt = ref<string | null>(null);
  const autosaveEnabled = ref(true);
  const recentProjects = ref<string[]>([]);
  const recoveryAvailable = ref(false);

  const title = computed(() => {
    const name = useDocumentStore().metadata.name || 'Untitled';
    return `${name}${isDirty.value ? ' •' : ''} — PixelForge`;
  });

  function markDirty() { isDirty.value = true; }

  /** Mở project: Rust load + validate (dangling refs), FE phân phối slice. */
  async function open(bundlePath: string): Promise<void> {
    const dto = await projectApi.open(bundlePath); // ProjectFileDto (00-foundation §7.4)
    hydrateAllStores(dto);
    path.value = bundlePath; isDirty.value = false; lastSavedAt.value = dto.metadata.modifiedAt;
    pushRecent(bundlePath);
  }

  async function save(): Promise<void> {
    if (!path.value) return saveAs();
    isSaving.value = true;
    try {
      const dto = collectFromStores();     // gom slice của mọi store
      await projectApi.save(path.value, dto); // Rust: INV-FS-1/2 (assets trước, manifest sau, atomic)
      isDirty.value = false; lastSavedAt.value = new Date().toISOString();
    } finally { isSaving.value = false; }
  }
  async function saveAs(): Promise<void> { /* dialog chọn path, rồi save */ }
  async function close(): Promise<void> { /* prompt nếu dirty; reset mọi store */ }

  async function importImage(filePath: string, config: ConvertConfig): Promise<void> {
    // Convert ở Rust (01-image-pipeline) ⇒ tạo Document mới ⇒ hydrate.
    const dto = await imageApi.importAndConvert(filePath, config);
    hydrateAllStores(dto);
    path.value = null; isDirty.value = true;
  }

  // Autosave: timer đọc settings; ghi vào working/ + manifest tạm (crash recovery).
  let timer: number | null = null;
  function startAutosave() {
    stopAutosave();
    const sec = useSettingsStore().autosaveIntervalSec;
    timer = window.setInterval(() => { if (isDirty.value && !isSaving.value) void projectApi.autosave(collectFromStores()); }, sec * 1000);
  }
  function stopAutosave() { if (timer) { clearInterval(timer); timer = null; } }

  async function checkRecovery(): Promise<void> { recoveryAvailable.value = await projectApi.hasRecovery(); }
  async function recover(): Promise<void> { const dto = await projectApi.recover(); hydrateAllStores(dto); isDirty.value = true; }

  return { path, isDirty, isSaving, lastSavedAt, autosaveEnabled, recentProjects,
    recoveryAvailable, title, markDirty, open, save, saveAs, close, importImage,
    startAutosave, stopAutosave, checkRecovery, recover };
});

// --- Helpers điều phối slice (INV-STATE-2) ---
function hydrateAllStores(dto: ProjectFileDto): void {
  useDocumentStore().hydrate(dto);                         // canvas/layers/frames/cels/meta/nextId
  usePaletteStore().hydrate(dto.palettes, dto.activePaletteId ?? null);
  useTilesetStore().hydrate(dto.tilesets);
  useSelectionStore().hydrate(dto.selection ?? null);
  useCanvasStore().hydrateViewport(dto.viewport);
}
function collectFromStores(): ProjectFileDto {
  const d = useDocumentStore(); const p = usePaletteStore();
  return {
    schemaVersion: SCHEMA_VERSION,
    metadata: d.metadata, canvas: d.canvas, idAllocator: { nextId: d.nextId },
    activePaletteId: p.activePaletteId, palettes: p.palettes,
    layers: d.layers, frames: d.frames, cels: d.cels,
    tilesets: useTilesetStore().tilesets,
    selection: useSelectionStore().toRecord(),
    viewport: useCanvasStore().toViewportRecord(),
  };
}
```

**Ràng buộc**:
- INV-FS-1/2: atomic write + assets trước manifest — do Rust thi hành; FE chỉ gửi DTO.
- `collectFromStores`/`hydrateAllStores` là **ranh giới duy nhất** tổng hợp slice — thi hành INV-STATE-2 (không store nào tự serialize toàn Document).
- `markDirty` được gọi từ `historyStore.syncMeta` và các mutation ⇒ nút Save/tiêu đề cửa sổ phản ánh trạng thái.
- Autosave ghi bản recovery riêng, không đụng file gốc cho tới khi `save` tường minh.

## 4.11 `exportStore`

**Mục đích**: cấu hình & tiến trình export (`06-export`, `README §12`).

```ts
export type ExportTarget = 'png' | 'tileset' | 'godot' | 'unity';

export interface ExportConfig {
  target: ExportTarget;
  scale: number;                    // nhân pixel size khi xuất (1/2/4/8...)
  includeMetadata: boolean;         // tileset.json
  transparentBackground: boolean;
  outputPath: string | null;
}

export interface ExportStateShape {
  config: ExportConfig;
  lastConfigByTarget: Partial<Record<ExportTarget, ExportConfig>>;
  isExporting: boolean;
  progress: number;                 // 0..1
}
```

Actions: `setTarget`, `setConfig`, `run(): Promise<void>` (gọi `exportApi.export`, cập nhật `progress` qua Tauri Channel event), `cancel()`.

```ts
async function run() {
  isExporting.value = true; progress.value = 0;
  try {
    const dto = collectFromStores();  // export cần trạng thái Document đầy đủ
    await exportApi.export(config.value, dto, (p) => { progress.value = p; }); // channel progress
    lastConfigByTarget.value[config.value.target] = { ...config.value };
    useUiStore().pushToast({ kind: 'success', message: 'Export done' });
  } finally { isExporting.value = false; }
}
```

**Ràng buộc**: lật trục y (nếu engine đích cần) chỉ ở tầng export Rust (`00-foundation §3.1` INV-COORD-1) — store **không** tự lật. Export không thay đổi Document ⇒ **không** vào history.

## 4.12 `pluginStore`

**Mục đích**: quản lý plugin (`07-plugin-system`, `README §17`), đăng ký đóng góp của plugin (tool/panel/command) vào registry mà **không** sửa core store.

```ts
export interface PluginManifest {
  id: string;                       // namespaced, vd "ai.upscale"
  name: string; version: string; apiVersion: string;
  contributes: {
    tools?: ToolContribution[];     // thêm tool vào toolbar
    panels?: PanelContribution[];   // thêm panel UI
    commands?: CommandContribution[]; // thao tác chạy qua history.transaction
  };
}

export interface PluginStateShape {
  installed: PluginManifest[];
  enabled: Record<string, boolean>; // id → bật/tắt (persist)
  config: Record<string, unknown>;  // cấu hình per-plugin (namespaced)
  runningPluginId: string | null;
}
```

Actions: `discover()`, `enable(id)`, `disable(id)`, `runCommand(pluginId, commandId, args)`.

```ts
async function runCommand(pluginId: string, commandId: string, args: unknown) {
  runningPluginId.value = pluginId;
  try {
    // Plugin thao tác ảnh qua cùng PixelBuffer + Command ⇒ tự vào Undo (INV-ARCH-3).
    await useHistoryStore().transaction(`${pluginId}:${commandId}`, async () => {
      const effect = await pluginApi.run(pluginId, commandId, args); // trả HistoryEffect
      await useHistoryStore()['applyEffect']?.(effect);
    });
  } catch (e) { useUiStore().pushError(toErrorDto(e)); }   // PluginError → ErrorDto
  finally { runningPluginId.value = null; }
}
```

**Ràng buộc** (thi hành INV-ARCH-3 + `00-foundation §10`):
- Plugin **không** thêm biến thể vào core enum (`BlendMode`, `PfError`...). Lỗi plugin → `PluginError` → `ErrorDto` (`kind: 'plugin'`).
- Mọi ID plugin tạo phải xin từ Rust `IdAllocator` (INV-ID-1) — không tự sinh ở FE.
- Đóng góp UI (tool/panel/command) đăng ký qua `pluginStore` registry; core store (`toolStore`, `uiStore`) đọc registry để render, **không** hard-code plugin.
- Thao tác plugin đi qua `historyStore.transaction` ⇒ Undo/Redo hoạt động không cần sửa core.

---

# 5. Phối hợp cross-store

## 5.1 Quy tắc

| Quy tắc | Nội dung |
|---------|----------|
| CS-1 | Store chỉ đọc store khác qua **getter**, thay đổi qua **action**. Không ghi state store khác. |
| CS-2 | `use<Other>Store()` gọi **trong thân action** (lazy), không ở top-level (tránh circular init). |
| CS-3 | Mọi chuỗi mutation chạm nhiều store phải nằm trong **một** `historyStore.transaction`. |
| CS-4 | Không nhân bản dữ liệu: nếu store B cần dữ liệu của A, đọc computed của A (INV-STATE-2). |
| CS-5 | Reconcile khi lỗi: nếu transaction fail, gọi `reconcileAll()` để hydrate lại từ Rust. |

## 5.2 Ví dụ 1 — Tool dùng màu palette hiện hành

```
paletteStore.selectEntry(id)
   └─▶ toolStore.setPrimaryColor(color)     // CS-1: gọi action, không ghi state
toolStore.beginStroke → dùng primaryColor để vẽ
```

Chiều ngược (Picker): `pencil`→`picker` (temp) lấy màu dưới con trỏ; `documentApi.pickColor(px,py)` → `toolStore.setPrimaryColor` → có thể `paletteStore.selectNearestEntry(color)` (highlight swatch gần nhất theo ΔE OKLab).

## 5.3 Ví dụ 2 — Xoá layer (nhiều store, một transaction)

```
documentStore.removeLayer(id)
 └─ historyStore.transaction('Remove Layer', async () => {
      documentApi.removeLayer(id)              // Rust: mutate + record command
      documentStore.layers/cels ← cập nhật mirror (optimistic)
      canvasStore.invalidateCel(id, activeFrame) // dọn pixelCache
      tilesetStore.onLayerRemoved(id)          // gỡ tileset trỏ layer đã xoá
    })
```

Nếu fail giữa chừng ⇒ `historyApi.abort()` + `reconcileAll()` (documentStore.rehydrate + palette/tileset hydrate) — INV-STATE-1.

## 5.4 Ví dụ 3 — Convert ảnh (project → document → palette → canvas)

```
projectStore.importImage(path, convertConfig)   // convertConfig lấy default từ settingsStore
 └─ imageApi.importAndConvert (Rust: resize+quantize+dither, 01-image-pipeline)
 └─ hydrateAllStores(dto)                        // document + palette(auto-detect) + viewport
 └─ canvasStore: pixelCache.clear() + bumpRevision → renderer vẽ lần đầu
```

## 5.5 Ví dụ 4 — Sort palette ở indexed mode

```
paletteStore.sortPalette('oklab')
 └─ historyStore.transaction('Sort Palette', async () => {
      paletteApi.sort(...)         // Rust: sort + remap index (INV-PAL-2)
      documentStore.rehydrate()    // index remap chạm nhiều cel ⇒ đọc lại spine
      canvasStore.bumpRevision()   // + invalidate cel bị đổi (theo HistoryEffect)
    })
```

## 5.6 Bảng phụ thuộc cross-store

| Chủ động | Phụ thuộc (đọc/gọi) | Mục đích |
|----------|---------------------|----------|
| `toolStore` | `paletteStore` (color), `documentStore` (active layer), `canvasStore` (dirty), `historyStore` | vẽ, commit stroke |
| `paletteStore` | `toolStore` (set color), `documentStore` (colorMode), `canvasStore`, `historyStore` | ops palette |
| `documentStore` | `historyStore`, `canvasStore`, `tilesetStore` (ref cleanup) | layer ops |
| `tilesetStore` | `documentStore` (source layer), `canvasStore` | tile ops |
| `selectionStore` | `canvasStore` (dirty), `documentStore` | vùng chọn |
| `historyStore` | tất cả (applyEffect/reconcile) | undo/redo |
| `projectStore` | tất cả (hydrate/collect), `settingsStore` (autosave) | load/save |
| `exportStore` | `documentStore`+`palette`+`tileset` (collect), `uiStore` | export |
| `pluginStore` | `historyStore`, `uiStore`, api | chạy plugin |
| mọi store | `uiStore.pushError` | báo lỗi |

---

# 6. Tích hợp Undo System

Chi tiết command ở `03-undo-history`; `00-foundation §5.11` định nghĩa `Command`/`CommandRecord`/`PixelPatch`. Ở tầng state:

## 6.1 Mô hình "Rust là History, FE là mirror"

- Undo/Redo stack **thật** nằm ở Rust (`History { undo_stack, redo_stack, mem_budget }`). FE `historyStore` chỉ giữ label + cờ + mem để render UI. Lý do: command lưu delta pixel canonical (`00-foundation §5.11`), phải áp vào buffer canonical ở Rust; giữ stack ở FE sẽ vi phạm INV-ARCH-1 và nhân đôi bộ nhớ.

## 6.2 Optimistic update + reconcile

Với thao tác nhẹ (stroke, set-props) FE cập nhật mirror **lạc quan** ngay để UI mượt, đồng thời gọi Rust. Với thao tác chạm pixel, FE **luôn** re-fetch snapshot cel bị đổi từ Rust sau commit (không tin bản optimistic cho pixel) — vì pixel không sống ở FE (INV-STATE-3). Nếu Rust trả lỗi/khác kỳ vọng ⇒ reconcile.

```
apply (optimistic mirror metadata) ──▶ Rust command ──▶ ok:  re-fetch cel snapshot (pixel), sync history meta
                                                   └─▶ err: abort + reconcileAll (rehydrate)
```

## 6.3 Transaction bọc nhiều store

`historyStore.transaction(label, fn)` (§4.7) mở một khung: mọi lệnh Rust phát ra giữa `begin`/`commit` được Rust gom thành **một** `CompositeCommand` (hoặc coalesce theo `merge()`), nên Undo một lần hoàn tác trọn thao tác dù nó chạm document + palette + tileset. Nested transaction chỉ tăng `depth`, không tạo command lồng.

## 6.4 HistoryEffect lái invalidation

Undo/redo trả `HistoryEffect { changedCels, structuralChange, dirtyRects }` để FE:
1. `invalidateCel` + `ensureCelSnapshot` cho từng cel đổi (chỉ vùng cần).
2. `documentStore.rehydrate()` khi `structuralChange` (layers/frames/palettes/tilesets đổi).
3. `canvasStore.bumpRevision()` để renderer vẽ lại.

Đây là điểm cân bằng chi phí: pixel-only undo không rehydrate toàn document; thay đổi cấu trúc mới rehydrate spine (nhỏ).

**Ràng buộc**: INV-CMD-1 (round-trip bit-perfect) và INV-CMD-2 (cắt stack theo budget) do Rust bảo đảm; FE không tự cắt stack, chỉ hiển thị `memUsedBytes` và cảnh báo khi gần `HISTORY_MEM_BUDGET`.

---

# 7. Tích hợp lớp API Tauri (IPC)

Chi tiết command ở `08-ipc-contract`. Ở tầng state, mọi truy cập Rust đi qua **lớp `api/` typed**; store **không** gọi `invoke` trần (INV-STATE-4).

## 7.1 `invokeSafe` và chuẩn hoá lỗi

```ts
// api/core.ts
import { invoke } from '@tauri-apps/api/core';
import type { ErrorDto } from '@/types/core';

export async function invokeSafe<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try { return await invoke<T>(cmd, args); }
  catch (e) { throw normalizeError(e); }   // e đã là ErrorDto (Rust serialize, 00-foundation §8.2)
}
function normalizeError(e: unknown): ErrorDto {
  if (e && typeof e === 'object' && 'code' in e && 'kind' in e) return e as ErrorDto;
  return { code: 'internal', kind: 'internal', message: String(e), retryable: false };
}
```

## 7.2 Module API theo domain (mirror `08-ipc-contract`)

```ts
// api/document.ts  (chữ ký minh hoạ; tên command chuẩn ở 08-ipc-contract)
export const documentApi = {
  getDocumentMeta: () => invokeSafe<DocumentDto>('doc_get_meta'),
  addLayer: (a: { name: string; at: number }) => invokeSafe<Layer>('doc_add_layer', a),
  removeLayer: (id: LayerId) => invokeSafe<void>('doc_remove_layer', { id }),
  setLayerProps: (id: LayerId, patch: Partial<LayerProps>) =>
    invokeSafe<Layer>('doc_set_layer_props', { id, patch }),
  reorderLayer: (id: LayerId, to: number) => invokeSafe<void>('doc_reorder_layer', { id, to }),
  applyStroke: (a: ApplyStrokeArgs) => invokeSafe<HistoryEffect>('doc_apply_stroke', a),
  pickColor: (px: number, py: number, layerId: LayerId, frameId: FrameId) =>
    invokeSafe<Rgba8>('doc_pick_color', { px, py, layerId, frameId }),
  getCelSnapshot: (layerId: LayerId, frameId: FrameId) => getSnapshotBinary(layerId, frameId), // §7.3
};
export const historyApi = {
  begin: (label: string) => invokeSafe<void>('history_begin', { label }),
  commit: () => invokeSafe<void>('history_commit'),
  abort: () => invokeSafe<void>('history_abort'),
  undo: () => invokeSafe<HistoryEffect>('history_undo'),
  redo: () => invokeSafe<HistoryEffect>('history_redo'),
  meta: () => invokeSafe<HistoryMetaDto>('history_meta'),
};
// tương tự: paletteApi, tilesetApi, selectionApi, projectApi, imageApi, exportApi, pluginApi
```

Lỗi bắt ở biên store/action, đẩy `uiStore.pushError(dto)` (dùng `code`, không parse `message` — hợp đồng `00-foundation §8.2`).

## 7.3 Pixel qua binary channel (KHÔNG qua JSON)

Theo `00-foundation §8.3`: pixel data lớn không đi JSON. Header (JSON) + bytes (ArrayBuffer) qua Tauri Channel/response binary:

```ts
// api/snapshot.ts
import { Channel } from '@tauri-apps/api/core';
export async function getSnapshotBinary(layerId: LayerId, frameId: FrameId)
  : Promise<{ header: PixelBufferHeader; bytes: ArrayBuffer }> {
  return new Promise((resolve, reject) => {
    let header: PixelBufferHeader | null = null;
    const ch = new Channel<{ event: 'header'; data: PixelBufferHeader } | { event: 'bytes'; data: ArrayBuffer }>();
    ch.onmessage = (m) => {
      if (m.event === 'header') header = m.data;
      else if (header) resolve({ header, bytes: m.data });
    };
    invokeSafe<void>('doc_get_cel_snapshot', { layerId, frameId, channel: ch }).catch(reject);
  });
}
```

FE dựng `ImageData` → `createImageBitmap` → đưa vào `pixelCache` (markRaw), **không** vào reactive state (INV-STATE-3).

## 7.4 Bảng: action → command → effect

| Action FE | Command Rust (minh hoạ) | Kết quả FE |
|-----------|--------------------------|------------|
| `toolStore.endStroke` | `doc_apply_stroke` | `HistoryEffect` → invalidate cel + re-fetch snapshot |
| `documentStore.addLayer` | `doc_add_layer` | `Layer` → splice mirror |
| `paletteStore.sortPalette` | `palette_sort` | remap → `rehydrate` |
| `historyStore.undo` | `history_undo` | `HistoryEffect` → applyEffect |
| `projectStore.save` | `project_save` | manifest ghi atomic (INV-FS-1/2) |
| `exportStore.run` | `export_run` | progress qua channel |
| `pluginStore.runCommand` | `plugin_run` | `HistoryEffect` (plugin vào history) |

---

# 8. Persistence

## 8.1 Ba tầng lưu trữ tách biệt

| Tầng | Dữ liệu | Cơ chế | Vị trí |
|------|---------|--------|--------|
| **Project** | Document (canvas/layers/frames/cels + pixel PNG), palettes, tilesets, selection, viewport | `projectStore` → Rust → bundle `.pixelforge` (`00-foundation §7`) | thư mục project do người dùng chọn |
| **Settings** | `settingsStore` (preferences, keymap, recentFilesLimit), `pluginStore.enabled/config`, `projectStore.recentProjects` | Tauri store (async, config dir) + `$subscribe` debounce | app config dir (`settings.json`) |
| **UI/Layout** | `uiStore` (panels, theme, activeWorkspace) | `pinia-plugin-persistedstate` (localStorage, sync) | webview localStorage |

**KHÔNG persist**: pixel bytes/`ImageData`/`pixelCache` (nguồn chân lý ở Rust), tool in-progress state, `historyStore` mirror (History thật persist trong project khi autosave, do Rust), `canvasStore` render-ephemeral (dpr/revision/dirty).

## 8.2 UI/Layout — persistedstate (sync, nhỏ)

```ts
// main.ts
import { createPinia } from 'pinia';
import piniaPersist from 'pinia-plugin-persistedstate';
const pinia = createPinia();
pinia.use(piniaPersist);

// uiStore: khai báo persist trong defineStore options-less setup ⇒ dùng cấu hình ngoài
export const useUiStore = defineStore('ui', () => { /* ... */ }, {
  persist: {
    key: 'pf.ui',
    storage: localStorage,
    // chỉ persist layout/theme; toasts/modal/busy là transient
    pick: ['activeWorkspace', 'theme', 'panels'],
  },
});
```

Lý do localStorage cho UI: nhỏ, cần **đồng bộ** (khôi phục layout ngay khi mount), chấp nhận mất khi xoá webview data.

## 8.3 Settings — Tauri store (async, bền, cross-platform)

Preferences cần bền qua reinstall/webview clear ⇒ ghi ra config dir bằng `tauri-plugin-store`. Vì API async, dùng `$subscribe` + debounce thay vì persistedstate sync:

```ts
// stores/persistence/settingsPersist.ts
import { Store as TauriStore } from '@tauri-apps/plugin-store';
import { debounce } from '@/utils';

export async function bindSettingsPersistence(settings: ReturnType<typeof useSettingsStore>) {
  const file = await TauriStore.load('settings.json');   // trong app config dir
  // 1) load lúc bootstrap
  const saved = await file.get<SettingsShape>('settings');
  if (saved) settings.hydrate(saved);
  // 2) ghi debounce khi state đổi
  const flush = debounce(async (snapshot: SettingsShape) => {
    await file.set('settings', snapshot);
    await file.save();          // atomic ghi ra đĩa
  }, 400);
  settings.$subscribe((_mutation, state) => flush(toPlainSettings(state)));
}
```

`recentProjects` (projectStore) và `pluginStore.enabled/config` dùng cùng cơ chế (`$subscribe` + Tauri store, key riêng).

## 8.4 Project — không qua Pinia persistence

Document persist qua `projectStore.save` → `collectFromStores()` → Rust ghi bundle (assets PNG + `project.json`, atomic INV-FS-1/2). Không dùng localStorage/persistedstate cho project (dữ liệu lớn, cần atomic, cần asset PNG). Autosave/crash recovery ghi bản recovery riêng (Rust) và `projectStore.checkRecovery/recover` khôi phục lúc khởi động.

---

# 9. Vòng đời store & thứ tự khởi tạo

```
app bootstrap
 1. createPinia() + plugins (persistedstate)
 2. settingsStore.load()            ← Tauri store (async); các store khác đọc default từ đây
 3. bindSettingsPersistence()       ← $subscribe debounce
 4. pluginStore.discover()          ← nạp manifest, đăng ký registry
 5. uiStore (persistedstate tự rehydrate layout/theme)
 6. projectStore.checkRecovery()    ← nếu có ⇒ hỏi người dùng recover
 7. mount App → Canvas component watch(canvasStore.revision)
 8. mở/tạo project ⇒ hydrateAllStores(dto) ⇒ renderer vẽ frame đầu
```

Teardown (đóng project): `projectStore.close()` → reset mọi store về rỗng, `pixelCache.clear()`, dừng autosave timer, `historyApi` clear (Rust). Thứ tự init tôn trọng DAG §2.2: `settingsStore` trước (cung cấp default), `historyStore`/`documentStore` nạp khi mở project.

---

# 10. Bảng invariants tầng state

| ID | Invariant | Nơi enforce |
|----|-----------|-------------|
| INV-STATE-1 | Rust là source of truth; store là projection, re-hydrate khi lệch | mọi action; `rehydrate`/`reconcileAll` |
| INV-STATE-2 | Mỗi field Document do đúng 1 store sở hữu; không nhân bản | `collectFromStores`/`hydrateAllStores` |
| INV-STATE-3 | Không đưa bytes/ImageData/TypedArray/Bitmap vào reactive state | `pixelCache` (markRaw), `shallowRef` |
| INV-STATE-4 | Mutation qua action → lớp `api/`; UI không `invoke` trực tiếp | biên store/action |
| INV-STATE-5 | Mutation document-data phải nằm trong `Command`/transaction | `historyStore.transaction` |
| INV-STATE-6 | `use<Other>Store()` chỉ trong action (lazy); không circular top-level | quy ước import |
| INV-STATE-7 | Chỉ `revision` (số) lái render; renderer không watch bytes | `canvasStore`, Canvas component |
| INV-STATE-8 | Lỗi biên IPC → `ErrorDto`; UI dùng `code`, không parse `message` | `invokeSafe`, `uiStore.pushError` |
| INV-VP-1 | `canvasStore.zoom ∈ [ZOOM_MIN, ZOOM_MAX]` | `setZoom` |
| INV-DOC-1/3 | `layers≥1 & frames≥1`; indexed ⇒ activePaletteId set | documentStore/paletteStore |
| INV-PAL-1/2 | `entries ≤ 256`; sort ⇒ remap (rehydrate) | paletteStore |
| INV-ID-1 | ID cấp bởi Rust IdAllocator; FE không tự sinh (kể cả plugin) | mọi action tạo entity |

---

# 11. Ghi chú testing

- **Store unit test**: mock lớp `api/` (không mock `invoke` trực tiếp) ⇒ test action + getter thuần TS; kiểm INV-STATE-2 bằng `collect(hydrate(dto)) === dto` (round-trip DTO).
- **Reactivity test**: assert `pixelCache` không xuất hiện trong `store.$state`; assert render chỉ trigger khi `revision` đổi (spy watcher).
- **Transaction test**: giả lập lỗi giữa transaction ⇒ verify `abort` + `reconcileAll` được gọi (INV-STATE-1).
- **Cross-store test**: `paletteStore.selectEntry` ⇒ `toolStore.primaryColor` đổi (INV-STATE-2/CS-1).

---

# 12. Tương thích tương lai

- **SQLite** (`README §4`): không đổi tầng store; chỉ `projectApi`/`imageApi` phía Rust đổi backend persistence (`00-foundation §10`). `collectFromStores`/`hydrateAllStores` giữ nguyên contract DTO.
- **Animation (v0.4)**: `documentStore.frames` đã sẵn (`Frame`/`Cel` từ `00-foundation §5.6`); thêm `frameStore`/timeline UI như plugin-panel, không phá core store.
- **Plugin store đóng góp**: plugin có thể đăng ký store phụ (namespaced) qua `pluginStore`, nhưng **không** được sửa 12 core store — thoả INV-ARCH-3.
