// Search boxes of the data-input pages: suggestions while typing (like the store picker of Proficiency / Roster tuần).
// SearchSuggest: free text + suggestions from the API (debounced); picking one runs the search with its value.
// StoreSelect: plant / store dropdown that filters as you type.
import { useQuery } from '@tanstack/react-query'
import { AutoComplete, ConfigProvider, Input, Select } from 'antd'
import { useEffect, useState } from 'react'
import type { ThemeConfig } from 'antd'
import { antdTheme } from '../../features/scheduling/theme/tokens'

// same height / radius as the native filters of the admin pages (.pl-admin-filters: 38px, radius 10)
const filterTheme: ThemeConfig = { ...antdTheme, token: { ...antdTheme.token, controlHeight: 38, borderRadius: 10, fontSize: 14 } }

export type SuggestOption = { value: string; label: string }

type SearchProps = {
  value: string
  onChange: (text: string) => void
  /** run the search (Enter, button, or a picked suggestion) */
  onSearch: (text: string) => void
  /** suggestions for a typed text (at most ~8) */
  fetchOptions: (text: string) => Promise<SuggestOption[]>
  /** cache key of the suggestions (include the filters they depend on) */
  queryKey: unknown[]
  placeholder?: string
  style?: React.CSSProperties
  /** default antd size (pages with the scheduling header / filters) instead of the 38px admin filter size */
  compact?: boolean
}

function useDebounced<T>(v: T, ms = 250) {
  const [d, setD] = useState(v)
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms)
    return () => clearTimeout(t)
  }, [v, ms])
  return d
}

export function SearchSuggest({ value, onChange, onSearch, fetchOptions, queryKey, placeholder, style, compact = false }: SearchProps) {
  const term = useDebounced(value.trim())
  const q = useQuery({
    queryKey: ['suggest', ...queryKey, term],
    queryFn: () => fetchOptions(term),
    enabled: term.length > 0,
    staleTime: 30_000,
  })
  return (
    <ConfigProvider theme={compact ? antdTheme : filterTheme}>
      <AutoComplete
        value={value}
        options={term ? q.data ?? [] : []}
        onChange={(v) => onChange(String(v ?? ''))}
        onSelect={(v) => {
          onChange(String(v))
          onSearch(String(v))
        }}
        notFoundContent={term && q.isFetched && !q.data?.length ? 'Không có gợi ý' : null}
        style={{ minWidth: 240, flex: 1, ...style }}
        popupMatchSelectWidth={360}
      >
        <Input.Search placeholder={placeholder} allowClear loading={q.isFetching} enterButton="Tìm"
          onSearch={(v) => onSearch(v)} />
      </AutoComplete>
    </ConfigProvider>
  )
}

type StoreProps = {
  value: string
  onChange: (code: string) => void
  stores: { code: string; name?: string | null }[]
  /** first option "Tất cả" with value '' */
  allowAll?: boolean
  style?: React.CSSProperties
  /** render the dropdown inside the parent (a custom modal above the antd popup layer) */
  inline?: boolean
  placeholder?: string
}

export function StoreSelect({ value, onChange, stores, allowAll = false, style, inline = false, placeholder }: StoreProps) {
  const options = [
    ...(allowAll ? [{ value: '', label: 'Tất cả' }] : []),
    ...stores.map((s) => ({ value: s.code, label: s.name ? `${s.code} — ${s.name}` : s.code })),
  ]
  return (
    <ConfigProvider theme={filterTheme}>
      <Select showSearch optionFilterProp="label" value={allowAll ? value : value || undefined} onChange={(v) => onChange(v ?? '')}
        options={options} style={{ minWidth: 220, ...style }} placeholder={placeholder ?? 'Gõ mã / tên cửa hàng'}
        allowClear={!allowAll} getPopupContainer={inline ? (el) => el.parentElement ?? document.body : undefined} />
    </ConfigProvider>
  )
}
