// Phép biến đổi toạ độ giữa screen-space (CSS px, gốc ở góc trên-trái vùng canvas)
// và image-space (chỉ số pixel). Thuần, không phụ thuộc DOM/DPR — DPR do renderer nhân
// thêm khi vẽ. Xem docs/04-canvas-rendering.md §hệ toạ độ.

export interface Camera {
  zoom: number
  panX: number
  panY: number
}

export interface Point {
  x: number
  y: number
}

/** image (ix,iy) -> screen (CSS px). */
export function imageToScreen(cam: Camera, ix: number, iy: number): Point {
  return { x: cam.panX + ix * cam.zoom, y: cam.panY + iy * cam.zoom }
}

/** screen (CSS px) -> image (toạ độ thực, chưa floor). */
export function screenToImage(cam: Camera, sx: number, sy: number): Point {
  return { x: (sx - cam.panX) / cam.zoom, y: (sy - cam.panY) / cam.zoom }
}

/** screen -> chỉ số pixel (floor); null nếu ngoài khung [0,w) × [0,h). */
export function screenToPixel(
  cam: Camera,
  sx: number,
  sy: number,
  width: number,
  height: number,
): Point | null {
  const p = screenToImage(cam, sx, sy)
  const x = Math.floor(p.x)
  const y = Math.floor(p.y)
  if (x < 0 || y < 0 || x >= width || y >= height) return null
  return { x, y }
}

/**
 * Pan mới để điểm ảnh dưới con trỏ giữ nguyên vị trí màn hình sau khi đổi zoom
 * (zoom-around-cursor). Trả về {panX, panY} ứng với `nextZoom`.
 */
export function panForZoomAt(cam: Camera, sx: number, sy: number, nextZoom: number): Point {
  const img = screenToImage(cam, sx, sy)
  return { x: sx - img.x * nextZoom, y: sy - img.y * nextZoom }
}
