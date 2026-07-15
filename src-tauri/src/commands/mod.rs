// Các #[tauri::command] — lớp mỏng nối IPC vào engine. Tên command theo catalog docs/02 §8.
// `pub mod` để tauri::generate_handler! truy cập được helper macro (`__cmd__*`) tại đúng module.

pub mod export;
pub mod image;
