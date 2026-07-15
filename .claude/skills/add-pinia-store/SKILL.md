---
name: add-pinia-store
description: >-
  Tạo một Pinia store mới cho PixelForge theo đúng convention (setup store, TS
  strict, buffer lớn để ngoài reactivity, tích hợp history/undo và lớp api).
  Dùng khi cần thêm một vùng state mới (ví dụ selectionStore, exportStore,
  pluginStore) hoặc tách state từ component ra store.
---

# Skill: Tạo Pinia store

Đối chiếu [docs/06-state-management.md](../../../docs/06-state-management.md) — danh sách store + state shape là nguồn sự thật.

## Convention
- **Setup store** (`defineStore('name', () => { ... })`), không dùng options API, để type-inference tốt.
- **TypeScript strict**, khai báo interface cho state phức tạp; không `any`.
- **Buffer lớn ngoài reactivity:** `ImageData`/`Uint8ClampedArray`/pixel buffer dùng `shallowRef` + `markRaw`; chỉ expose metadata (kích thước, dirty flag) dạng reactive.
- **Action gọi backend** qua `src/api` (không `invoke` trực tiếp).
- **Thao tác undo-able** đi qua `historyStore` (đẩy Command), không tự mutate rồi quên history.

## Khung mẫu
```ts
// src/stores/exampleStore.ts
import { defineStore } from 'pinia'
import { ref, shallowRef, computed, markRaw } from 'vue'

export const useExampleStore = defineStore('example', () => {
  // metadata: reactive
  const width = ref(0)
  const height = ref(0)
  // buffer lớn: NGOÀI reactivity
  const buffer = shallowRef<Uint8ClampedArray | null>(null)

  const isEmpty = computed(() => buffer.value === null)

  function setBuffer(buf: Uint8ClampedArray, w: number, h: number) {
    buffer.value = markRaw(buf) as unknown as Uint8ClampedArray
    width.value = w
    height.value = h
  }

  return { width, height, buffer, isEmpty, setBuffer }
})
```

## Các bước
1. Xác nhận store này có trong docs 06; nếu chưa, cập nhật docs trước.
2. Tạo file `src/stores/<name>Store.ts` theo khung.
3. Nối vào các store/component cần dùng; tránh vòng phụ thuộc giữa store (dùng lazy import hoặc gọi trong action).
4. Viết Vitest cho action/getter chính (mock `src/api`).

## Kiểm tra & checklist
- [ ] `npm run typecheck` + `npm run lint` sạch.
- [ ] Buffer lớn không nằm trong `reactive`/`ref` thường.
- [ ] Action gọi backend qua `src/api`.
- [ ] Thao tác undo-able tích hợp `historyStore`.
- [ ] Vitest xanh.
