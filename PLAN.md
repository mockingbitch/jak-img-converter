# PLAN.md

> PixelForge Development Plan

Version: 1.0

> Liên quan: [README.md](README.md) (tầm nhìn sản phẩm) · [docs/](docs/) (đặc tả kỹ thuật) · [CLAUDE.md](CLAUDE.md) (quy tắc build) · [docs/11-gap-analysis-roadmap.md](docs/11-gap-analysis-roadmap.md) (acceptance criteria chi tiết).

---

# Vision

Xây dựng PixelForge trở thành công cụ Pixel Art và Tileset Editor chuyên nghiệp dành cho Indie Game Developer.

Mục tiêu không phải cạnh tranh trực tiếp với Aseprite mà trở thành công cụ hỗ trợ tạo Asset Game nhanh hơn bằng AI và các công cụ tự động hóa.

---

# Core Principles

* Cross-platform (macOS, Linux)
* Native performance
* Non-destructive editing
* Plugin-first architecture
* Game Engine Friendly
* Fast startup
* Offline-first
* Keyboard-first workflow

---

# Technology Stack

## Desktop

* Tauri 2

## Frontend

* Vue 3
* TypeScript
* Pinia
* TailwindCSS

## Native Engine

* Rust

## Rendering

* HTML Canvas 2D (MVP)
* WebGL (Future)

---

# Product Roadmap

## Phase 0 — Research

**Goals**

* Nghiên cứu pipeline Pixel Art
* So sánh Aseprite
* So sánh Pixelorama
* So sánh LibreSprite
* So sánh Piskel
* Phân tích workflow Godot
* Phân tích workflow Unity

**Deliverables**

* Architecture
* UI Mockup
* Data Model
* Technical Design

**Status:** NOT STARTED

---

## Phase 1 — Foundation

**Goals:** Tạo nền tảng cho toàn bộ ứng dụng.

**Tasks**

* Project Setup
  * Tauri
  * Vue
  * Rust
  * Tailwind
  * Pinia
  * CI/CD
* Core
  * Project structure
  * Window layout
  * Menu
  * Toolbar
  * Sidebar
  * Dock panels
  * Theme
  * Keyboard shortcuts
* Canvas
  * Canvas renderer
  * Zoom
  * Pan
  * Grid
  * Mouse interaction
* Project
  * Create project
  * Open project
  * Save project
  * Recent projects

**Status:** NOT STARTED

---

## Phase 2 — Image Engine

**Goals:** Hoàn thiện engine xử lý ảnh.

**Tasks**

* Decoder
  * PNG
  * JPG
* Resize
  * Nearest
  * Bilinear
  * Bicubic
  * Lanczos
* Pixelization
  * Target resolution
  * Pixel size
* Palette
  * Extract
  * Reduce colors
  * Custom palette
* Quantization
  * Median Cut
  * K-Means (Future)
* Dithering
  * None
  * Floyd
  * Bayer
  * Atkinson
* Export
  * PNG

**Status:** NOT STARTED

---

## Phase 3 — Pixel Editor

**Goals:** Cho phép chỉnh sửa Pixel sau khi convert.

**Tools**

* Selection
* Pencil
* Brush
* Bucket
* Eraser
* Color Picker
* Move
* Rotate
* Flip
* Rectangle
* Circle
* Mirror
* Symmetry

**History**

* Undo
* Redo

**Clipboard**

* Copy
* Paste
* Cut
* Duplicate

**Status:** NOT STARTED

---

## Phase 4 — Palette System

**Goals:** Quản lý màu sắc.

**Features**

* Palette Manager
* Extract Palette
* Import Palette
* Export Palette
* Replace Color
* Merge Colors
* Sort Colors
* Favorite Palette
* Palette Library

**Status:** NOT STARTED

---

## Phase 5 — Tileset Editor

**Goals:** Xây dựng Tileset Editor chuyên dụng.

**Features**

* Grid
* Tile Selection
* Tile Move
* Tile Rotate
* Tile Flip
* Duplicate
* Delete
* Tile Preview
* Seamless Preview
* Tile Properties
* Tile Tags
* Tile Search
* Tile Replace

