// Store Proficiency Chart (skill level 1-3 per station) — /api/v1/proficiency (Employee.Manage). Import / export:
// the one "Nhân viên" Excel (/employees/export, /employees/import).
import { apiFetch } from '../../../shared/api/http'

export const STATIONS = [
  { key: 'teaCoffee', label: 'Tea/Coffee Prep' },
  { key: 'topping', label: 'Topping' },
  { key: 'bread', label: 'Bread prep' },
  { key: 'cashier', label: 'Cashier' },
  { key: 'lobby', label: 'Lobby' },
  { key: 'presenter', label: 'Presenter' },
] as const

export type StationKey = (typeof STATIONS)[number]['key']

export type ProficiencyRow = {
  storeCode: string
  employeeDbId: number
  employeeId: string
  employeeName: string
  position?: string | null
  employmentType?: string | null
  status?: string | null
  assessedOn?: string | null
  updatedAt?: string | null
  updatedBy?: string | null
} & Record<StationKey, number | null | undefined>

export type UpdateProficiency = Partial<Record<StationKey, number | null>> & { assessedOn?: string | null }

export const updateProficiency = (employeeDbId: number, body: UpdateProficiency) =>
  apiFetch<ProficiencyRow>(`/proficiency/${employeeDbId}`, { method: 'PUT', body: JSON.stringify(body) })
