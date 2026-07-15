# PixelForge — Đặc tả: Plugin System

> Mã tài liệu: `07-plugin-system`
> Trạng thái: Draft 1.0 — đặc tả bổ sung
> Phụ thuộc: `00-foundation` (Source of Truth về core types). Khi có mâu thuẫn về kiểu dữ liệu, coordinate hoặc invariant, **`00-foundation` thắng**.
> Đối tượng đọc: engineer core (Rust/TS), tác giả plugin bên thứ ba, reviewer bảo mật.

Tài liệu này đặc tả **hệ thống plugin** hiện thực hoá nguyên tắc README §17: *"Mọi tính năng phải có khả năng hoạt động như Plugin ... đều có thể bổ sung mà không ảnh hưởng đến Core Engine."* Nó định nghĩa manifest, lifecycle, mô hình sandbox/permission, bề mặt Host API (extension points + hooks), cách core dogfood chính API này, hai ví dụ đầy đủ (AI Upscale, Terrain Generator), và chính sách versioning/bảo mật.

> **Đối chiếu với [PLAN.md](../PLAN.md) (Architecture Goals: "Plugin = Rust Dynamic Library").** Tài liệu này tinh chỉnh chủ ý đó thành mô hình **3 tier** để cân bằng hiệu năng và bảo mật, không mâu thuẫn: **native cdylib (Rust dynamic library) là Tier 3** — dành cho plugin **first-party đã ký** (vd AI bundled cần GPU/CUDA), đúng như PLAN mong muốn "native performance"; còn **WASM (wasmtime) là kênh compute mặc định** cho plugin bên thứ ba (sandbox-by-default, vẫn chạy trong Rust host nên giữ nguyên tắc "xử lý ảnh ở Rust"), và **Web Worker JS/TS** cho UI/tương tác. Nếu chủ dự án muốn native dylib làm cơ chế **duy nhất** (bỏ WASM/Worker), đây là điểm quyết định cần chốt trước Phase 9 — đánh đổi là mất sandbox cho plugin bên thứ ba (một crash/exploit trong native = sập toàn app).

Tham chiếu chéo:

| Doc | Liên quan tới phần |
|-----|--------------------|
| `00-foundation` | §5 core types (`PixelBuffer`, `CommandRecord`, `Id<T>`, `Rgba8`, `Palette`, `Tileset`), §6 ID, §8 error taxonomy, §9 limits, §10 quy tắc mở rộng plugin |
| `01-image-pipeline` | §6.5 `registerConvertStage` (chèn stage vào pipeline decode→resize→quantize→dither) |
| `02-canvas-renderer` | §6.6 `registerPanel`/tool overlay (Canvas là renderer duy nhất) |
| `03-undo-history` | §7 mọi mutation của plugin đi qua `CommandRecord`; `Composite` command; transaction |
| `04-palette-system` | §6.4 `registerPaletteOp` |
| `05-tileset-spritesheet` | ví dụ Terrain Generator tạo `Tileset`/`Tile` |
| `06-export` | §6.2 `registerExporter`/`registerImporter` |
| `08-ipc-contract` | §6.8 `EngineApi` là tập con an toàn của Tauri command catalog |

---

# 1. Mục đích, phạm vi & invariants

## 1.1 Mục tiêu

1. Cho phép **mọi tính năng** (kể cả core) được mô hình hoá như plugin, đăng ký qua một **registry** thống nhất.
2. Cách ly plugin bên thứ ba khỏi Core Engine bằng **sandbox** và **capability-based permission**.
3. Đảm bảo mọi thao tác của plugin **không phá vỡ** ba invariant kiến trúc của README/`00-foundation` (pixel canonical ở Rust, Canvas là renderer duy nhất, core types đóng).
4. Chốt **API versioning** và **security model** (bao gồm Tauri v2 capabilities).

## 1.2 Ngoài phạm vi

- Thuật toán cụ thể của convert/dither (xem `01-image-pipeline`), render Canvas (xem `02-canvas-renderer`).
- Marketplace/CDN phân phối plugin (chỉ nêu bề mặt install; hạ tầng để tài liệu vận hành riêng).

## 1.3 Invariants kế thừa (bắt buộc)

Từ `00-foundation` §1:

- **INV-ARCH-1**: pixel buffer canonical sống ở Rust; frontend không giữ bản sao ghi được ngoài phạm vi một thao tác vẽ đang diễn ra.
- **INV-ARCH-2**: Canvas là renderer **duy nhất** cho pixel; không render pixel bằng DOM.
- **INV-ARCH-3**: core types **đóng, có version, serialize được**; không phụ thuộc tính năng cụ thể.

## 1.4 Invariants mới của Plugin System

| ID | Invariant | Nơi enforce |
|----|-----------|-------------|
| **INV-PLUG-1** | Plugin **không** ghi trực tiếp vào `PixelBuffer` canonical. Mọi chỉnh sửa pixel/entity phát ra dưới dạng `CommandRecord` do engine áp dụng ⇒ tự động vào Undo history (giữ INV-ARCH-1, INV-CMD-1). | `PluginHost`, `EngineApi` |
| **INV-PLUG-2** | Plugin **không** render pixel bằng DOM. UI plugin chỉ dựng qua `PanelHost` (Vue) và, nếu cần vẽ pixel, qua surface Canvas do host cấp (giữ INV-ARCH-2). | `PanelHost`, CSP |
| **INV-PLUG-3** | Plugin **không** thêm biến thể vào core enum đóng (`BlendMode`, `CommandRecord`, `PfError`...). Dữ liệu mở rộng nằm ở field `extra` namespaced (`00-foundation` §10). | code review + runtime schema check |
| **INV-PLUG-4** | Mọi `EntityId` do plugin tạo phải xin từ `IdAllocator` của Document (`EngineApi.allocId`), không tự sinh (giữ INV-ID-1). | `EngineApi` |
| **INV-PLUG-5** | Plugin chỉ truy cập tài nguyên có capability đã được cấp; host từ chối phần còn lại với `PfError::Plugin`. | `CapabilityGuard` |
| **INV-PLUG-6** | `activate`/`deactivate` an toàn-idempotent; `deactivate` **dispose toàn bộ** contribution đã đăng ký. | `PluginContext` |
| **INV-PLUG-7** | Kiểm tra tương thích API (`apiVersion` vs `HOST_API_VERSION`) **trước** khi activate; không tương thích ⇒ không activate. | `PluginHost::activate` |
| **INV-PLUG-8** | Không có luồng thực thi plugin nào block main thread quá `PLUGIN_*_TIMEOUT`; hết hạn ⇒ huỷ và báo `plugin-timeout`. | `PluginHost` watchdog |

---

# 2. Tổng quan kiến trúc

Plugin không phải một "if/else" trong core mà là một đơn vị được **discovery → load → activate**, đóng góp hành vi qua **registry** và tiêu thụ **Host API**. Core Engine chỉ biết tới registry và các trait/interface hợp đồng, không biết plugin cụ thể nào tồn tại.

```
                        ┌───────────────────────────────────────────────┐
   Vue UI (main webview)│  PluginHost (frontend, TS)                     │
   Toolbar / Panels ◀───┤   • ContributionRegistry (tools, panels, cmds) │
   Command Palette      │   • Lifecycle FSM  • CapabilityGuard (bridge)  │
                        │   • Hook dispatcher (onBeforeConvert, ...)     │
                        └───────┬───────────────────────┬───────────────┘
                                │ postMessage            │ invokeSafe (vetted allowlist)
                    ┌───────────▼─────────┐              │
                    │  JS/TS Plugin       │              │
                    │  (Web Worker)       │              │
                    │  activate(ctx)      │              │
                    └─────────────────────┘              │
                                                         ▼  Tauri IPC (08-ipc-contract)
        ┌────────────────────────────────────────────────────────────────────┐
        │  Rust Engine (src-tauri)                                             │
        │   • Document / History / PixelBuffer (canonical)                     │
        │   • ConvertPipeline (01)  • Exporter registry (06)  • Palette (04)   │
        │   • PluginHostRust: nạp WASM (wasmtime, component model)             │
        │        └── WASM compute plugin  ── host imports: alloc-id, log, infer│
        │   • (Tier 3) native cdylib loader — chỉ plugin ký & tin cậy           │
        └────────────────────────────────────────────────────────────────────┘
```

Ý tưởng cốt lõi: **hai mặt phẳng đăng ký**.

- **Frontend plane** (JS/TS trong Web Worker): tương tác người dùng và UI — `registerTool`, `registerPanel`, `registerCommand`, orchestration của importer/exporter, và **hooks**.
- **Backend plane** (WASM/native trong Rust host): tính toán nặng trên pixel — `registerConvertStage`, `registerComputeOp`, decoder, và các `paletteOp` nặng.

Một plugin có thể chỉ dùng một mặt phẳng hoặc cả hai (ví dụ AI Upscale: UI command ở frontend + inference compute ở backend).

