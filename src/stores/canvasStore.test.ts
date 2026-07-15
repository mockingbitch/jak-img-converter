import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useCanvasStore } from './canvasStore'

// pixelCache nhận ImageData; test dùng object giả (markRaw chấp nhận mọi object).
function fakeImage(w: number, h: number): ImageData {
  return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h } as unknown as ImageData
}

describe('canvasStore', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('clamp zoom vào khoảng [0.05, 64]', () => {
    const c = useCanvasStore()
    c.setZoom(1000)
    expect(c.zoom).toBe(64)
    c.setZoom(0)
    expect(c.zoom).toBe(0.05)
    c.setZoom(2)
    expect(c.zoom).toBe(2)
  })

  it('zoomBy nhân hệ số và vẫn clamp', () => {
    const c = useCanvasStore()
    c.setZoom(1)
    c.zoomBy(2)
    expect(c.zoom).toBe(2)
    c.zoomBy(1000)
    expect(c.zoom).toBe(64)
  })

  it('panBy cộng dồn; reset đưa camera về gốc', () => {
    const c = useCanvasStore()
    c.panBy(10, -5)
    c.panBy(5, 5)
    expect(c.panX).toBe(15)
    expect(c.panY).toBe(0)
    c.setZoom(3)
    c.reset()
    expect(c.zoom).toBe(1)
    expect(c.panX).toBe(0)
    expect(c.panY).toBe(0)
  })

  it('toggleGrid lật trạng thái grid', () => {
    const c = useCanvasStore()
    expect(c.showGrid).toBe(false)
    c.toggleGrid()
    expect(c.showGrid).toBe(true)
  })

  it('setPixelCache/clearPixels cập nhật hasPixels và tăng revision', () => {
    const c = useCanvasStore()
    expect(c.hasPixels).toBe(false)
    expect(c.revision).toBe(0)
    c.setPixelCache(fakeImage(4, 4))
    expect(c.hasPixels).toBe(true)
    expect(c.revision).toBe(1)
    c.clearPixels()
    expect(c.hasPixels).toBe(false)
    expect(c.revision).toBe(2)
  })
})
