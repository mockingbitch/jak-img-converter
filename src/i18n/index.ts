import { createI18n } from 'vue-i18n'
import vi from './locales/vi'
import en from './locales/en'

export type AppLocale = 'vi' | 'en'
export const SUPPORTED_LOCALES: AppLocale[] = ['vi', 'en']

function initialLocale(): AppLocale {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem('pf.lang')
    if (saved === 'vi' || saved === 'en') return saved
  }
  return 'vi'
}

export const i18n = createI18n({
  legacy: false,
  locale: initialLocale(),
  fallbackLocale: 'en',
  messages: { vi, en },
})

export function setLocale(locale: AppLocale): void {
  i18n.global.locale.value = locale
  if (typeof localStorage !== 'undefined') localStorage.setItem('pf.lang', locale)
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}