---

# 3. Manifest schema (`plugin.json`)

Mỗi plugin là một thư mục chứa `plugin.json` + assets code. Manifest **khai báo** (declarative) danh tính, capability, và contribution; hành vi được **bind imperatively** khi `activate` (mô hình VS Code). Khai báo declarative cho phép host dựng menu/toolbar và làm **lazy activation** mà chưa cần chạy code plugin.

## 3.1 Ví dụ manifest

```json
{
  "schemaVersion": 1,
  "id": "com.example.ai-upscale",
  "name": "AI Upscale",
  "version": "1.2.0",
  "apiVersion": "1.0.0",
  "publisher": "Example Studio",
  "description": "Upscale source image with a local ONNX super-resolution model.",
  "engines": { "pixelforge": ">=1.0.0 <2.0.0" },
  "entry": {
    "js": "dist/main.js",
    "wasm": "dist/upscale.component.wasm"
  },
  "activationEvents": [
    "onCommand:com.example.ai-upscale.run",
    "onConvertStage:com.example.ai-upscale.sr"
  ],
  "capabilities": [
    { "type": "model" },
    { "type": "gpu" },
    { "type": "compute" },
    { "type": "network", "data": { "hosts": ["api.example.com"] } }
  ],
  "contributes": {
    "commands": [
      { "id": "com.example.ai-upscale.run", "title": "AI Upscale…", "category": "AI" }
    ],
    "convertStages": [
      { "id": "com.example.ai-upscale.sr", "title": "AI Super-Resolution",
        "slot": "pre-resize", "priority": 100, "computeOp": "upscale" }
    ],
    "panels": [
      { "id": "com.example.ai-upscale.settings", "title": "AI Upscale",
        "location": "right-dock", "icon": "sparkles" }
    ]
  },
  "signature": {
    "algorithm": "ed25519",
    "publicKeyId": "example-studio-2026",
    "value": "base64-signature-over-canonical-manifest-and-file-hashes"
  }
}
```

## 3.2 JSON Schema (draft 2020-12)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://pixelforge.app/schema/plugin-1.json",
  "title": "PixelForgePluginManifest",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "id", "name", "version", "apiVersion", "entry"],
  "properties": {
    "schemaVersion": { "type": "integer", "const": 1 },
    "id":   { "type": "string", "pattern": "^[a-z0-9]+(\\.[a-z0-9][a-z0-9-]*){1,}$",
              "maxLength": 128 },
    "name": { "type": "string", "minLength": 1, "maxLength": 80 },
    "version":    { "type": "string", "pattern": "^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$" },
    "apiVersion": { "type": "string", "pattern": "^\\d+\\.\\d+\\.\\d+$" },
    "publisher":  { "type": "string", "maxLength": 80 },
    "description":{ "type": "string", "maxLength": 512 },
    "engines": {
      "type": "object", "additionalProperties": false,
      "properties": { "pixelforge": { "type": "string" } }
    },
    "entry": {
      "type": "object", "additionalProperties": false,
      "minProperties": 1,
      "properties": {
        "js":     { "type": "string" },
        "wasm":   { "type": "string" },
        "native": { "type": "string" }
      }
    },
    "activationEvents": {
      "type": "array",
      "items": { "type": "string",
        "pattern": "^(onStartup|onDocumentOpen|onCommand:.+|onConvertStage:.+|onExport:.+|onImport:.+|onView:.+)$" }
    },
    "capabilities": { "type": "array", "items": { "$ref": "#/$defs/capability" } },
    "contributes": {
      "type": "object", "additionalProperties": false,
      "properties": {
        "tools":         { "type": "array", "items": { "$ref": "#/$defs/contribTool" } },
        "exporters":     { "type": "array", "items": { "$ref": "#/$defs/contribBasic" } },
        "importers":     { "type": "array", "items": { "$ref": "#/$defs/contribBasic" } },
        "paletteOps":    { "type": "array", "items": { "$ref": "#/$defs/contribBasic" } },
        "convertStages": { "type": "array", "items": { "$ref": "#/$defs/contribStage" } },
        "panels":        { "type": "array", "items": { "$ref": "#/$defs/contribPanel" } },
        "commands":      { "type": "array", "items": { "$ref": "#/$defs/contribCommand" } }
      }
    },
    "signature": {
      "type": "object", "additionalProperties": false,
      "required": ["algorithm", "publicKeyId", "value"],
      "properties": {
        "algorithm":   { "const": "ed25519" },
        "publicKeyId": { "type": "string" },
        "value":       { "type": "string" }
      }
    }
  },
  "$defs": {
    "capability": {
      "type": "object", "required": ["type"], "additionalProperties": false,
      "properties": {
        "type": { "enum": ["fs-read","fs-write","network","gpu","model",
                           "clipboard","ui","compute","long-task"] },
        "data": { "type": "object" }
      },
      "allOf": [
        { "if": { "properties": { "type": { "const": "network" } } },
          "then": { "properties": { "data": {
            "type": "object", "required": ["hosts"],
            "properties": { "hosts": { "type": "array", "items": { "type": "string" } } } } } } },
        { "if": { "properties": { "type": { "enum": ["fs-read","fs-write"] } } },
          "then": { "properties": { "data": {
            "type": "object", "required": ["scopes"],
            "properties": { "scopes": { "type": "array", "items": { "type": "string" } } } } } } }
      ]
    },
    "contribCommand": {
      "type": "object", "required": ["id","title"], "additionalProperties": false,
      "properties": { "id": { "type": "string" }, "title": { "type": "string" },
                      "category": { "type": "string" } }
    },
    "contribTool": {
      "type": "object", "required": ["id","title"], "additionalProperties": false,
      "properties": { "id": { "type": "string" }, "title": { "type": "string" },
                      "icon": { "type": "string" }, "group": { "type": "string" } }
    },
    "contribBasic": {
      "type": "object", "required": ["id","title"], "additionalProperties": false,
      "properties": { "id": { "type": "string" }, "title": { "type": "string" },
                      "extensions": { "type": "array", "items": { "type": "string" } } }
    },
    "contribStage": {
      "type": "object", "required": ["id","title","slot"], "additionalProperties": false,
      "properties": { "id": { "type": "string" }, "title": { "type": "string" },
        "slot": { "enum": ["pre-resize","post-resize","pre-quantize","post-quantize","post-dither"] },
        "priority": { "type": "integer", "minimum": 0, "maximum": 1000 },
        "computeOp": { "type": "string" } }
    },
    "contribPanel": {
      "type": "object", "required": ["id","title","location"], "additionalProperties": false,
      "properties": { "id": { "type": "string" }, "title": { "type": "string" },
        "location": { "enum": ["left-dock","right-dock","bottom-dock","modal"] },
        "icon": { "type": "string" } }
    }
  }
}
```

## 3.3 Kiểu Rust của manifest

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub schema_version: u32,               // = 1
    pub id: String,                        // reverse-dns, kebab
    pub name: String,
    pub version: semver::Version,
    pub api_version: semver::Version,      // plugin API mà plugin nhắm tới
    #[serde(default)] pub publisher: Option<String>,
    #[serde(default)] pub description: Option<String>,
    #[serde(default)] pub engines: Engines,
    pub entry: Entry,
    #[serde(default)] pub activation_events: Vec<String>,
    #[serde(default)] pub capabilities: Vec<Capability>,
    #[serde(default)] pub contributes: Contributes,
    #[serde(default)] pub signature: Option<Signature>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Engines { pub pixelforge: Option<semver::VersionReq> }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    #[serde(default)] pub js: Option<String>,
    #[serde(default)] pub wasm: Option<String>,
    #[serde(default)] pub native: Option<String>,
}

/// Capability — adjacently tagged theo Quy ước S3 (00-foundation §4).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum Capability {
    FsRead  { scopes: Vec<String> },   // vd "project://original/**", "plugin-data://**"
    FsWrite { scopes: Vec<String> },   // vd "project://export/**"
    Network { hosts: Vec<String> },    // allowlist host (không wildcard toàn cục)
    Gpu,
    Model,      // nạp file model từ thư mục plugin
    Clipboard,
    Ui,         // đóng góp panel/webview
    Compute,    // đăng ký compute stage nặng (WASM)
    LongTask,   // chạy background task có progress
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Contributes {
    #[serde(default)] pub tools: Vec<ContribTool>,
    #[serde(default)] pub exporters: Vec<ContribBasic>,
    #[serde(default)] pub importers: Vec<ContribBasic>,
    #[serde(default)] pub palette_ops: Vec<ContribBasic>,
    #[serde(default)] pub convert_stages: Vec<ContribStage>,
    #[serde(default)] pub panels: Vec<ContribPanel>,
    #[serde(default)] pub commands: Vec<ContribCommand>,
}
// ContribTool/ContribBasic/ContribStage/ContribPanel/ContribCommand: mirror JSON Schema §3.2.

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Signature {
    pub algorithm: String,     // "ed25519"
    pub public_key_id: String,
    pub value: String,         // base64
}
```

