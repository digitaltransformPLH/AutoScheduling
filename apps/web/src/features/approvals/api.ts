// "Phê duyệt": secondments waiting for the receiving store, shift edits (TCPH outside the band) waiting for an AM / OM.
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '../../shared/api/http'
import type { EmployeeSecondmentListItemDto } from '../../shared/api/types'
import type { ShiftEditBatchResult } from '../scheduling/api/client'

export type ApprovalSummary = {
  secondments: number
  scheduleEdits: number
  myRequests: number
  canApproveSecondments: boolean
  canApproveScheduleEdits: boolean
}

export type ScheduleEditRequestItem = {
  employeeId: string
  employeeName: string
  workDate: string
  oldValue: string
  newValue: string
  note?: string | null
  /** reason the SM chose (sched.edit_reason label) */
  reasonLabel?: string | null
}

export type ScheduleEditRequest = {
  id: number
  storeCode: string
  storeName?: string | null
  weekStart: string
  status: 'Pending' | 'Approved' | 'Rejected' | 'Superseded' | 'Cancelled' | string
  editCount: number
  tcphTarget?: number | null
  tcphMin?: number | null
  tcphMax?: number | null
  tcphBefore?: number | null
  tcphAfter?: number | null
  laborHoursBefore?: number | null
  laborHoursAfter?: number | null
  demandMethod?: string | null
  cpchTarget?: number | null
  cpchMin?: number | null
  cpchMax?: number | null
  cpchBefore?: number | null
  cpchAfter?: number | null
  requestNote?: string | null
  requestedBy: string
  requestedAt: string
  decidedBy?: string | null
  decidedAt?: string | null
  decisionNote?: string | null
  edits: ScheduleEditRequestItem[]
}

const post = <T,>(path: string, note?: string) =>
  apiFetch<T>(path, { method: 'POST', body: JSON.stringify({ note: note ?? null }) })

export const getApprovalSummary = () => apiFetch<ApprovalSummary>('/approvals/summary')
export const listPendingSecondments = () => apiFetch<EmployeeSecondmentListItemDto[]>('/approvals/secondments')
export const approveSecondment = (id: number, note?: string) => post<EmployeeSecondmentListItemDto>(`/approvals/secondments/${id}/approve`, note)
export const rejectSecondment = (id: number, note?: string) => post<EmployeeSecondmentListItemDto>(`/approvals/secondments/${id}/reject`, note)

export function listScheduleEdits(q: { status?: string; store?: string; week?: string } = {}) {
  const p = new URLSearchParams()
  if (q.status) p.set('status', q.status)
  if (q.store) p.set('store', q.store)
  if (q.week) p.set('week', q.week)
  return apiFetch<ScheduleEditRequest[]>(`/approvals/schedule-edits${p.size ? `?${p}` : ''}`)
}
export const approveScheduleEdit = (id: number, note?: string) => post<ShiftEditBatchResult>(`/approvals/schedule-edits/${id}/approve`, note)
export const rejectScheduleEdit = (id: number, note?: string) => post<ScheduleEditRequest>(`/approvals/schedule-edits/${id}/reject`, note)
export const cancelScheduleEdit = (id: number) => post<ScheduleEditRequest>(`/approvals/schedule-edits/${id}/cancel`)

/** Sidebar badge: refreshed every minute (no push notification). */
export function useApprovalSummary(enabled = true) {
  return useQuery({ queryKey: ['approvals', 'summary'], queryFn: getApprovalSummary, enabled, refetchInterval: 60_000, staleTime: 30_000 })
}

export const SECONDMENT_STATUS: Record<string, { label: string; color: string }> = {
  Active: { label: 'Đã duyệt', color: 'green' },
  Pending: { label: 'Chờ store nhận duyệt', color: 'orange' },
  Rejected: { label: 'Store nhận từ chối', color: 'red' },
  Cancelled: { label: 'Đã hủy', color: 'default' },
}

export const EDIT_STATUS: Record<string, { label: string; color: string }> = {
  Pending: { label: 'Chờ AM duyệt', color: 'orange' },
  Approved: { label: 'Đã duyệt', color: 'green' },
  Rejected: { label: 'Từ chối', color: 'red' },
  Superseded: { label: 'Thay bằng yêu cầu mới', color: 'default' },
  Cancelled: { label: 'Đã rút', color: 'default' },
}
