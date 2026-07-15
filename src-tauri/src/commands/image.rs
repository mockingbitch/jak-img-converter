// Module image (canonical docs/02 §8.3). Command là lớp mỏng: đọc file / gọi engine core + registry.
// Pixel data trả về dạng ArrayBuffer thô (binary channel §6), KHÔNG number[]/base64.

use tauri::State;

use pixelforge_core as core;
use pixelforge_core::{
    ConvertRequest, ImportRequest, ImportResult, ImportSource, PixelBufferHeader,
};

use serde::Deserialize;

use crate::error::AppError;
use crate::state::AppState;

/// Decode + lưu 1 ảnh ở Rust, trả header + thumbnail (Rust sở hữu buffer gốc — INV-STATE-1).
#[tauri::command]
pub fn image_import(state: State<AppState>, req: ImportRequest) -> Result<ImportResult, AppError> {
    let bytes = match req.source {
        ImportSource::Path(path) => {
            std::fs::read(&path).map_err(|e| AppError::Io(e.to_string()))?
        }
        ImportSource::Clipboard => {
            return Err(AppError::InvalidInput(
                "import từ clipboard chưa được hỗ trợ (Sprint 1)".to_string(),
            ));
        }
    };
    let buf = core::decode(&bytes)?;
    let (w, h) = (buf.width, buf.height);
    let source_id = state.insert_source(buf);
    Ok(ImportResult {
        source_id,
        header: PixelBufferHeader::rgba8(w, h),
        thumbnail_asset: String::new(),
    })
}

/// Preview convert đồng bộ: đọc ảnh nguồn theo source_id, convert, trả RGBA8 thô (ArrayBuffer).
#[tauri::command]
pub fn image_convert_preview(
    state: State<AppState>,
    req: ConvertRequest,
) -> Result<tauri::ipc::Response, AppError> {
    let out = {
        let sources = state.sources.lock().expect("sources lock");
        let buf = sources
            .get(&req.source_id)
            .ok_or_else(|| AppError::NotFound(format!("source_id {}", req.source_id)))?;
        core::convert(buf, &req)?
    };
    let bytes = out.data.clone();
    state.set_working(out); // lưu để export_png dùng (Alpha: 1 slot working)
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRequest {
    pub source_id: u32,
}

/// Trả RGBA8 thô của ảnh nguồn (ArrayBuffer) để FE hydrate canvas sau image_import (docs/02 §6.3).
#[tauri::command]
pub fn image_source_snapshot(
    state: State<AppState>,
    req: SnapshotRequest,
) -> Result<tauri::ipc::Response, AppError> {
    let sources = state.sources.lock().expect("sources lock");
    let buf = sources
        .get(&req.source_id)
        .ok_or_else(|| AppError::NotFound(format!("source_id {}", req.source_id)))?;
    Ok(tauri::ipc::Response::new(buf.data.clone()))
}