## 3.4 Kiểu TypeScript (mirror)

```ts
export interface PluginManifest {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;      // semver
  apiVersion: string;   // semver
  publisher?: string;
  description?: string;
  engines?: { pixelforge?: string };
  entry: { js?: string; wasm?: string; native?: string };
  activationEvents?: string[];
  capabilities?: Capability[];
  contributes?: Contributes;
  signature?: { algorithm: 'ed25519'; publicKeyId: string; value: string };
}

export type Capability =
  | { type: 'fs-read';  data: { scopes: string[] } }
  | { type: 'fs-write'; data: { scopes: string[] } }
  | { type: 'network';  data: { hosts: string[] } }
  | { type: 'gpu' } | { type: 'model' } | { type: 'clipboard' }
  | { type: 'ui' } | { type: 'compute' } | { type: 'long-task' };

export interface Contributes {
  tools?: ContribTool[];
  exporters?: ContribBasic[];
  importers?: ContribBasic[];
  paletteOps?: ContribBasic[];
  convertStages?: ContribStage[];
  panels?: ContribPanel[];
  commands?: ContribCommand[];
}
```

---

# 4. Lifecycle

## 4.1 State machine

```
 discover(manifest)      verify + compat check        activate(ctx)          deactivate()
Discovered ─────▶ Installed ─────────────────▶ Loaded ───────────▶ Activated ─────────▶ Deactivated
     │                │  fail                    │  fail                                    │
     ▼                ▼                          ▼                                          │ unload()
  Rejected         Rejected                    Failed ◀───────── (hook/compute timeout) ────┘
                                                                                             ▼
                                                                                         Unloaded
```

| Trạng thái | Ý nghĩa | Contribution live? | Code chạy? |
|------------|---------|--------------------|------------|
| `Discovered` | manifest đã parse | không | không |
| `Installed` | đã verify chữ ký + capability được cấp | không | không |
| `Loaded` | Worker/WASM đã nạp, exports resolved, chưa `activate` | không | không |
| `Activated` | `activate(ctx)` chạy xong; contribution đã đăng ký | **có** | có |
| `Deactivated` | contribution đã dispose; state có thể giữ để reactivate | không | không |
| `Failed` | lỗi trong load/activate/timeout | không | không |
| `Unloaded` | Worker/WASM instance đã drop | không | không |

**Lazy activation**: plugin ở `Loaded` cho tới khi một `activationEvent` xảy ra (vd người dùng mở panel, gọi command). `onStartup` là eager. Điều này giữ thời gian khởi động app không tăng tuyến tính theo số plugin.

## 4.2 Điểm vào plugin (JS/TS)

```ts
export interface PixelForgePlugin {
  activate(ctx: PluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
}
// entry.js phải `export default` một object thoả PixelForgePlugin
```

`activate` là nơi bind hành vi vào các contribution đã khai báo. Mọi `Disposable` push vào `ctx.subscriptions` sẽ được host tự dispose khi `deactivate` (giữ INV-PLUG-6).

## 4.3 `PluginHost` (Rust) — hợp đồng

```rust
pub struct PluginRecord {
    pub manifest: PluginManifest,
    pub root: std::path::PathBuf,
    pub state: PluginState,
    pub trust: TrustTier,
    pub granted: Vec<Capability>,   // sau khi user chấp thuận
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PluginState { Discovered, Installed, Loaded, Activated, Deactivated, Failed, Unloaded }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TrustTier { FirstParty, Verified, ThirdParty }

pub trait PluginHost {
    fn discover(&mut self, root: &std::path::Path) -> PfResult<String>;   // -> plugin id
    fn install(&mut self, id: &str) -> PfResult<()>;   // verify sig + grant caps
    fn load(&mut self, id: &str) -> PfResult<()>;
    fn activate(&mut self, id: &str) -> PfResult<()>;  // check compat (INV-PLUG-7)
    fn deactivate(&mut self, id: &str) -> PfResult<()>;
    fn unload(&mut self, id: &str) -> PfResult<()>;
    fn state(&self, id: &str) -> Option<PluginState>;
}
```

**Thứ tự chuẩn khi mở app**: `discover` toàn bộ thư mục plugin → `install` (verify) → `load` cho plugin có `onStartup`, phần còn lại nạp lười → `activate` theo activation event. Lỗi ở bất kỳ bước nào **cô lập plugin đó** (`Failed`) mà không làm sập host (giữ mục tiêu "không ảnh hưởng Core Engine").

---

# 5. Loại plugin & sandbox

## 5.1 Ba môi trường thực thi

| Tiêu chí | **JS/TS (Web Worker)** | **WASM (wasmtime, component model)** | **Native (cdylib, dlopen)** |
|----------|------------------------|--------------------------------------|-----------------------------|
| Vị trí chạy | Frontend, off-main-thread | Rust host (backend) | Rust host (in-process) |
| Sandbox | Worker: không DOM, không network trực tiếp, chỉ `postMessage` | Mạnh: bộ nhớ tuyến tính cô lập, không ambient authority, giới hạn fuel/epoch/memory | **Không** — full native, cùng address space |
| Hiệu năng compute | Trung bình (JIT JS) | Cao, gần native, deterministic | Cao nhất |
| Portability | Cao | Cao (một artifact chạy mọi OS) | Thấp (build theo target, ABI fragile) |
| Truy cập GPU/ML | Qua host `infer` | Qua host `infer` (`ort`) | Trực tiếp (ort/cuda) |
| Rủi ro bảo mật | Thấp | Thấp | **Cao** (RCE nếu độc hại) |
| Phù hợp | Tool, panel, command, orchestration, hooks | Convert stage nặng, palette op nặng, filter, generator | Chỉ first-party đã ký, cần perf/GPU tối đa |

## 5.2 Khuyến nghị

- **Mặc định cho plugin bên thứ ba**: **JS/TS (Web Worker) cho UI + tương tác**, **WASM cho compute**. Cặp này sandbox-by-default, portable, và đủ mạnh cho mọi ví dụ trong README ngoại trừ inference GPU cực nặng.
- **WASM là kênh compute chuẩn** để tôn trọng nguyên tắc README ("xử lý ảnh bằng Rust"): WASM chạy **trong Rust host**, không đụng DOM, và các phép nặng như super-resolution ủy quyền cho host function `infer` (dùng `ort`/ONNX Runtime native) thay vì tự chạy trong WASM.
- **Native cdylib chỉ dành cho `TrustTier::FirstParty` đã ký** (vd bundled AI với CUDA). **Không** cho phép cài native plugin bên thứ ba từ marketplace mặc định; muốn bật phải qua cờ "developer mode" + cảnh báo rõ.

Rationale: đây là đánh đổi giữa perf và blast radius. Native cho perf tối đa nhưng phá vỡ cô lập (một crash/expl trong native = crash/expl toàn app). WASM giữ ~90% perf mà vẫn cô lập được, nên là điểm cân bằng cho hệ sinh thái mở.

## 5.3 Mô hình permission (capability-based)

Nguyên tắc: **deny-by-default, least privilege, no ambient authority**. Không capability nào được ngầm định; mọi truy cập tài nguyên phải khớp một capability đã **cấp** (granted), khác với **khai báo** (declared) trong manifest — user chấp thuận biến declared → granted.

| Capability | Cho phép | Enforce bởi |
|------------|----------|-------------|
| `fs-read { scopes }` | Đọc file trong scope (glob) | `CapabilityGuard` khớp path đã canonicalize |
| `fs-write { scopes }` | Ghi file trong scope | như trên, chặn path traversal `..` |
| `network { hosts }` | fetch tới host trong allowlist (không wildcard `*`) | bridge kiểm tra hostname trước khi cho `fetch` |
| `gpu` | Dùng GPU backend cho inference | host `infer` chọn EP GPU |
| `model` | Nạp file model từ `plugin://<id>/models/**` | `infer`/loader |
| `clipboard` | Đọc/ghi clipboard | Tauri clipboard plugin, scope theo cấp |
| `ui` | Đóng góp panel/webview | `PanelHost` |
| `compute` | Đăng ký convert stage / compute op WASM | `ConvertPipeline` |
| `long-task` | Chạy background task có progress/cancel | task scheduler |

Scope URI schemes chuẩn:

| Scheme | Ánh xạ | Ghi chú |
|--------|--------|---------|
| `plugin-data://**` | thư mục dữ liệu riêng của plugin | luôn được cấp, có quota `PLUGIN_STORAGE_QUOTA_BYTES` |
| `plugin://<id>/**` | thư mục cài đặt của plugin | read-only |
| `project://<subdir>/**` | trong bundle `.pixelforge` (`00-foundation` §7.2) | cần capability tương ứng; chỉ subdir hợp lệ: `original`, `working`, `palette`, `export` |

