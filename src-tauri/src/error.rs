// Error taxonomy tối giản cho Sprint 1. Bản đầy đủ (PfError + ErrorDto ổn định):
// docs/01-foundation-data-models.md §8.2. Serialize thành { kind, message } khớp ErrorDto bên TS.

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("decode ảnh thất bại: {0}")]
    Decode(String),

    #[error("tham số không hợp lệ: {0}")]
    InvalidInput(String),

    #[error("không tìm thấy: {0}")]
    NotFound(String),

    #[error("encode ảnh thất bại: {0}")]
    Encode(String),

    #[error("lỗi I/O: {0}")]
    Io(String),
}

impl From<pixelforge_core::CoreError> for AppError {
    fn from(e: pixelforge_core::CoreError) -> Self {
        match e {
            pixelforge_core::CoreError::Decode(m) => AppError::Decode(m),
            pixelforge_core::CoreError::InvalidInput(m) => AppError::InvalidInput(m),
            pixelforge_core::CoreError::Encode(m) => AppError::Encode(m),
        }
    }
}

impl AppError {
    fn kind(&self) -> &'static str {
        match self {
            AppError::Decode(_) => "decode",
            AppError::InvalidInput(_) => "invalidArg",
            AppError::NotFound(_) => "notFound",
            AppError::Encode(_) => "encode",
            AppError::Io(_) => "io",
        }
    }
}

impl serde::Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeStruct;
        let mut st = serializer.serialize_struct("ErrorDto", 4)?;
        st.serialize_field("code", self.kind())?;
        st.serialize_field("kind", self.kind())?;
        st.serialize_field("message", &self.to_string())?;
        st.serialize_field("retryable", &false)?;
        st.end()
    }
}
