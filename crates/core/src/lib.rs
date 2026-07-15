//! PixelForge image engine — thuần Rust, không phụ thuộc Tauri/GUI nên test được độc lập.
//! Pipeline: decode → resize → quantize (Median Cut) → dither (+ map palette theo OKLab).

pub mod color;
pub mod convert;
pub mod dither;
pub mod encode;
pub mod error;
pub mod quantize;
pub mod resize;
pub mod types;

pub use convert::{convert, decode};
pub use encode::encode_png;
pub use error::CoreError;
pub use types::{
    ConvertRequest, Dithering, GridSize, ImportRequest, ImportResult, ImportSource, PaletteMode,
    PixelBuf, PixelBufferHeader, ResizeAlgorithm,
};