```rust
pub struct CapabilityGuard { granted: Vec<Capability> }

impl CapabilityGuard {
    pub fn check_fs_read(&self, path: &std::path::Path) -> PfResult<()> {
        self.match_scope(path, /*write=*/false)
            .then_some(()).ok_or(PfError::Plugin(
                PluginError::Failed { name: "fs-read".into(),
                    message: format!("denied: {}", path.display()) }))
    }
    pub fn check_network(&self, host: &str) -> PfResult<()> { /* ... */ Ok(()) }
    fn match_scope(&self, path: &std::path::Path, write: bool) -> bool { /* glob + canonicalize */ true }
}
```

## 5.4 Ánh xạ tới Tauri v2 capabilities

Plugin JS **không** có `invoke` trực tiếp; nó chỉ nói chuyện với `PluginHost` qua `postMessage`. `PluginHost` (chạy trong main webview đã được Tauri cấp capabilities) mới là bên gọi `invoke`. Do đó bề mặt tấn công thu về **một allowlist command** mà host chịu forward.

- Main webview chỉ được cấp các Tauri permission tối thiểu mà app cần; **không** cấp `fs:default`, `shell:*`, `http:default` broad cho webview.
- Truy cập fs/network của plugin đi qua **command engine chuyên biệt** (`plugin_fs_read`, `plugin_fs_write`, `plugin_fetch`) có tham số `pluginId`; command tra `granted` capability của plugin đó rồi mới thực thi. Nhờ vậy scope của plugin **hẹp hơn** scope của webview.

Ví dụ Tauri capability file cho main webview (khoá network/fs ở tầng webview, mở qua engine command có kiểm soát):

```json
{
  "identifier": "main-window",
  "windows": ["main"],
  "permissions": [
    "core:event:default",
    "core:window:allow-set-title",
    { "identifier": "core:default" }
  ]
}
```

Ghi chú: mọi lời gọi `fetch`/fs của plugin **không** dùng Tauri `http`/`fs` scope ở webview mà dùng command engine tự viết, để capability của plugin và của webview độc lập. Chi tiết command ở `08-ipc-contract`.

## 5.5 Giới hạn tài nguyên (constants)

```rust
pub const MAX_INSTALLED_PLUGINS: usize   = 256;
pub const MAX_ACTIVE_PLUGINS: usize      = 128;
pub const PLUGIN_ACTIVATE_TIMEOUT_MS: u64 = 5_000;
pub const PLUGIN_HOOK_TIMEOUT_MS: u64     = 2_000;   // hook đồng bộ trên hot path
pub const PLUGIN_COMPUTE_TIMEOUT_MS: u64  = 60_000;  // convert stage / generator
pub const WASM_MEMORY_MAX_BYTES: usize    = 512 * 1024 * 1024;
pub const WASM_FUEL_PER_CALL: u64         = 20_000_000_000; // wasmtime fuel; hết → trap
pub const PLUGIN_STORAGE_QUOTA_BYTES: u64 = 256 * 1024 * 1024;
```

Watchdog: hook vượt `PLUGIN_HOOK_TIMEOUT_MS` bị bỏ qua (log `plugin-timeout`) và không được block convert/render; compute vượt `PLUGIN_COMPUTE_TIMEOUT_MS` bị trap qua wasmtime `epoch_deadline` → `PfError::Plugin(PluginError::Failed{..})` (giữ INV-PLUG-8).

---

# 6. Host API surface / extension points

`PluginContext` là toàn bộ bề mặt mà plugin JS/TS thấy. Mọi phương thức `register*` trả `Disposable`.

```ts
export interface Disposable { dispose(): void }

export interface PluginContext {
  readonly pluginId: string;
  readonly apiVersion: string;                 // HOST_API_VERSION thực tế
  readonly capabilities: ReadonlySet<string>;  // capability type đã được cấp
  readonly subscriptions: Disposable[];        // push để auto-dispose khi deactivate

  // --- Extension points (§6.1–6.7) ---
  registerTool(t: ToolContribution): Disposable;
  registerExporter(e: ExporterContribution): Disposable;
  registerImporter(i: ImporterContribution): Disposable;
  registerPaletteOp(o: PaletteOpContribution): Disposable;
  registerConvertStage(s: ConvertStageContribution): Disposable;
  registerPanel(p: PanelContribution): Disposable;
  registerCommand(c: CommandContribution): Disposable;

  // --- Hooks (§6.9) ---
  onDocumentOpen(fn: (e: DocumentEvent) => void): Disposable;
  onDocumentClose(fn: (e: DocumentEvent) => void): Disposable;
  onBeforeConvert(fn: (c: ConvertConfig) => ConvertConfig | void | Promise<ConvertConfig | void>): Disposable;
  onAfterConvert(fn: (r: ConvertResultMeta) => void): Disposable;
  onBeforeExport(fn: (c: ExportConfig) => ExportConfig | void): Disposable;
  onAfterExport(fn: (r: ExportResultMeta) => void): Disposable;
  onSelectionChange(fn: (s: SelectionRecord | null) => void): Disposable;
  onActiveLayerChange(fn: (id: LayerId) => void): Disposable;

  // --- Host services ---
  readonly engine: EngineApi;    // §6.8 — tập con an toàn của 08-ipc-contract
  readonly ui: UiApi;
  readonly log: Logger;
  readonly storage: PluginStorage;
}
```

Tất cả toạ độ trong callback thuộc **pixel-grid space** (`00-foundation` §3), gốc top-left, y-down.

## 6.1 `registerTool` — công cụ Pixel Editor

Tool là mấu chốt cho INV-ARCH-1/INV-PLUG-1: tool xử lý pointer, vẽ **preview transient**, và khi commit thì phát `CommandRecord` cho engine áp dụng (không tự ghi buffer canonical).

```ts
export interface GridPoint { x: number; y: number }   // pixel-grid space, có thể âm (layer offset)

export interface ToolPointerEvent {
  grid: GridPoint;          // ô đang trỏ (đã floor theo INV-COORD-2)
  fractional: GridPoint;    // vị trí liên tục trong grid space (cho snap/sub-pixel)
  buttons: number;
  shiftKey: boolean; altKey: boolean; ctrlKey: boolean;
}

export interface ToolSession {
  readonly activeLayerId: LayerId;
  readonly activeFrameId: FrameId;
  readonly primaryColor: Rgba8;
  readonly secondaryColor: Rgba8;
  readonly selection: SelectionRecord | null;   // giới hạn vùng vẽ nếu có

  // Preview overlay transient — hợp lệ theo INV-ARCH-1 (đang trong thao tác vẽ).
  // Vẽ lên surface Canvas do host cấp, KHÔNG phải DOM (INV-PLUG-2).
  previewPixel(p: GridPoint, c: Rgba8): void;
  previewClear(): void;

  // Đọc read-only 1 pixel từ buffer canonical (proxied qua engine).
  sample(p: GridPoint): Promise<Rgba8>;

  // Commit thành 1 undoable step. deltas nhỏ (sparse) theo 00-foundation §5.11.
  commit(patch: PixelPatchInput): void;
}

export interface PixelPatchInput {
  // before có thể để engine tự điền bằng cách đọc buffer; plugin chỉ cần cung cấp after.
  deltas: { x: number; y: number; after: Rgba8 }[];
  label?: string;         // "Pencil", "My Brush" → hiển thị "Undo My Brush"
  mergeKey?: string;      // gộp các commit liên tiếp cùng key thành 1 step (drag)
}

export interface ToolContribution {
  id: string;             // trùng contributes.tools[].id
  onActivate?(s: ToolSession): void;
  onPointerDown?(ev: ToolPointerEvent, s: ToolSession): void;
  onPointerMove?(ev: ToolPointerEvent, s: ToolSession): void;
  onPointerUp?(ev: ToolPointerEvent, s: ToolSession): void;
  onDeactivate?(): void;
  options?: ToolOptionSpec[];   // render trong options bar
}

export type ToolOptionSpec =
  | { key: string; kind: 'number'; label: string; min?: number; max?: number; step?: number; default: number }
  | { key: string; kind: 'boolean'; label: string; default: boolean }
  | { key: string; kind: 'enum'; label: string; choices: { value: string; label: string }[]; default: string }
  | { key: string; kind: 'color'; label: string; default: Rgba8 };
```

`commit()` chuyển thành `CommandRecord::DrawPixels(PixelPatch)` (hoặc `ReplaceColor`) đúng như `00-foundation` §5.11; engine điền `before` từ buffer canonical và đẩy vào `History`. `mergeKey` ánh xạ tới `Command::merge()` để một lần kéo chuột = một Undo (INV-CMD-1).

## 6.2 `registerExporter` / `registerImporter`

