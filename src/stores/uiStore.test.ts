import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useUiStore } from './uiStore'

describe('uiStore', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('setStatus lưu key + params (để dịch sau)', () => {
    const ui = useUiStore()
    ui.setStatus('status.opened', { name: 'a.png', w: 10, h: 5 })
    expect(ui.status.key).toBe('status.opened')
    expect(ui.status.params).toEqual({ name: 'a.png', w: 10, h: 5 })
  })

  it('reportError giữ nguyên ErrorDto (có code)', () => {
    const ui = useUiStore()
    ui.reportError({ code: 'decode', kind: 'decode', message: 'x', retryable: false })
    expect(ui.error?.code).toBe('decode')
    ui.clearError()
    expect(ui.error).toBeNull()
  })

  it('reportError chuẩn hoá Error thường về code internal', () => {
    const ui = useUiStore()
    ui.reportError(new Error('boom'))
    expect(ui.error?.code).toBe('internal')
    expect(ui.error?.message).toBe('boom')
  })

  it('setTheme cập nhật theme', () => {
    const ui = useUiStore()
    ui.setTheme('light')
    expect(ui.theme).toBe('light')
    ui.setTheme('high-contrast')
    expect(ui.theme).toBe('high-contrast')
  })
})
