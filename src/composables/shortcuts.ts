// Registry phím tắt khai báo (docs/09-ux-shortcuts.md). `matchShortcut` là hàm THUẦN,
// tách khỏi việc chạm store để test được. Tool shortcuts (B/E/H/Z) do toolStore lo riêng.

export interface KeyChord {
  key: string
  /** true = cần Ctrl (hoặc Cmd trên macOS). */
  mod?: boolean
}

export interface ShortcutBinding {
  id: string
  chord: KeyChord
  /** Chỉ kích hoạt khi đã có ảnh trên canvas. */
  requiresImage?: boolean
}

export const SHORTCUTS: ShortcutBinding[] = [
  { id: 'open', chord: { key: 'o', mod: true } },
  { id: 'zoomIn', chord: { key: '=', mod: true }, requiresImage: true },
  { id: 'zoomIn', chord: { key: '+', mod: true }, requiresImage: true },
  { id: 'zoomOut', chord: { key: '-', mod: true }, requiresImage: true },
  { id: 'actualSize', chord: { key: '0', mod: true }, requiresImage: true },
  { id: 'toggleGrid', chord: { key: 'g' }, requiresImage: true },
]

export interface KeyLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
}

/** Trả binding khớp (mod + key, không phân biệt hoa/thường), hoặc null. */
export function matchShortcut(e: KeyLike, bindings: ShortcutBinding[] = SHORTCUTS): ShortcutBinding | null {
  const mod = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  for (const b of bindings) {
    if (Boolean(b.chord.mod) === mod && b.chord.key.toLowerCase() === key) return b
  }
  return null
}