```ts
export interface ExportInput {
  // Ảnh đã compose sẵn (read-only snapshot) do engine dựng — plugin không tự compose layer.
  image: PixelSnapshot;            // 00-foundation §5.4
  tilesets: Tileset[];             // 00-foundation §5.9 (nếu export tileset)
  palettes: Palette[];
  meta: DocumentMetadata;
  targetPath: string;              // trong scope fs-write đã cấp
  options: Record<string, unknown>;
}
export interface ExportResult { files: { path: string; bytes?: ArrayBuffer }[] }

export interface ExporterContribution {
  id: string;
  export(input: ExportInput): Promise<ExportResult>;   // bytes ghi bởi host qua fs-write scope
}

export interface ImporterContribution {
  id: string;
  // Trả buffer đã decode; heavy decode nên ủy quyền WASM/engine. Header + bytes theo §5.4.
  import(bytes: ArrayBuffer, hint: { extension: string }): Promise<PixelSnapshot>;
}
```

Rationale: exporter **không** tự đọc layer/compose (giữ INV-ARCH-1) mà nhận `PixelSnapshot` đã compose từ engine; nó chỉ đóng gói format. Godot/Unity/PNG exporter core là built-in exporter chạy hoàn toàn ở Rust (xem `06-export`); exporter bên thứ ba (vd Tiled `.tmx`) chạy JS + ghi qua `fs-write`.

## 6.3 `registerPaletteOp`

```ts
export interface PaletteOpContext {
  palette: Palette;                 // 00-foundation §5.3
  selectionEntries?: PaletteEntryId[];
  options: Record<string, unknown>;
}
export interface PaletteOpResult {
  // Trả palette mới; nếu đổi thứ tự/xoá entry, engine tự remap index (INV-PAL-2, xem 04).
  entries: PaletteEntry[];
  label: string;                    // "Merge Similar (AI)"
}
export interface PaletteOpContribution {
  id: string;
  run(ctx: PaletteOpContext): Promise<PaletteOpResult>;
}
```

Phép so màu dùng OKLab `distance` (`00-foundation` §5.2). Op nặng (K-means palette) ủy quyền WASM `computeOp`. Kết quả áp qua một `CommandRecord` do `04-palette-system` định nghĩa để undoable.

## 6.4 `registerConvertStage` — chèn vào image pipeline (`01`)

```ts
export type ConvertSlot = 'pre-resize' | 'post-resize' | 'pre-quantize' | 'post-quantize' | 'post-dither';

export interface ConvertStageContribution {
  id: string;
  slot: ConvertSlot;
  priority: number;                  // 0..1000; nhỏ chạy trước trong cùng slot
  computeOp: string;                 // tên export trong WASM module (heavy compute chạy Rust host)
  configSchema?: ToolOptionSpec[];   // tham số hiển thị trong Convert panel
}
```

Pipeline `01-image-pipeline`: `decode → [pre-resize] → resize → [post-resize] → quantize → [pre/post-quantize] → dither → [post-dither]`. Stage nhận `PixelBuffer` (qua WASM buffer-view) + params JSON, trả buffer mới; **thuần**, không side-effect ngoài. Vì chạy trong Rust host, ràng buộc "xử lý ảnh ở Rust" được giữ. Đây là điểm tích hợp cho AI Upscale (`pre-resize`) và AI Pixel Cleanup (`post-dither`).

## 6.5 `registerPanel` — UI (không render pixel bằng DOM)

```ts
export interface PanelContribution {
  id: string;
  location: 'left-dock' | 'right-dock' | 'bottom-dock' | 'modal';
  // Panel dựng bằng một mini-DSL an toàn (JSON-based) HOẶC một sandboxed webview.
  // Không cho phép chèn DOM tùy ý vào main webview (bảo mật + INV-PLUG-2).
  render(host: PanelHost): void;
}

export interface PanelHost {
  // Widget khai báo — host render bằng Vue trong main app.
  form(spec: ToolOptionSpec[], onChange: (values: Record<string, unknown>) => void): void;
  button(label: string, onClick: () => void): void;
  progress(value01: number, label?: string): void;
  // Nếu panel cần vẽ pixel/preview: host cấp một Canvas surface (KHÔNG DOM pixel).
  canvasSurface(width: number, height: number): PanelCanvas;
}
export interface PanelCanvas { blit(snap: PixelSnapshot): void; clear(): void }
```

Rationale INV-PLUG-2: plugin **không** được inject HTML tuỳ ý (vừa vi phạm "no DOM pixel", vừa là bề mặt XSS). UI plugin khai báo widget qua `PanelHost` (host render bằng Vue), và nếu cần preview ảnh thì dùng `PanelCanvas` blit `PixelSnapshot` lên Canvas — thống nhất với `02-canvas-renderer`.

## 6.6 `registerCommand`

```ts
export interface CommandContribution {
  id: string;                     // trùng contributes.commands[].id
  run(args?: unknown): void | Promise<void>;
}
```

Command xuất hiện trong Command Palette và có thể gắn keybinding. Là entrypoint gọn cho "AI Upscale…", "Generate Terrain…".

## 6.7 `EngineApi` — tập con an toàn của IPC

```ts
export type IdKind = 'layer' | 'frame' | 'tile' | 'tileset' | 'palette' | 'palette-entry';

export interface EngineApi {
  getDocumentState(): Promise<DocumentState>;                 // 00-foundation §5.10 (không kèm pixel)
  readSnapshot(layerId: LayerId, frameId: FrameId): Promise<PixelSnapshot>; // read-only

  allocId<B extends string>(kind: IdKind): Promise<Id<B>>;    // INV-PLUG-4 / INV-ID-1

  applyCommand(rec: CommandRecord): Promise<void>;            // undoable, 00-foundation §5.11
  // Gom nhiều lệnh thành 1 undo step (Composite command — do 03-undo-history định nghĩa).
  transaction(label: string, fn: (tx: EngineTx) => Promise<void>): Promise<void>;

  // Chạy 1 compute op của WASM module (cùng plugin) trong Rust host.
  runCompute(op: string, input: ComputeInput): Promise<ComputeOutput>;

  // fs — chỉ hoạt động nếu có capability fs-read/fs-write khớp scope.
  readAsset(uri: string): Promise<ArrayBuffer>;
  writeAsset(uri: string, bytes: ArrayBuffer): Promise<void>;
}

export interface EngineTx { applyCommand(rec: CommandRecord): void }
export interface ComputeInput  { header: PixelBufferHeader; bytes: ArrayBuffer; params: unknown }
export interface ComputeOutput { header: PixelBufferHeader; bytes: ArrayBuffer }
```

`applyCommand`/`transaction` là **con đường duy nhất** plugin đổi Document (INV-PLUG-1). `allocId` là **con đường duy nhất** lấy ID mới (INV-PLUG-4). `readSnapshot`/`ComputeOutput` truyền pixel qua **binary channel** (`00-foundation` §8.3), không qua JSON.

## 6.8 Bảng tổng hợp extension point

| Extension point | Plane | Core type liên quan | Doc chi tiết |
|-----------------|-------|---------------------|--------------|
| `registerTool` | frontend | `PixelPatch`/`CommandRecord`, `Rgba8`, `LayerId` | `03-undo-history` |
| `registerExporter` | frontend | `PixelSnapshot`, `Tileset`, `Palette` | `06-export` |
| `registerImporter` | frontend | `PixelSnapshot` | `06-export`, `01` |
| `registerPaletteOp` | frontend (+WASM) | `Palette`, `PaletteEntry`, `Oklab` | `04-palette-system` |
| `registerConvertStage` | backend (WASM) | `PixelBuffer` | `01-image-pipeline` |
| `registerPanel` | frontend | `PixelSnapshot` (preview) | `02-canvas-renderer` |
| `registerCommand` | frontend | — | `08-ipc-contract` |

## 6.9 Hooks

Hook cho phép plugin quan sát/biến đổi mà không thêm extension point.

| Hook | Chữ ký | Kiểu | Ghi chú |
|------|--------|------|---------|
| `onDocumentOpen` | `(DocumentEvent) => void` | observe | sau khi Document sẵn sàng |
| `onDocumentClose` | `(DocumentEvent) => void` | observe | trước unload document |
| `onBeforeConvert` | `(ConvertConfig) => ConvertConfig \| void` | **transform** | có thể sửa config (vd ép palette AI) |
| `onAfterConvert` | `(ConvertResultMeta) => void` | observe | metrics/telemetry cục bộ |
| `onBeforeExport` | `(ExportConfig) => ExportConfig \| void` | transform | chèn metadata engine-specific |
| `onAfterExport` | `(ExportResultMeta) => void` | observe | post-process (mở thư mục...) |
| `onSelectionChange` | `(SelectionRecord \| null) => void` | observe | cập nhật panel |
| `onActiveLayerChange` | `(LayerId) => void` | observe | — |

**Hợp đồng hook**: hook `transform` chạy tuần tự theo thứ tự ưu tiên; giá trị trả tiếp tục cho hook sau. Hook `observe` không được sửa state (nhận bản đông cứng). Hook vượt `PLUGIN_HOOK_TIMEOUT_MS` bị bỏ qua (INV-PLUG-8), không được chặn hot path convert/render.

