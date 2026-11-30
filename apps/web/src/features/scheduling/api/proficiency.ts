// Store Proficiency Chart (skill level 1-3 per station) — /api/v1/proficiency (Employee.View / Employee.Manage).
import { apiFetch, getApiBase } from '../../../shared/api/http'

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

export type ProficiencyImportResult = {
  storeCode: string
  rowsRead: number
  employeesUpdated: number
  matchedByName: number
  unmatched: string[]
  errors: string[]
  notInFile: string[]
}

export const listProficiency = (store: string) =>
  apiFetch<ProficiencyRow[]>(`/proficiency?store=${encodeURIComponent(store)}`)

export const updateProficiency = (employeeDbId: number, body: UpdateProficiency) =>
  apiFetch<ProficiencyRow>(`/proficiency/${employeeDbId}`, { method: 'PUT', body: JSON.stringify(body) })

export const templateUrl = (store: string) => `${getApiBase()}/proficiency/template?store=${encodeURIComponent(store)}`

export async function importProficiency(store: string, file: File): Promise<ProficiencyImportResult> {
  const body = new FormData()
  body.append('file', file)
  const res = await fetch(`${getApiBase()}/proficiency/import?store=${encodeURIComponent(store)}`, {
    method: 'POST', credentials: 'include', body,
  })
  const text = await res.text()
  const data = text ? (JSON.parse(text) as ProficiencyImportResult & { message?: string }) : null
  if (!res.ok) throw new Error(data?.message ?? `HTTP ${res.status}`)
  return data as ProficiencyImportResult
}
