# PixelForge

> Professional Pixel Art Converter & Tileset Editor

Version: 1.0 Draft

---

# 1. Giới thiệu

## Mục tiêu

PixelForge là ứng dụng desktop đa nền tảng (macOS và Linux) giúp chuyển đổi ảnh thông thường thành Pixel Art chất lượng cao, chỉnh sửa từng pixel và xuất Tileset phục vụ phát triển game trên Godot, Unity hoặc các game engine khác.

Ứng dụng hướng tới Artist, Indie Game Developer và Pixel Artist muốn rút ngắn thời gian tạo asset nhưng vẫn giữ khả năng chỉnh sửa thủ công.

---

# 2. Mục tiêu sản phẩm

PixelForge không chỉ là một công cụ "Image → Pixel".

Mục tiêu là trở thành một Pipeline hoàn chỉnh:

PNG

↓

Pixel Converter

↓

Pixel Editor

↓

Palette Editor

↓

Tileset Editor

↓

Terrain Generator

↓

Godot / Unity Export

---

# 3. Đối tượng sử dụng

* Indie Game Developer
* Pixel Artist
* Godot Developer
* Unity Developer
* RPG Maker Developer
* Người làm asset game
* Studio game nhỏ

---

# 4. Công nghệ

## Desktop

* Tauri 2

## Frontend

* Vue 3
* TypeScript
* Pinia
* TailwindCSS

## Backend Native

* Rust

## Image Processing

* image crate
* png
* rayon (parallel processing)

## Data Storage

* JSON Project
* SQLite (tương lai)

---

# 5. Kiến trúc

```
Frontend (Vue)

Canvas
Toolbar
Palette
Tileset
Export UI

↓

Tauri Commands

↓

Rust Engine

Image Decoder
Resize
Palette
Quantize
Dither
Tileset
Export
```

Frontend chịu trách nhiệm UI.

Rust chịu trách nhiệm xử lý ảnh.

---

# 6. Chức năng chính

## 6.1 Import

### Hỗ trợ

* PNG
* JPG
* JPEG
* WEBP (Future)

### Import

* Drag & Drop
* Browse File
* Paste Clipboard
* Import Folder

---

## 6.2 Convert

Người dùng có thể cấu hình:

### Pixel Resolution

Ví dụ

```
Original

1920x1080

↓

Output

64x36
128x72
256x144
```

### Pixel Size

Có thể chọn

* 2
* 4
* 8
* 16
* 32

---

### Resize Algorithm

* Nearest Neighbor
* Bilinear
* Bicubic
* Lanczos

---

### Color Count

* 2
* 4
* 8
* 16
* 32
* 64
* 128
* 256

---

### Palette

* Auto Detect
* Custom Palette
* Import Palette
* Lock Palette

---

### Dithering

* None
* Floyd Steinberg
* Bayer
* Atkinson
* Sierra

---

# 7. Pixel Editor

## Công cụ

* Pencil
* Eraser
* Bucket
* Picker
* Line
* Rectangle
* Circle
* Selection
* Move
* Flip
* Rotate

---

## Hỗ trợ

Undo

Redo

Grid

Zoom

Snap

Mirror

Symmetry

---

# 8. Canvas

Canvas hoạt động trên Pixel Buffer.

Không render từng Pixel bằng DOM.

```
Pixel Buffer

↓

Canvas Renderer

↓

Screen
```

Canvas hỗ trợ:

* Infinite Zoom
* Pan
* Grid
* Pixel Preview

---

# 9. Palette

Palette gồm

* Extract Color
* Merge Similar
* Replace Color
* Sort
* Import
* Export

Định dạng

* GPL
* JSON
* HEX

---

# 10. Tileset Editor

## Grid

Cho phép chia

```
16x16

32x32

64x64
```

---

## Tile Tool

* Duplicate
* Delete
* Rename
* Flip
* Rotate
* Move

---

## Preview

Seamless Preview

```
AAAAAA

AAAAAA

AAAAAA
```

Giúp kiểm tra Tile có nối được hay không.

---

# 11. Sprite Sheet

Cho phép

Auto Slice

Manual Slice

Detect Transparent Area

Detect Bounding Box

---

# 12. Export

## PNG

Single PNG

---

## Tileset

PNG

*

Metadata

---

## Godot

Export

```
tileset.png

tileset.json
```

Future

```
.tres
```

---

## Unity

Export

```
tileset.png

tileset.json
```

Future

```
.meta
```

---

# 13. Project Format

```
project.pixelforge

├── project.json

├── original

├── working

├── palette

├── thumbnails

└── export
```

---

# 14. Undo System

Command Pattern

```
Draw

↓

Pixel Changes

↓

Undo Stack

↓

Redo Stack
```

Không lưu toàn bộ ảnh sau mỗi thao tác.

Chỉ lưu Pixel thay đổi.

---

# 15. Kiến trúc Source Code

```
pixelforge

src

components

canvas

toolbar

palette

tileset

stores

engine

renderer

history

src-tauri

commands

image

tileset

palette

export
```

---

# 16. Roadmap

## Version 0.1

* Import PNG
* Convert Pixel
* Zoom
* Grid
* Pencil
* Eraser
* Undo
* Export PNG

---

## Version 0.2

* Palette
* Dithering
* Crop
* Background Removal
* Save Project

---

## Version 0.3

* Tileset Editor
* Auto Slice
* Tile Preview
* Tile Duplicate
* Tile Delete
* Tile Export

---

## Version 0.4

* Animation
* Layer
* Batch Convert
* Batch Export

---

## Version 1.0

* Godot Export
* Unity Export
* Plugin System
* Auto Update
* Autosave
* Crash Recovery

---

# 17. Nguyên tắc thiết kế

## Hiệu năng

* Không render Pixel bằng DOM.
* Canvas là Renderer duy nhất.
* Xử lý ảnh bằng Rust.
* Chỉ UI chạy trên Vue.

---

## Kiến trúc

Frontend

* UI
* State
* Interaction

Rust

* Decode
* Encode
* Quantize
* Dither
* Resize
* Export

---

## Mở rộng

Mọi tính năng phải có khả năng hoạt động như Plugin.

Ví dụ:

* AI Upscale
* AI Pixel Cleanup
* AI Palette
* Terrain Generator
* Auto Animation

đều có thể bổ sung mà không ảnh hưởng đến Core Engine.

---

# 18. Tầm nhìn

PixelForge hướng tới trở thành một công cụ sản xuất Asset Pixel Art chuyên nghiệp, không chỉ phục vụ việc chuyển đổi ảnh mà còn hỗ trợ toàn bộ quy trình tạo Tileset, Sprite Sheet và Asset Game cho các Engine hiện đại như Godot và Unity.

Mục tiêu dài hạn là xây dựng một hệ sinh thái tương tự Aseprite dành riêng cho lập trình viên và nhà phát triển game Indie, với khả năng xử lý tự động, mở rộng bằng Plugin và tích hợp AI để tăng tốc quy trình sản xuất Asset.
