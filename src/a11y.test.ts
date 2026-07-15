// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import axe from 'axe-core'
import { i18n } from '@/i18n'
import ToolRail from '@/components/toolbar/ToolRail.vue'
import AppToolbar from '@/components/toolbar/AppToolbar.vue'

// Rule dựa trên cấu trúc DOM/ARIA (chạy được trong jsdom). Contrast cần layout thật →
// kiểm qua browser trong CI (follow-up), không đưa vào đây để tránh false-negative.
const RULES = [
  'button-name',
  'image-alt',
  'label',
  'aria-allowed-attr',
  'aria-required-attr',
  'aria-valid-attr',
  'aria-valid-attr-value',
  'aria-roles',
]

async function violations(el: Element): Promise<string[]> {
  const res = await axe.run(el, { runOnly: { type: 'rule', values: RULES } })
  return res.violations.map((v) => v.id)
}

function mountWith(component: unknown): VueWrapper {
  return mount(component as never, {
    attachTo: document.body,
    global: { plugins: [createPinia(), i18n] },
  })
}

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('a11y — axe (curated structural rules)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('ToolRail không vi phạm', async () => {
    wrapper = mountWith(ToolRail)
    expect(await violations(wrapper.element)).toEqual([])
  })

  it('AppToolbar không vi phạm', async () => {
    wrapper = mountWith(AppToolbar)
    expect(await violations(wrapper.element)).toEqual([])
  })
})
