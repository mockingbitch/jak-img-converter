import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { ErrorDto } from '@/api'
import { toPfError } from '@/api'

export type Theme = 'light' | 'dark' | 'high-contrast'
export const THEMES: Theme[] = ['light', 'dark', 'high-contrast']

/** Thông điệp status theo i18n key + tham số (re-dịch khi đổi ngôn ngữ). */
export interface StatusMessage {
  key: string
  params?: Record<string, unknown>
}

function initialTheme(): Theme {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem('pf.theme')
    if (saved === 'light' || saved === 'dark' || saved === 'high-contrast') return saved
  }
  return 'dark'
}

function applyTheme(theme: Theme): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme
  }
}

export const useUiStore = defineStore('ui', () => {
  const status = ref<StatusMessage>({ key: 'status.ready' })
  const error = ref<ErrorDto | null>(null)
  const busy = ref(false)
  const theme = ref<Theme>(initialTheme())

  applyTheme(theme.value)

  function setStatus(key: string, params?: Record<string, unknown>): void {
    status.value = { key, params }
  }
  /** Nhận lỗi bất kỳ (ErrorDto từ api, Error, …) → chuẩn hoá về ErrorDto để hiển thị theo code. */
  function reportError(e: unknown): void {
    error.value = toPfError(e)
  }
  function clearError(): void {
    error.value = null
  }
  function setBusy(b: boolean): void {
    busy.value = b
  }
  function setTheme(t: Theme): void {
    theme.value = t
    applyTheme(t)
    if (typeof localStorage !== 'undefined') localStorage.setItem('pf.theme', t)
  }

  return { status, error, busy, theme, setStatus, reportError, clearError, setBusy, setTheme }
})
