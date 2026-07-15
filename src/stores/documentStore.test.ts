import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useDocumentStore } from './documentStore'

describe('documentStore (projection)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('bắt đầu ở trạng thái rỗng', () => {
    const doc = useDocumentStore()
    expect(doc.hasDocument).toBe(false)
    expect(doc.revision).toBe(0)
  })

  it('setImported nạp metadata và đánh dấu hydrated', () => {
    const doc = useDocumentStore()
    doc.setImported({ sourceId: null, sourceName: 'a.png', width: 320, height: 200 })
    expect(doc.hasDocument).toBe(true)
    expect(doc.width).toBe(320)
    expect(doc.height).toBe(200)
    expect(doc.sourceName).toBe('a.png')
    expect(doc.isConverted).toBe(false)
    expect(doc.revision).toBe(1)
  })

  it('markConverted cập nhật kích thước đầu ra + cờ đã convert', () => {
    const doc = useDocumentStore()
    doc.setImported({ sourceId: 1, sourceName: 'a.png', width: 320, height: 200 })
    doc.markConverted(64, 40)
    expect(doc.width).toBe(64)
    expect(doc.height).toBe(40)
    expect(doc.isConverted).toBe(true)
    expect(doc.revision).toBe(2)
  })

  it('reset đưa về trạng thái rỗng', () => {
    const doc = useDocumentStore()
    doc.setImported({ sourceId: 1, sourceName: 'a.png', width: 10, height: 10 })
    doc.reset()
    expect(doc.hasDocument).toBe(false)
    expect(doc.sourceName).toBe('')
    expect(doc.width).toBe(0)
  })
})