---

# 7. Luồng dữ liệu tôn trọng invariant (sequence)

## 7.1 Tool plugin vẽ một nét — giữ INV-ARCH-1 & Undo

```
User drags        Worker(tool)             PluginHost(FE)          Rust Engine
  │ pointerDown ─────▶ onPointerDown                                   
  │                    previewPixel() ─────▶ draw overlay (Canvas surface, transient)
  │ pointerMove ─────▶ onPointerMove
  │                    previewPixel() ─────▶ overlay update
  │ pointerUp ───────▶ onPointerUp
  │                    commit(patch) ──────▶ applyCommand(DrawPixels) ──▶ History.push()
  │                                                                       apply() → buffer canonical
  │                    previewClear() ─────▶ clear overlay
  │                                          re-render ◀──────────────── snapshot (binary channel)
```

Buffer canonical chỉ đổi tại `apply()` trong Rust; overlay chỉ là transient trong phạm vi thao tác (INV-ARCH-1 hợp lệ); Undo hoạt động vì đi qua `CommandRecord` (INV-CMD-1).

## 7.2 Convert stage plugin (WASM) — giữ "xử lý ảnh ở Rust"

```
ConvertPipeline (Rust, 01) ──▶ tới slot 'pre-resize'
   └─▶ PluginHostRust.run_compute(pluginId, "upscale", buffer_view, params)
          └─▶ wasmtime instance (fuel/epoch guarded)
                 └─▶ (nếu cần AI) host import `infer` ──▶ ort ONNX Runtime (native, GPU/CPU)
          ◀── buffer-view kết quả
   ◀── PixelBuffer mới ──▶ tiếp tục resize → quantize → dither
```

WASM chạy trong Rust host; không đụng DOM, có sandbox + timeout. Inference nặng do host `infer` (native `ort`) đảm nhiệm, không nằm trong WASM.

---

# 8. Dogfooding — core là plugin nội bộ

Để chứng minh API "đủ mạnh", **các tính năng core được cài đặt chính bằng các extension point trên**, đăng ký lúc khởi động dưới `TrustTier::FirstParty`, cờ `builtin: true`, được cấp mọi capability và **không** chịu prompt permission. Nếu một tính năng core không diễn đạt được qua API, đó là tín hiệu API thiếu — phải bổ sung API, không "chọc thủng" core.

| Tính năng README | Extension point | Plugin id nội bộ | Plane |
|------------------|-----------------|------------------|-------|
| Pencil, Eraser, Bucket, Picker, Line, Rectangle, Circle | `registerTool` | `pixelforge.core.tools.*` | FE |
| Selection, Move, Flip, Rotate | `registerTool` | `pixelforge.core.tools.transform` | FE |
| Nearest/Bilinear/Bicubic/Lanczos resize | `registerConvertStage` (`post-resize`) | `pixelforge.core.resize` | WASM/Rust |
| Quantize (color count) | `registerConvertStage` (`pre-quantize`) | `pixelforge.core.quantize` | Rust |
| Floyd-Steinberg / Bayer / Atkinson / Sierra | `registerConvertStage` (`post-quantize`) | `pixelforge.core.dither` | Rust |
| Extract/Merge/Replace/Sort color | `registerPaletteOp` | `pixelforge.core.palette.*` | FE/WASM |
| Import PNG/JPG/WEBP | `registerImporter` | `pixelforge.core.import.image` | Rust |
| Export PNG / Tileset / Godot / Unity | `registerExporter` | `pixelforge.core.export.*` | Rust |
| Palette panel, Tileset panel, Layers panel | `registerPanel` | `pixelforge.core.panel.*` | FE |
| Auto Slice, Detect Bounding Box | `registerCommand` + `registerPanel` | `pixelforge.core.spritesheet` | FE/WASM |

Điểm khác biệt duy nhất giữa built-in và third-party: **trust tier** (built-in được ký bởi khoá app, cấp full capability, bỏ qua prompt) và **thứ tự nạp** (built-in `onStartup`, eager). Cùng registry, cùng hợp đồng type.

```rust
// Đăng ký built-in lúc khởi động — cùng đường với third-party.
fn register_builtins(host: &mut dyn PluginHost) -> PfResult<()> {
    for id in ["pixelforge.core.tools", "pixelforge.core.resize",
               "pixelforge.core.dither", "pixelforge.core.export"] {
        host.discover(&builtin_root(id))?;
        host.install(id)?;    // TrustTier::FirstParty ⇒ verify bằng khoá app, cấp full cap
        host.load(id)?;
        host.activate(id)?;
    }
    Ok(())
}
```

---

# 9. Ví dụ đầy đủ

## 9.1 AI Upscale

Mục tiêu: nâng chi tiết ảnh **nguồn** trước bước resize/convert bằng super-resolution model.

### 9.1.1 AI chạy ở đâu & ranh giới privacy

| Chế độ | Nơi chạy | Capability | Dữ liệu rời máy? |
|--------|----------|------------|------------------|
| **`local` (mặc định)** | Rust host qua `ort` (ONNX Runtime), model bundled trong plugin | `model`, `gpu` (optional) | **Không** |
| `remote` (opt-in) | API bên thứ ba | `network { hosts: [...] }` | **Có** — chỉ sau consent |

Chính sách privacy (bắt buộc):

- Mặc định `local`; app **không** gửi pixel ra ngoài nếu không có capability `network` đã cấp.
- Chuyển sang `remote` yêu cầu: (1) capability `network` declared + granted, (2) một **consent dialog một lần** nêu rõ "ảnh sẽ được gửi tới `api.example.com`", (3) host chỉ cho fetch tới host trong allowlist.
- Không có `network` capability ⇒ tùy chọn `remote` bị ẩn/disable ở UI.

### 9.1.2 Manifest

Xem §3.1 (đã dùng chính AI Upscale làm ví dụ). Điểm chính: `capabilities: [model, gpu, compute, network{api.example.com}]`; `contributes.convertStages[0]` gắn slot `pre-resize` với `computeOp: "upscale"`; `contributes.commands[0]` cho entry "AI Upscale…".

### 9.1.3 Khung code JS (frontend)

```ts
import type { PixelForgePlugin, PluginContext } from '@pixelforge/plugin-api';

let mode: 'local' | 'remote' = 'local';
let scale = 2;

const plugin: PixelForgePlugin = {
  activate(ctx: PluginContext) {
    // Panel cấu hình
    ctx.subscriptions.push(ctx.registerPanel({
      id: 'com.example.ai-upscale.settings',
      location: 'right-dock',
      render(host) {
        host.form(
          [
            { key: 'scale', kind: 'enum', label: 'Scale',
              choices: [{value:'2',label:'2x'},{value:'4',label:'4x'}], default: '2' },
            { key: 'mode', kind: 'enum', label: 'Inference',
              choices: [
                { value: 'local', label: 'Local (on-device)' },
                // Ẩn nếu không có capability network:
                ...(ctx.capabilities.has('network')
                    ? [{ value: 'remote', label: 'Remote API' }] : []),
              ], default: 'local' },
          ],
          (v) => { scale = Number(v.scale); mode = v.mode as typeof mode; },
        );
      },
    }));

    // Convert stage được engine gọi trong pipeline (heavy compute → WASM/ort).
    ctx.subscriptions.push(ctx.registerConvertStage({
      id: 'com.example.ai-upscale.sr',
      slot: 'pre-resize',
      priority: 100,
      computeOp: 'upscale',                 // export trong upscale.component.wasm
      configSchema: [],
    }));

    // Command chạy thủ công trên layer đang chọn.
    ctx.subscriptions.push(ctx.registerCommand({
      id: 'com.example.ai-upscale.run',
      async run() {
        const st = await ctx.engine.getDocumentState();
        const layerId = st.layers[st.layers.length - 1].id;
        const frameId = st.frames[0].id;
        const snap = await ctx.engine.readSnapshot(layerId, frameId);

        if (mode === 'remote' && !ctx.capabilities.has('network')) {
          ctx.log.warn('remote mode requires network capability'); return;
        }
        const out = await ctx.engine.runCompute('upscale', {
          header: snap.header, bytes: snap.bytes, params: { scale, mode },
        });

        // Áp kết quả như 1 undo step: thay pixel của cel bằng buffer mới.
        await ctx.engine.transaction('AI Upscale', (tx) => {
          tx.applyCommand({
            type: 'draw-pixels',
            data: diffToPatch(layerId, frameId, snap, out),  // build PixelPatch
          });
          return Promise.resolve();
        });
      },
    }));
  },
  deactivate() { /* subscriptions auto-disposed */ },
};
export default plugin;
```

### 9.1.4 Khung compute WASM (WIT + Rust)

