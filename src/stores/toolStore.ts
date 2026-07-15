import { defineStore } from 'pinia'
import { ref } from 'vue'

/** M1a-T11: chỉ CHỌN tool + màu; logic vẽ là Phase 3 (add-editor-tool). */
export type ToolId = 'pencil' | 'eraser' | 'pan' | 'zoom'

export interface ToolDef {
  id: ToolId
  labelKey: string
  shortcut: string
  icon: string
}

export const TOOLS: ToolDef[] = [
  { id: 'pencil', labelKey: 'tools.pencil', shortcut: 'B', icon: '✏' },
  { id: 'eraser', labelKey: 'tools.eraser', shortcut: 'E', icon: '⌫' },
  { id: 'pan', labelKey: 'tools.pan', shortcut: 'H', icon: '✋' },
  { id: 'zoom', labelKey: 'tools.zoom', shortcut: 'Z', icon: '⛶' },
]

const SHORTCUT_TO_TOOL: Record<string, ToolId> = Object.fromEntries(
  TOOLS.map((t) => [t.shortcut.toLowerCase(), t.id]),
)

export const useToolStore = defineStore('tool', () => {
  const activeTool = ref<ToolId>('pan')
  const primaryColor = ref('#000000')
  const secondaryColor = ref('#ffffff')
  const isDrawing = ref(false)

  function setActiveTool(id: ToolId): void {
    activeTool.value = id
  }
  /** Trả true nếu phím ứng với một tool và đã chọn. */
  function selectByShortcut(key: string): boolean {
    const id = SHORTCUT_TO_TOOL[key.toLowerCase()]
    if (!id) return false
    activeTool.value = id
    return true
  }
  function swapColors(): void {
    const tmp = primaryColor.value
    primaryColor.value = secondaryColor.value
    secondaryColor.value = tmp
  }

  return {
    activeTool,
    primaryColor,
    secondaryColor,
    isDrawing,
    setActiveTool,
    selectByShortcut,
    swapColors,
  }
})
