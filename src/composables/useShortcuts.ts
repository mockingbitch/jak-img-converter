import { onMounted, onBeforeUnmount } from 'vue'
import { useCanvasStore } from '@/stores/canvasStore'
import { useToolStore } from '@/stores/toolStore'
import { useImport } from '@/composables/useImport'
import { matchShortcut } from '@/composables/shortcuts'

// Wire registry phím tắt (shortcuts.ts) vào store actions. Bỏ qua khi đang gõ trong input.
function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  if (!el) return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable
}

export function useShortcuts(): void {
  const canvas = useCanvasStore()
  const tool = useToolStore()
  const { openFileDialog } = useImport()

  function onKeyDown(e: KeyboardEvent): void {
    if (isTypingTarget(e.target)) return
    const mod = e.ctrlKey || e.metaKey

    // Chọn tool bằng phím đơn (B/E/H/Z) — không cần modifier.
    if (!mod && tool.selectByShortcut(e.key)) {
      e.preventDefault()
      return
    }

    const binding = matchShortcut(e)
    if (!binding) return
    if (binding.requiresImage && !canvas.hasPixels) return
    e.preventDefault()

    switch (binding.id) {
      case 'open':
        void openFileDialog()
        break
      case 'zoomIn':
        canvas.zoomBy(1.25)
        break
      case 'zoomOut':
        canvas.zoomBy(1 / 1.25)
        break
      case 'actualSize':
        canvas.reset()
        break
      case 'toggleGrid':
        canvas.toggleGrid()
        break
    }
  }

  onMounted(() => window.addEventListener('keydown', onKeyDown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown))
}
