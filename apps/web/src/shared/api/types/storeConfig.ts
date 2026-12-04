export type StoreConfigListItemDto = {
  storeId: number
  storeCode: string
  storeName: string
  isConfigured: boolean
  tcphTarget: number | null
  tcphCeilingMult: number | null
  openStaff: number | null
  closeStaff: number | null
  minStaffPerSlot: number | null
  beforeOpenMin: number
  afterCloseMin: number
  /** weekly closing days, ISO 1 = Thứ 2 … 7 = Chủ nhật */
  closedWeekdays: number[]
  updatedAt: string | null
  updatedBy: string | null
}

export type StoreConfigDetailDto = {
  storeId: number
  storeCode: string
  storeName: string
  isConfigured: boolean
  tcphTarget: number
  tcphCeilingMult: number
  openStaff: number
  closeStaff: number
  minStaffPerSlot: number
  beforeOpenMin: number
  afterCloseMin: number
  /** weekly closing days, ISO 1 = Thứ 2 … 7 = Chủ nhật */
  closedWeekdays: number[]
  updatedAt: string | null
  updatedBy: string | null
}

export type UpsertStoreConfigRequest = {
  tcphTarget: number
  tcphCeilingMult: number
  openStaff: number
  closeStaff: number
  minStaffPerSlot: number
  /** minutes before opening / after closing (default 30) */
  beforeOpenMin: number
  afterCloseMin: number
  closedWeekdays: number[]
}

/** ISO weekday -> label (1 = Thứ 2 … 7 = Chủ nhật) */
export const WEEKDAY_LABELS: Record<number, string> = { 1: 'T2', 2: 'T3', 3: 'T4', 4: 'T5', 5: 'T6', 6: 'T7', 7: 'CN' }

export const StoreConfigDefaults = {
  tcphCeilingMult: 1.05,
  openStaff: 2,
  closeStaff: 2,
  minStaffPerSlot: 2,
  beforeOpenMin: 30,
  afterCloseMin: 30,
} as const

export type StoreConfigImportResultDto = {
  created: number
  updated: number
  failed: number
  errors: { row: number; plantCode?: string | null; message: string }[]
}