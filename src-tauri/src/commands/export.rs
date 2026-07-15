// Module export (canonical docs/02 §8.7). Alpha: export PNG ảnh working (kết quả convert gần nhất),
// upscale nearest theo `scale` (pixel_size), ghi ra file.

use serde::{Deserialize, Serialize};
use tauri::State;

use pixelforge_core as core;

use crate::error::AppError;
use crate::state::AppState;

fn default_scale() -> u32 {
    1
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPngRequest {
    pub path: String,
    #[serde(default = "default_scale")]
    pub scale: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub bytes: usize,
}

/// Export ảnh working ra PNG tại `path`. Lỗi nếu chưa convert (chưa có working).
#[tauri::command]
pub fn export_png(state: State<AppState>, req: ExportPngRequest) -> Result<ExportResult, AppError> {
    let png = {
        let working = state.working.lock().expect("working lock");
        let buf = working
            .as_ref()
            .ok_or_else(|| AppError::NotFound("chưa có ảnh đã convert để export".to_string()))?;
        core::encode_png(buf, req.scale.max(1))?
    };
    std::fs::write(&req.path, &png).map_err(|e| AppError::Io(e.to_string()))?;
    Ok(ExportResult {
        path: req.path,
        bytes: png.len(),
    })
}