```wit
// pixelforge:plugin@1.0.0 — world cho compute plugin
package pixelforge:plugin@1.0.0;

interface host {
  enum log-level { trace, debug, info, warn, error }
  log: func(level: log-level, msg: string);
  // Inference do host cung cấp (ort/ONNX). Guarded bởi capability model/gpu.
  open-session: func(model-path: string) -> result<u32, string>;
  infer: func(session: u32, input: list<f32>, shape: list<u32>) -> result<list<f32>, string>;
}

interface compute {
  record buffer-view { width: u32, height: u32, stride: u32, data: list<u8> }
  // params là JSON string (Quy ước S1/S2 của 00-foundation).
  process: func(op: string, input: buffer-view, params: string) -> result<buffer-view, string>;
}

world plugin { import host; export compute; }
```

```rust
// Bên trong WASM component (biên dịch sang wasm32) — pseudo, dùng bindings sinh từ WIT.
wit_bindgen::generate!({ world: "plugin" });

struct Component;

impl exports::compute::Guest for Component {
    fn process(op: String, input: BufferView, params: String) -> Result<BufferView, String> {
        if op != "upscale" { return Err(format!("unknown op {op}")); }
        let cfg: UpscaleParams = serde_json::from_str(&params).map_err(|e| e.to_string())?;

        // Tiền xử lý → tensor f32 CHW normalized
        let tensor = to_tensor(&input);
        let shape = vec![1, 3, input.height, input.width];

        // Ủy quyền inference cho host (ort native, GPU nếu có capability gpu).
        let session = host::open_session("plugin://com.example.ai-upscale/models/sr_x2.onnx")?;
        let out = host::infer(session, &tensor, &shape)?;

        // Hậu xử lý → buffer-view (RGBA8, straight alpha, row-major — 00-foundation §3.3)
        Ok(from_tensor(&out, input.width * cfg.scale, input.height * cfg.scale))
    }
}
export!(Component);
```

Host phía Rust cung cấp `infer` (giữ ràng buộc "AI/xử lý ảnh ở Rust"):

```rust
// Host import cho WASM — chỉ mở khi plugin có capability Model (+Gpu optional).
fn host_infer(guard: &CapabilityGuard, session: u32,
              input: &[f32], shape: &[u32]) -> Result<Vec<f32>, String> {
    guard.require(&Capability::Model).map_err(|e| e.to_string())?;
    // ort::Session đã tạo ở open-session; chọn CUDA/CoreML EP nếu có Capability::Gpu.
    run_ort_session(session, input, shape).map_err(|e| e.to_string())
}
```

Điểm tích hợp: convert stage `pre-resize` (upscale nguồn trước khi giảm mẫu) và command thủ công (thay buffer active layer). Cả hai đều đi qua `CommandRecord` ⇒ undoable.

## 9.2 Terrain Generator

Mục tiêu: sinh procedurally một `Tileset` (mặt đất/nước/cỏ) từ tham số noise + palette, tạo **Layer mới + Tileset mới** trong một undo step.

### 9.2.1 Đặc điểm

- Thuần cục bộ, **không** cần network. Capability: `compute`, `ui`. Không `network`, không `model`.
- Tạo entity mới ⇒ xin ID qua `EngineApi.allocId` (INV-PLUG-4).
- Nhiều mutation (add layer, draw pixels, add tileset) gom trong `transaction` ⇒ **một** Undo (`Composite` command do `03-undo-history` định nghĩa).
- Tile tham chiếu vùng source layer (`00-foundation` §5.9) ⇒ Duplicate/Move rẻ.

### 9.2.2 Manifest

```json
{
  "schemaVersion": 1,
  "id": "com.example.terrain-gen",
  "name": "Terrain Generator",
  "version": "0.3.0",
  "apiVersion": "1.0.0",
  "publisher": "Example Studio",
  "engines": { "pixelforge": ">=1.0.0 <2.0.0" },
  "entry": { "js": "dist/main.js", "wasm": "dist/terrain.component.wasm" },
  "activationEvents": ["onCommand:com.example.terrain-gen.run", "onView:com.example.terrain-gen.panel"],
  "capabilities": [ { "type": "compute" }, { "type": "ui" } ],
  "contributes": {
    "commands": [ { "id": "com.example.terrain-gen.run", "title": "Generate Terrain…", "category": "Generators" } ],
    "panels":   [ { "id": "com.example.terrain-gen.panel", "title": "Terrain", "location": "right-dock", "icon": "mountain" } ]
  }
}
```

### 9.2.3 Khung code (frontend)

```ts
const plugin: PixelForgePlugin = {
  activate(ctx) {
    let params = { seed: 1337, tileSize: 32, waterLevel: 0.35, columns: 8, rows: 8 };

    ctx.subscriptions.push(ctx.registerPanel({
      id: 'com.example.terrain-gen.panel', location: 'right-dock',
      render(host) {
        host.form([
          { key: 'seed', kind: 'number', label: 'Seed', default: 1337, step: 1 },
          { key: 'tileSize', kind: 'enum', label: 'Tile',
            choices: [{value:'16',label:'16'},{value:'32',label:'32'},{value:'64',label:'64'}], default:'32' },
          { key: 'waterLevel', kind: 'number', label: 'Water', min: 0, max: 1, step: 0.05, default: 0.35 },
        ], (v) => { params = { ...params, ...v, tileSize: Number(v.tileSize) } as any; });
        host.button('Generate', () => ctx.engine /* trigger */ && run());
      },
    }));

    async function run() {
      const w = params.columns * params.tileSize;
      const h = params.rows * params.tileSize;

      // 1) Sinh pixel bằng WASM (thuần, không network)
      const out = await ctx.engine.runCompute('generate', {
        header: { width: w, height: h, stride: w * 4, format: 'rgba8' },
        bytes: new ArrayBuffer(0),
        params,
      });

      // 2) Xin ID mới TỪ IdAllocator (INV-PLUG-4)
      const layerId   = await ctx.engine.allocId<'Layer'>('layer');
      const tilesetId = await ctx.engine.allocId<'Tileset'>('tileset');

      // 3) Một transaction = một Undo step
      await ctx.engine.transaction('Generate Terrain', async (tx) => {
        tx.applyCommand({ type: 'add-layer',
          data: { layer: { id: layerId, name: 'Terrain', opacity: 255,
                           blendMode: 'normal', visible: true, locked: false },
                  at: 0 } });
        tx.applyCommand({ type: 'draw-pixels',
          data: fullBufferPatch(layerId, /*frame*/ (await ctx.engine.getDocumentState()).frames[0].id, out) });
        // Tileset tham chiếu source layer; tiles do 05-tileset-spritesheet định nghĩa command riêng.
        tx.applyCommand(buildAddTilesetCommand(tilesetId, layerId, params));
      });
    }

    ctx.subscriptions.push(ctx.registerCommand({ id: 'com.example.terrain-gen.run', run }));
  },
};
export default plugin;
```

### 9.2.4 Điểm tích hợp

- `add-layer` + `draw-pixels`: `CommandRecord` chuẩn (`00-foundation` §5.11).
- Tileset: build `Tileset { id, tileWidth, tileHeight, sourceLayerId, columns, rows, tiles }` (`00-foundation` §5.9), tuân `INV-TILE-1/2`. Command thêm tileset thuộc catalog của `05-tileset-spritesheet` (không phải plugin tự thêm variant — giữ INV-PLUG-3).
- Toàn bộ trong `transaction` ⇒ một lần Undo huỷ cả layer + tileset.

---

# 10. Versioning API & tương thích ngược

## 10.1 Chiến lược

- **API plugin** có version semver riêng, hằng số host:

```rust
pub const HOST_API_VERSION: semver::Version = semver::Version::new(1, 0, 0);
/// Range plugin apiVersion mà host này chấp nhận. Khoá theo MAJOR.
pub const SUPPORTED_PLUGIN_API: &str = ">=1.0.0 <2.0.0";
```

- Quy tắc tương thích (kiểm ở `PluginHost::activate`, INV-PLUG-7):

```rust
pub fn is_compatible(plugin_api: &semver::Version) -> bool {
    // MAJOR phải khớp; host MINOR >= plugin MINOR (host mới bổ sung, giữ backward-compat).
    plugin_api.major == HOST_API_VERSION.major
        && (plugin_api.minor < HOST_API_VERSION.minor
            || (plugin_api.minor == HOST_API_VERSION.minor
                && plugin_api.patch <= HOST_API_VERSION.patch))
}
```

## 10.2 Phân loại thay đổi

| Loại thay đổi | Ví dụ | Bump | Tương thích ngược |
|---------------|-------|------|-------------------|
| Thêm extension point / method optional | thêm `registerRenderOverlay` | MINOR | Có — plugin cũ chạy nguyên |
| Thêm field optional vào contribution | thêm `ToolContribution.cursor?` | MINOR | Có (`#[serde(default)]`) |
| Thêm hook mới | `onBeforeSave` | MINOR | Có |
| Thêm biến thể enum **do core** | `CommandRecord::Composite` | MINOR | Có (plugin không match toàn diện) |
| Đổi chữ ký/xoá method | bỏ `previewPixel` | **MAJOR** | Không |
| Đổi ngữ nghĩa field | `opacity` f32→u8 | **MAJOR** | Không |
| Đổi coordinate/invariant | (không xảy ra — `00-foundation` khoá) | **MAJOR** | Không |