**Status:** NOT STARTED

---

## Phase 6 — Sprite Sheet

**Goals:** Làm việc với Sprite Sheet.

**Features**

* Auto Slice
* Manual Slice
* Bounding Box
* Transparent Detection
* Rename Sprite
* Batch Rename
* Preview

**Status:** NOT STARTED

---

## Phase 7 — Export System

**PNG**

* PNG

**Godot**

* PNG
* JSON Metadata
* Future: TRES Generator

**Unity**

* PNG
* JSON Metadata
* Future: META Generator

**Generic**

* Sprite Sheet
* Tileset
* Palette
* Project Package

**Status:** NOT STARTED

---

## Phase 8 — Batch Processing

**Features**

* Batch Convert
* Batch Resize
* Batch Palette
* Batch Export
* Batch Rename
* Preset Pipeline

**Status:** NOT STARTED

---

## Phase 9 — Plugin System

**Goals:** Cho phép mở rộng ứng dụng.

**Plugin API**

* Import
* Export
* Image Filter
* AI
* Palette
* Generator
* Terrain

**Status:** PLANNED

---

## Phase 10 — AI Features

* **Pixel Cleanup** — Loại bỏ pixel nhiễu.
* **Smart Palette** — Sinh palette đẹp hơn.
* **Background Removal** — Xóa nền.
* **AI Upscale** — Nâng cấp ảnh.
* **AI Pixel Conversion** — Convert bằng AI.
* **Auto Tile Generator** — Sinh terrain.

**Status:** FUTURE

---

# UI Roadmap

## MVP

* Home
* Canvas
* Toolbar
* Sidebar
* Palette
* Export

## Future

* Dockable Panels
* Workspace
* Custom Layout
* Command Palette
* Floating Windows
* Multi Monitor

---

# Performance Goals

| Chỉ số | Mục tiêu |
|--------|----------|
| Startup | < 2s |
| Import PNG | < 1s |
| Convert 4K | < 5s |
| Undo | < 50ms |
| Zoom | 60 FPS |
| Export | < 2s |
| Memory | < 500MB |

---

# Architecture Goals

| Lớp | Công nghệ |
|-----|-----------|
| Business Logic | Rust |
| Rendering | Canvas |
| UI | Vue |
| State | Pinia |
| Project | JSON |
| Plugin | Rust Dynamic Library |

---

# Coding Standards

**Rust**

* Clippy clean
* cargo fmt
* Unit tests

**TypeScript**

* ESLint
* Prettier
* Strict mode

**Vue**

* Composition API only
* `<script setup>`
* Không sử dụng Options API

**Git**

* Conventional Commits
* Feature Branch Workflow
* Pull Request Review

---

# Testing

* Unit Test
* Integration Test
* Performance Test
* Memory Leak Test
* UI Test
* Regression Test

---

# Release Plan

## Alpha — MVP

* Import
* Convert
* Export

## Beta

* Editor
* Palette
* Tileset

## RC

* Plugin
* Batch
* Optimization

## Stable — 1.0

* Godot
* Unity
* Plugin SDK
* Documentation

---

# Long-term Vision

PixelForge sẽ phát triển thành một nền tảng sản xuất Asset Game hoàn chỉnh.

Các module tương lai:

* Pixel Animation Editor
* Character Generator
* Tileset Generator
* Terrain Generator
* Auto Tile Builder
* Sprite Atlas Builder
* Asset Optimizer
* AI Pixel Assistant
* Asset Marketplace
* Plugin Marketplace
* Cloud Sync
* Team Collaboration

---

# Success Metrics

## MVP

* Import ảnh thành công.
* Convert chất lượng cao.
* Chỉnh sửa pixel mượt.
* Export PNG ổn định.

## Version 1.0

* Hỗ trợ đầy đủ Godot.
* Hỗ trợ Unity.
* Plugin SDK.
* Batch Processing.
* Hiệu năng ổn định với ảnh lớn.

## Version 2.0

* AI hỗ trợ tạo và làm sạch Pixel Art.
* Hệ sinh thái Plugin.
* Công cụ được sử dụng trong quy trình phát triển game thực tế của các nhóm Indie.
