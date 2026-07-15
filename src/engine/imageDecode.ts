// Decode ảnh trong trình duyệt CHỈ để hiển thị/preview (INV: decode "thật" khi convert nằm ở Rust).
// Trả về ImageData (để render lên canvas) và bytes gốc (để gửi cho Rust convert).

export interface DecodedImage {
  imageData: ImageData
  bytes: Uint8Array
}

export async function decodeFile(file: File): Promise<DecodedImage> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const bitmap = await createImageBitmap(new Blob([bytes], { type: file.type || 'image/png' }))
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Không tạo được 2D context để decode ảnh.')
    ctx.drawImage(bitmap, 0, 0)
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    return { imageData, bytes }
  } finally {
    bitmap.close()
  }
}
