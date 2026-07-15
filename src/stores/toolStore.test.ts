import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useToolStore, TOOLS } from './toolStore'

describe('toolStore', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('mặc định activeTool = pan', () => {
    expect(useToolStore().activeTool).toBe('pan')
  })

  it('setActiveTool đổi tool đang chọn', () => {
    const s = useToolStore()
    s.setActiveTool('pencil')
    expect(s.activeTool).toBe('pencil')
  })

  it('selectByShortcut chọn đúng tool và trả true/false', () => {
    const s = useToolStore()
    expect(s.selectByShortcut('b')).toBe(true)
    expect(s.activeTool).toBe('pencil')
    expect(s.selectByShortcut('E')).toBe(true)
    expect(s.activeTool).toBe('eraser')
    expect(s.selectByShortcut('x')).toBe(false)
    expect(s.activeTool).toBe('eraser')
  })

  it('swapColors hoán đổi primary/secondary', () => {
    const s = useToolStore()
    s.primaryColor = '#111111'
    s.secondaryColor = '#eeeeee'
    s.swapColors()
    expect(s.primaryColor).toBe('#eeeeee')
    expect(s.secondaryColor).toBe('#111111')
  })

  it('mọi TOOLS có labelKey/shortcut/icon', () => {
    for (const td of TOOLS) {
      expect(td.labelKey).toMatch(/^tools\./)
      expect(td.shortcut).toBeTruthy()
      expect(td.icon).toBeTruthy()
    }
  })
})
