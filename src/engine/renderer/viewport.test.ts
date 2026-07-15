import { describe, it, expect } from 'vitest'
import { imageToScreen, screenToImage, screenToPixel, panForZoomAt, type Camera } from './viewport'

const cam: Camera = { zoom: 8, panX: 100, panY: 50 }

describe('viewport transforms', () => {
  it('imageToScreen ↔ screenToImage round-trip (zoom≠1, pan≠0)', () => {
    const s = imageToScreen(cam, 3, 7)
    expect(s).toEqual({ x: 100 + 3 * 8, y: 50 + 7 * 8 })
    const back = screenToImage(cam, s.x, s.y)
    expect(back.x).toBeCloseTo(3)
    expect(back.y).toBeCloseTo(7)
  })

  it('screenToPixel floor + kiểm biên', () => {
    // giữa pixel (3,7): screen = (100+3*8+4, 50+7*8+4) = (128,110)
    expect(screenToPixel(cam, 128, 110, 16, 16)).toEqual({ x: 3, y: 7 })
    // ngoài biên trái/trên
    expect(screenToPixel(cam, 0, 0, 16, 16)).toBeNull()
    // đúng mép phải (x pixel == width) → ngoài
    expect(screenToPixel(cam, 100 + 16 * 8, 50, 16, 16)).toBeNull()
  })

  it('panForZoomAt giữ điểm ảnh dưới con trỏ cố định trên màn hình', () => {
    const mx = 200
    const my = 120
    const imgBefore = screenToImage(cam, mx, my)
    const nextZoom = 16
    const pan = panForZoomAt(cam, mx, my, nextZoom)
    const newCam: Camera = { zoom: nextZoom, panX: pan.x, panY: pan.y }
    const s = imageToScreen(newCam, imgBefore.x, imgBefore.y)
    expect(s.x).toBeCloseTo(mx)
    expect(s.y).toBeCloseTo(my)
  })
})
