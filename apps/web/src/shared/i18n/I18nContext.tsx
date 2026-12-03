// UI language (Tiếng Việt / English). The Vietnamese text is the key: t('Lịch làm việc') returns it as is in Vietnamese and
// the English entry of `en.ts` in English (missing entry = Vietnamese, so untranslated screens still read fine).
// Params: t('Tuần {n}', { n: 49 }). The choice is kept per browser (localStorage) and also switches the AntD / dayjs locale.
// Data from the database / engine (day types, OFF reasons, rule messages) stays as stored (Vietnamese).
import { ConfigProvider } from 'antd'
import enUS from 'antd/locale/en_US'
import viVN from 'antd/locale/vi_VN'
import dayjs from 'dayjs'
import 'dayjs/locale/en'
import 'dayjs/locale/vi'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { EN } from './en'

export type Lang = 'vi' | 'en'
type Params = Record<string, string | number | null | undefined>
type I18n = { lang: Lang; setLang: (l: Lang) => void; t: (vi: string, params?: Params) => string }

const KEY = 'plh.lang'

function initialLang(): Lang {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'vi' || v === 'en') return v
  } catch { /* storage blocked: default */ }
  return 'vi'
}

const fill = (s: string, params?: Params) =>
  params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (params[k] == null ? m : String(params[k]))) : s

/** Translate outside React (e.g. module constants): reads the stored language. */
export function translate(lang: Lang, vi: string, params?: Params) {
  return fill(lang === 'en' ? EN[vi] ?? vi : vi, params)
}

const Ctx = createContext<I18n>({ lang: 'vi', setLang: () => {}, t: (vi, p) => fill(vi, p) })

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang)
  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    try { localStorage.setItem(KEY, l) } catch { /* ignore */ }
  }, [])
  useEffect(() => {
    dayjs.locale(lang)
    document.documentElement.lang = lang
  }, [lang])
  const t = useCallback((vi: string, params?: Params) => translate(lang, vi, params), [lang])
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])
  return (
    <Ctx.Provider value={value}>
      <ConfigProvider locale={lang === 'en' ? enUS : viVN}>{children}</ConfigProvider>
    </Ctx.Provider>
  )
}

export const useI18n = () => useContext(Ctx)

/** Header switch: VI | EN */
export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n()
  return (
    <div className="lang-switch" role="group" aria-label={t('Ngôn ngữ')}>
      {(['vi', 'en'] as const).map((l) => (
        <button key={l} type="button" className={lang === l ? 'on' : ''} aria-pressed={lang === l} onClick={() => setLang(l)}
          title={l === 'vi' ? 'Tiếng Việt' : 'English'}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
