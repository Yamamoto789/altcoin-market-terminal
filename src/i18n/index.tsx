/* eslint-disable react-refresh/only-export-components */
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { en, type TranslationKey } from './en'
import { zhTW } from './zh-TW'
import { translateLiteral } from './literals'

export type Locale = 'en' | 'zh-TW'
export const DEFAULT_LOCALE: Locale = 'en'
export const LOCALE_STORAGE_KEY = 'binance-deleveraging-monitor.locale'

interface LocaleStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function readInitialLocale(storage?: Pick<LocaleStorage, 'getItem'>): Locale {
  try {
    const saved = storage?.getItem(LOCALE_STORAGE_KEY)
    return saved === 'zh-TW' || saved === 'en' ? saved : DEFAULT_LOCALE
  } catch {
    return DEFAULT_LOCALE
  }
}

export function writeLocale(locale: Locale, storage?: Pick<LocaleStorage, 'setItem'>) {
  try {
    storage?.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    // The UI still changes when storage is unavailable (private mode/policy).
  }
}

interface I18nValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  t: (key: TranslationKey) => string
  tr: (text: string) => string
}

const I18nContext = createContext<I18nValue | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    if (typeof window === 'undefined') return DEFAULT_LOCALE
    if (import.meta.env.MODE === 'demo') {
      const lang = new URLSearchParams(window.location.search).get('lang')
      if (lang === 'en' || lang === 'zh-TW') return lang
    }
    return readInitialLocale(window.localStorage)
  })
  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next)
    writeLocale(next, typeof window === 'undefined' ? undefined : window.localStorage)
    if (typeof document !== 'undefined') document.documentElement.lang = next
  }, [])
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  const value = useMemo<I18nValue>(() => ({
    locale,
    setLocale,
    t: (key) => (locale === 'zh-TW' ? zhTW[key] : en[key]),
    tr: (text) => translateLiteral(text, locale),
  }), [locale, setLocale])

  return <I18nContext value={value}>{children}</I18nContext>
}

export function useI18n(): I18nValue {
  const value = use(I18nContext)
  if (!value) throw new Error('useI18n must be used inside <I18nProvider>')
  return value
}

export { en, zhTW, type TranslationKey }
