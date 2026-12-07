// Store picker of the data-input pages, same look as the store field of Kỹ năng nhân viên / Lịch làm việc
// (StoreWeekPicker). Stores come from the user's account (no /sched permission needed); the choice lives on the URL
// (?store=2184), like the scheduling pages.
import { useQuery } from '@tanstack/react-query'
import { Select } from 'antd'
import { useEffect, useMemo } from 'react'
import { useAuth } from '../../features/auth/AuthContext'
import { useUrlFilters } from '../../features/scheduling/lib/useUrlFilters'
import * as storesApi from '../../features/stores/api'

export type StoreOption = { id: number; code: string; name: string }

/** stores the user may see (all active stores for "all stores" accounts) */
export function useUserStores(): StoreOption[] {
  const { me } = useAuth()
  const q = useQuery({
    queryKey: ['stores', 'simple'],
    queryFn: () => storesApi.listStoresSimple(),
    enabled: me?.allStores ?? false,
  })
  return useMemo(
    () => (me?.allStores ? (q.data ?? []) : (me?.stores ?? [])).map((s) => ({ id: s.id, code: s.code, name: s.name })),
    [me, q.data],
  )
}

/** selected store code from the URL; '' = all stores (only with allowAll), else defaults to the first store */
export function useStoreFilter(allowAll = false) {
  const [{ store }, setFilters] = useUrlFilters()
  const stores = useUserStores()
  const valid = !!store && stores.some((s) => s.code === store)
  useEffect(() => {
    if (!stores.length || valid) return
    if (store) setFilters({ store: allowAll ? null : stores[0].code })
    else if (!allowAll) setFilters({ store: stores[0].code })
  }, [store, stores, valid, allowAll, setFilters])
  const value = valid ? store! : allowAll ? '' : (stores[0]?.code ?? '')
  return { store: value, stores, setStore: (code: string) => setFilters({ store: code || null }, false) }
}

type Props = {
  value: string
  stores: StoreOption[]
  onChange: (code: string) => void
  /** first option "Tất cả cửa hàng" with value '' */
  allowAll?: boolean
}

export function StoreField({ value, stores, onChange, allowAll = false }: Props) {
  return (
    <div className="filters">
      <div className="field">
        <label>Cửa hàng</label>
        <Select style={{ minWidth: 260 }} value={value} showSearch optionFilterProp="label" onChange={onChange}
          options={[
            ...(allowAll ? [{ value: '', label: 'Tất cả cửa hàng' }] : []),
            ...stores.map((s) => ({ value: s.code, label: s.name ? `${s.code} · ${s.name}` : s.code })),
          ]} />
      </div>
    </div>
  )
}