## 10.3 Deprecation

- Method/field deprecated giữ tối thiểu **một chu kỳ MAJOR**, đánh dấu `@deprecated` trong `@pixelforge/plugin-api` d.ts và log cảnh báo runtime `plugin-deprecated-api`.
- Contribution schema (`schemaVersion` trong manifest) tăng độc lập; host migrate manifest cũ tương tự cơ chế `00-foundation` §7.4 (chuỗi migration thuần trên `serde_json::Value`).

## 10.4 Trách nhiệm tương thích của `extra`

Plugin mở rộng dữ liệu qua field `extra` namespaced theo `pluginId` (`00-foundation` §10), ví dụ trong metadata:

```json
{ "extra": { "com.example.terrain-gen": { "seed": 1337, "biome": "temperate" } } }
```

Core **bỏ qua** `extra` không hiểu; plugin **phải** chịu được `extra` của mình vắng mặt (forward/backward compatible). Core không bao giờ nhét variant plugin vào enum đóng (INV-PLUG-3).

---

# 11. Bảo mật

## 11.1 Mô hình đe doạ & phòng thủ

| Đe doạ | Phòng thủ |
|--------|-----------|
| Plugin đọc/ghi file ngoài phạm vi | `fs-read/fs-write` scope + canonicalize + chặn `..`; deny-by-default |
| Rò rỉ dữ liệu ra mạng | `network` allowlist host cụ thể (không `*`); consent một lần cho lần đầu; không cap ⇒ không fetch |
| Chèn UI/DOM độc hại (XSS) | Không cho inject HTML; UI qua `PanelHost` khai báo; CSP nghiêm ở webview |
| Chiếm main thread / treo app | Web Worker off-main-thread; watchdog timeout hook/activate; wasmtime fuel + epoch deadline |
| Bom bộ nhớ | `WASM_MEMORY_MAX_BYTES` cho instance; quota storage; `DOCUMENT_MEM_SOFT_CAP` (`00-foundation` §9) |
| Giả mạo/tamper plugin | Chữ ký Ed25519 trên manifest + hash file; first-party khoá app; third-party hiển thị publisher chưa xác thực |
| Leo thang qua Tauri | Webview chỉ giữ Tauri permission tối thiểu; plugin đi qua command engine có `CapabilityGuard`, scope hẹp hơn webview (§5.4) |
| ID collision / dangling | Mọi ID qua `IdAllocator` (INV-PLUG-4); `validate_document` phát hiện dangling (`00-foundation` §9.3) |

## 11.2 Trust tier & prompt

```
FirstParty  : ký bằng khoá app; cấp mọi capability tự động; không prompt (dùng cho built-in dogfood).
Verified    : chữ ký hợp lệ từ publisher đã đăng ký; prompt tóm tắt capability khi cài.
ThirdParty  : không chữ ký / chưa xác thực; cảnh báo rõ; prompt từng capability nhạy cảm
              (network/fs-write/native) khi cài + khi dùng lần đầu.
```

Xác minh chữ ký (Rust):

```rust
pub fn verify_signature(m: &PluginManifest, root: &std::path::Path) -> PfResult<TrustTier> {
    let Some(sig) = &m.signature else {
        return Ok(TrustTier::ThirdParty);       // không ký ⇒ third-party
    };
    let pubkey = lookup_public_key(&sig.public_key_id)
        .ok_or(PfError::Plugin(PluginError::IncompatibleApi("unknown key".into())))?;
    let canonical = canonical_manifest_bytes(m)?;            // manifest chuẩn hoá + hash các file entry
    if ed25519_verify(&pubkey, &canonical, &base64_decode(&sig.value)?) {
        Ok(if is_app_key(&sig.public_key_id) { TrustTier::FirstParty } else { TrustTier::Verified })
    } else {
        Err(PfError::Plugin(PluginError::Failed {
            name: m.id.clone(), message: "signature verification failed".into() }))
    }
}
```

## 11.3 Native plugin — quy tắc cứng

- Chỉ nạp `entry.native` khi `TrustTier::FirstParty` **và** cờ cấu hình `allow_native_plugins` bật.
- Third-party `entry.native` luôn bị từ chối load (`PfError::Plugin(PluginError::Failed{..})`, code `plugin-native-forbidden`), kể cả developer mode phải bật thủ công + cảnh báo RCE.

## 11.4 Bề mặt Tauri capabilities (nhắc lại có chủ đích)

- Không cấp `fs`, `http`, `shell` broad cho main webview. Truy cập tài nguyên của plugin đi qua các command engine (`plugin_fs_read`, `plugin_fetch`, ...) nhận `pluginId` và kiểm `CapabilityGuard` server-side. Nhờ vậy **capability plugin luôn là tập con của quyền webview**, và có thể thu hồi per-plugin mà không đổi capability của app.
- Plugin JS không thể tự gọi `invoke` command tuỳ ý: `@pixelforge/plugin-api` chỉ export `EngineApi`/`ctx.*`; kênh `postMessage` được `PluginHost` lọc theo allowlist message type.

---

# 12. Invariants & Limits (tổng hợp)

## 12.1 Bảng invariant plugin

| ID | Invariant | Enforce |
|----|-----------|---------|
| INV-PLUG-1 | Không ghi buffer canonical trực tiếp; qua `CommandRecord` | `EngineApi`/`PluginHost` |
| INV-PLUG-2 | Không render pixel bằng DOM; qua `PanelCanvas`/overlay | `PanelHost`, CSP |
| INV-PLUG-3 | Không thêm variant core enum; dữ liệu ở `extra` namespaced | review + schema |
| INV-PLUG-4 | ID mới qua `IdAllocator` (`EngineApi.allocId`) | `EngineApi` |
| INV-PLUG-5 | Chỉ truy cập theo capability đã cấp | `CapabilityGuard` |
| INV-PLUG-6 | `deactivate` dispose toàn bộ contribution | `PluginContext` |
| INV-PLUG-7 | Check `apiVersion` trước activate | `PluginHost::activate` |
| INV-PLUG-8 | Không block quá `PLUGIN_*_TIMEOUT` | watchdog/wasmtime |

## 12.2 Kế thừa limits

Dùng nguyên các hằng số ở `00-foundation` §9 (`MAX_TOTAL_PIXELS`, `MAX_PALETTE_COLORS`, `HISTORY_MEM_BUDGET`, ...); plugin **không** được vượt qua các giới hạn này khi tạo Command (engine từ chối với `PfError::Limit`). Bổ sung hằng số riêng của plugin system ở §5.5.

---

# 13. Phụ lục: error codes miền plugin

Miền plugin dùng `PfError::Plugin(PluginError)` (`00-foundation` §8.1) và serialize sang `ErrorDto` với `kind: "plugin"`. Mã `code` ổn định (bề mặt API):

| `code` | Điều kiện | `retryable` |
|--------|-----------|-------------|
| `plugin-not-found` | id không tồn tại | false |
| `plugin-manifest-invalid` | manifest fail JSON Schema | false |
| `plugin-incompatible-api` | `apiVersion` ngoài `SUPPORTED_PLUGIN_API` | false |
| `plugin-signature-failed` | chữ ký không hợp lệ | false |
| `plugin-native-forbidden` | third-party native bị chặn | false |
| `plugin-capability-denied` | truy cập ngoài capability được cấp | false |
| `plugin-activate-failed` | lỗi trong `activate` | true |
| `plugin-timeout` | vượt `PLUGIN_*_TIMEOUT` / wasm trap | true |
| `plugin-compute-failed` | `runCompute`/WASM trả `Err` | true |
| `plugin-storage-quota` | vượt `PLUGIN_STORAGE_QUOTA_BYTES` | false |

Frontend chỉ dựa vào `code`/`kind`/`retryable` (không parse `message`) đúng hợp đồng lỗi `00-foundation` §8.2.

---

## Kết luận

Plugin System đạt yêu cầu README §17 bằng một **registry + Host API duy nhất** mà chính core dogfood (§8), cách ly plugin qua **Web Worker + WASM** với **capability deny-by-default** (§5), và giữ nguyên ba invariant kiến trúc: pixel canonical ở Rust (mọi mutation qua `CommandRecord` — INV-PLUG-1), Canvas là renderer duy nhất (INV-PLUG-2), core types đóng (INV-PLUG-3). AI Upscale và Terrain Generator (§9) minh hoạ API đủ mạnh cho cả compute nặng lẫn tạo entity phức hợp mà không chạm Core Engine, với ranh giới privacy rõ ràng (local-first, remote chỉ khi có `network` capability + consent).
