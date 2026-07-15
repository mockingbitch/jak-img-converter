import { describe, it, expect } from 'vitest'
import { matchShortcut, type KeyLike } from './shortcuts'

function ev(key: string, ctrl = false, meta = false): KeyLike {
  return { key, ctrlKey: ctrl, metaKey: meta }
}

describe('matchShortcut', () => {
  it('Ctrl+O và Cmd+O → open', () => {
    expect(matchShortcut(ev('o', true))?.id).toBe('open')
    expect(matchShortcut(ev('O', false, true))?.id).toBe('open')
  })

  it('không match khi thiếu modifier', () => {
    expect(matchShortcut(ev('o'))).toBeNull()
  })

  it('G (không mod) → toggleGrid, requiresImage', () => {
    const b = matchShortcut(ev('g'))
    expect(b?.id).toBe('toggleGrid')
    expect(b?.requiresImage).toBe(true)
  })

  it('Ctrl+= và Ctrl++ đều → zoomIn', () => {
    expect(matchShortcut(ev('=', true))?.id).toBe('zoomIn')
    expect(matchShortcut(ev('+', true))?.id).toBe('zoomIn')
  })

  it('Ctrl+- → zoomOut; Ctrl+0 → actualSize', () => {
    expect(matchShortcut(ev('-', true))?.id).toBe('zoomOut')
    expect(matchShortcut(ev('0', true))?.id).toBe('actualSize')
  })

  it('phím lạ → null', () => {
    expect(matchShortcut(ev('q', true))).toBeNull()
  })
})
