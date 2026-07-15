// Kiểu IPC canonical (khớp src/api/types.ts) + buffer pixel. Đây là nguồn sự thật kiểu dữ liệu
// engine, tái dùng bởi crate src-tauri. Xem docs/01, docs/02 §8.3.

use serde::{Deserialize, Serialize};

/// Ảnh RGBA8 phẳng: data.len() == width * height * 4.
#[derive(Debug, Clone)]
pub struct PixelBuf {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl PixelBuf {
    pub fn new(width: u32, height: u32, data: Vec<u8>) -> Self {
        Self {
            width,
            height,
            data,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ResizeAlgorithm {
    Nearest,
    Bilinear,
    Bicubic,
    Lanczos,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Dithering {
    None,
    FloydSteinberg,
    Bayer,
    Atkinson,
    Sierra,
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct GridSize {
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum PaletteMode {
    AutoDetect,
    #[serde(rename_all = "camelCase")]
    Custom {
        palette_id: u32,
    },
    Import {
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    Lock {
        palette_id: u32,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertRequest {
    pub source_id: u32,
    #[serde(default)]
    pub target_layer_id: Option<i64>,
    pub grid_size: GridSize,
    pub resize_algorithm: ResizeAlgorithm,
    pub color_count: u32,
    pub palette_mode: PaletteMode,
    pub dithering: Dithering,
    #[serde(default)]
    pub pixel_size: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "lowercase")]
pub enum ImportSource {
    Path(String),
    Clipboard,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRequest {
    pub source: ImportSource,
    #[serde(default)]
    pub as_new_document: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PixelBufferHeader {
    pub width: u32,
    pub height: u32,
    pub stride: u32,
    pub format: String,
}

impl PixelBufferHeader {
    pub fn rgba8(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            stride: width * 4,
            format: "rgba8".to_string(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub source_id: u32,
    pub header: PixelBufferHeader,
    pub thumbnail_asset: String,
}
