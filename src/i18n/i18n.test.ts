import { describe, it, expect } from 'vitest'
import vi from './locales/vi'
import en from './locales/en'

type Dict = Record<string, unknown>

function flatKeys(obj: Dict, prefix = ''): string[] {
  const out: string[] = []
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object') out.push(...flatKeys(v as Dict, key))
    else out.push(key)
  }
  return out
}

describe('i18n catalogs', () => {
  it('vi và en có cùng tập key (không thiếu/ dư)', () => {
    const viKeys = flatKeys(vi as unknown as Dict).sort()
    const enKeys = flatKeys(en as unknown as Dict).sort()
    expect(enKeys).toEqual(viKeys)
  })

  it('có đủ error key cho các code hay gặp', () => {
    const keys = flatKeys(vi as unknown as Dict)
    for (const code of ['native-unavailable', 'unsupported-format', 'decode', 'internal', 'unknown']) {
      expect(keys).toContain(`error.${code}`)
    }
  })
})
