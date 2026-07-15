// Renderer duy nhất cho pixel (INV-ARCH-2: Canvas-only). Vẽ ImageData của document
// lên <canvas> với nearest-neighbor, hỗ trợ zoom/pan/grid + checkerboard trong suốt.
// RAF loop chỉ vẽ lại khi `dirty` (coalesce nhiều thay đổi trong 1 frame). Xem docs/04.

export interface RenderState {
  image: ImageData | null
  version: number
  zoom: number
  panX: number
  panY: number
  showGrid: boolean
}

const CHECKER = 8 // ô checkerboard (CSS px)

export class CanvasRenderer {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private getState: () => RenderState
  private offscreen: HTMLCanvasElement
  private offCtx: CanvasRenderingContext2D
  private lastVersion = -1
  private raf = 0
  private dirty = true
  private dpr = 1

  constructor(canvas: HTMLCanvasElement, getState: () => RenderState) {
    this.canvas = canvas
    this.getState = getState
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context không khả dụng.')
    this.ctx = ctx
    this.offscreen = document.createElement('canvas')
    const off = this.offscreen.getContext('2d')
    if (!off) throw new Error('Offscreen 2D context không khả dụng.')
    this.offCtx = off
  }

  start(): void {
    const loop = (): void => {
      if (this.dirty) {
        this.draw()
        this.dirty = false
      }
      this.raf = requestAnimationFrame(loop)
    }
    this.raf = requestAnimationFrame(loop)
  }

  stop(): void {
    cancelAnimationFrame(this.raf)
  }

  markDirty(): void {
    this.dirty = true
  }

  resize(cssWidth: number, cssHeight: number): void {
    this.dpr = window.devicePixelRatio || 1
    this.canvas.width = Math.max(1, Math.floor(cssWidth * this.dpr))
    this.canvas.height = Math.max(1, Math.floor(cssHeight * this.dpr))
    this.canvas.style.width = `${cssWidth}px`
    this.canvas.style.height = `${cssHeight}px`
    this.markDirty()
  }

  private syncOffscreen(state: RenderState): void {
    if (!state.image || state.version === this.lastVersion) return
    this.offscreen.width = state.image.width
    this.offscreen.height = state.image.height
    this.offCtx.putImageData(state.image, 0, 0)
    this.lastVersion = state.version
  }

  private draw(): void {
    const s = this.getState()
    const ctx = this.ctx
    const w = this.canvas.width
    const h = this.canvas.height

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = '#0f1115'
    ctx.fillRect(0, 0, w, h)
    if (!s.image) return

    this.syncOffscreen(s)

    const dpr = this.dpr
    const zoom = s.zoom * dpr
    const drawW = s.image.width * zoom
    const drawH = s.image.height * zoom
    const x = s.panX * dpr
    const y = s.panY * dpr

    this.drawCheckerboard(x, y, drawW, drawH)

    ctx.imageSmoothingEnabled = false
    ctx.drawImage(this.offscreen, x, y, drawW, drawH)

    if (s.showGrid && zoom >= 8) {
      this.drawGrid(x, y, s.image.width, s.image.height, zoom)
    }
  }

  private drawCheckerboard(x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx
    const t = CHECKER * this.dpr
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    ctx.clip()
    ctx.fillStyle = '#3a3f4b'
    ctx.fillRect(x, y, w, h)
    ctx.fillStyle = '#2b3039'
    const cols = Math.ceil(w / t)
    const rows = Math.ceil(h / t)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if ((r + c) % 2 === 0) ctx.fillRect(x + c * t, y + r * t, t, t)
      }
    }
    ctx.restore()
  }

  private drawGrid(x: number, y: number, pw: number, ph: number, zoom: number): void {
    const ctx = this.ctx
    ctx.save()
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let i = 0; i <= pw; i++) {
      const gx = Math.round(x + i * zoom) + 0.5
      ctx.moveTo(gx, y)
      ctx.lineTo(gx, y + ph * zoom)
    }
    for (let j = 0; j <= ph; j++) {
      const gy = Math.round(y + j * zoom) + 0.5
      ctx.moveTo(x, gy)
      ctx.lineTo(x + pw * zoom, gy)
    }
    ctx.stroke()
    ctx.restore()
  }
}
