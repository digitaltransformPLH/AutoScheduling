import { apiFetch } from '../../shared/api/http'

export type EmployeeActivity = {
  id: number
  storeCode: string
  employeeNumber: string
  employeeName: string
  employmentType?: string | null
  workDate: string
  startTime?: string | null
  endTime?: string | null
  activityType: 'TRAINING' | 'BUSINESS_TRIP' | 'MEETING'
  paidHours: number
  note?: string | null
  createdBy?: string | null
  updatedBy?: string | null
}

export type SaveEmployeeActivity = {
  storeCode: string
  employeeNumber: string
  workDates: string[]
  startTime?: string | null
  endTime?: string | null
  activityType: string
  paidHours?: number | null
  note?: string | null
}

export const ACTIVITY_TYPES: Record<string, { label: string; color: string }> = {
  TRAINING: { label: 'Đi training', color: 'purple' },
  BUSINESS_TRIP: { label: 'Công tác', color: 'geekblue' },
  MEETING: { label: 'Họp', color: 'gold' },
}

export function listEmployeeActivities(store: string, from: string, to: string) {
  return apiFetch<EmployeeActivity[]>(`/employee-activities?${new URLSearchParams({ store, from, to })}`)
}

export function saveEmployeeActivity(body: SaveEmployeeActivity, id?: number) {
  return apiFetch<EmployeeActivity[]>(id ? `/employee-activities/${id}` : '/employee-activities', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(body),
  })
}

export function deleteEmployeeActivity(id: number) {
  return apiFetch<void>(`/employee-activities/${id}`, { method: 'DELETE' })
}
