// Registry ảnh gốc: Rust sở hữu buffer canonical (INV-STATE-1). image_import nạp vào đây,
// image_convert_* đọc theo source_id. Sprint 1 dùng bộ nhớ; bản đầy đủ gắn với Document/project.

use std::collections::HashMap;
use std::sync::Mutex;

use pixelforge_core::PixelBuf;

#[derive(Default)]
pub struct AppState {
    pub sources: Mutex<HashMap<u32, PixelBuf>>,
    /// Kết quả convert gần nhất (ảnh "working"). Alpha chưa có Document/Layer nên dùng 1 slot;
    /// M1b sẽ thay bằng buffer của layer trong Document.
    pub working: Mutex<Option<PixelBuf>>,
    next_id: Mutex<u32>,
}

impl AppState {
    /// Lưu một ảnh nguồn (đã decode), trả source_id mới (đơn điệu tăng, ổn định trong phiên).
    pub fn insert_source(&self, buf: PixelBuf) -> u32 {
        let mut next = self.next_id.lock().expect("next_id lock");
        *next += 1;
        let id = *next;
        self.sources.lock().expect("sources lock").insert(id, buf);
        id
    }

    /// Đặt ảnh working (kết quả convert gần nhất) để export dùng.
    pub fn set_working(&self, buf: PixelBuf) {
        *self.working.lock().expect("working lock") = Some(buf);
    }
}
