// Điểm vào Tauri. Đăng ký command tại đây (hợp đồng IPC, xem docs/02-tauri-api.md).
// Engine xử lý ảnh nằm ở crate `pixelforge-core` (thuần Rust); crate này chỉ là shell + IPC.

mod commands;
mod error;
mod state;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state::AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::image::image_import,
            commands::image::image_convert_preview,
            commands::image::image_source_snapshot,
            commands::export::export_png
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
