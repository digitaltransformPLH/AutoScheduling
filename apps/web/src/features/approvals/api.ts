// "Phê duyệt": schedules waiting for an AM / OM, secondments waiting for the receiving store.
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '../../shared/api/http'
import type { EmployeeSecondmentListItemDto } from '../../shared/api/types'

export type ApprovalSummary = {
  secondments: number
  /** AM / OM: schedules waiting for approval; SM: schedules sent back */
  schedules: number
  canApproveSecondments: boolean
  canApproveSchedules: boolean
}

/** A stored schedule and its approval (sched.vw_schedule_approval). */
export type ScheduleApproval = {
  storeCode: string
  storeName?: string | null
  weekStart: string
  status: 'Pending' | 'Approved' | 'Returned' | string
  /** version of the schedule the decision is about */
  versionAt: string
  createdAt: string
  createdBy?: string | null
  laborHours?: number | null
  cpch?: number | null
  errorCount: number
  warningCount: number
  manualShifts: number
  isStale: boolean
  lastDecision?: string | null
  decidedBy?: string | null
  decidedAt?: string | null
  decisionNote?: string | null
  // week numbers, same as the cards of Lịch làm việc
  demandMethod?: string | null
  /** the store's own CPCH target = 8 + (ISB - 1) */
  cpchTarget?: number | null
  storeIsb?: number | null
  regularHours?: number | null
  nsoHours?: number | null
  forecastCups?: number | null
  colPct?: number | null
  ftHours?: number | null
  ptHours?: number | null
  overHours?: number | null
  overPct?: number | null
  underHours?: number | null
  underPct?: number | null
  hoursWithoutManager?: number | null
}

const post = <T,>(path: string, note?: string) =>
  apiFetch<T>(path, { method: 'POST', body: JSON.stringify({ note: note ?? null }) })

export const getApprovalSummary = () => apiFetch<ApprovalSummary>('/approvals/summary')
export const listPendingSecondments = () => apiFetch<EmployeeSecondmentListItemDto[]>('/approvals/secondments')
export const approveSecondment = (id: number, note?: string) => post<EmployeeSecondmentListItemDto>(`/approvals/secondments/${id}/approve`, note)
export const rejectSecondment = (id: number, note?: string) => post<EmployeeSecondmentListItemDto>(`/approvals/secondments/${id}/reject`, note)

export function listScheduleApprovals(q: { status?: string; store?: string; week?: string } = {}) {
  const p = new URLSearchParams(Object.entries(q).filter((x): x is [string, string] => !!x[1]))
  return apiFetch<ScheduleApproval[]>(`/approvals/schedules${p.size ? `?${p}` : ''}`)
}
const decideSchedules = (action: 'approve' | 'return') => (items: ScheduleApproval[], note?: string) =>
  apiFetch<{ done: number; failed?: string[] }>(`/approvals/schedules/${action}`, {
    method: 'POST',
    body: JSON.stringify({ items: items.map(({ storeCode, weekStart, versionAt }) => ({ storeCode, weekStart, versionAt })), note: note?.trim() || null }),
  })
export const approveSchedules = decideSchedules('approve')
export const returnSchedules = decideSchedules('return')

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

export const SCHEDULE_STATUS: Record<string, { label: string; color: string }> = {
  Pending: { label: 'Chờ AM duyệt', color: 'orange' },
  Approved: { label: 'Đã duyệt', color: 'green' },
  Returned: { label: 'AM trả lại', color: 'red' },
}
