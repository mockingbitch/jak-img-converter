#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("decode ảnh thất bại: {0}")]
    Decode(String),

    #[error("tham số không hợp lệ: {0}")]
    InvalidInput(String),

    #[error("encode ảnh thất bại: {0}")]
    Encode(String),
}
