import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../../shared/api/http'
import type {
  AreaReport,
  Envelope,
  ForecastWeek,
  Meta,
  Overview,
  PriorityCompare,
  ScheduleVersions,
  RosterBoard,
  Run,
  RunRequest,
  ScheduleWeek,
  ShiftEditBatchResult,
  ShiftEditRequest,
  EditReason,
  PilotReport,
  StoreItem,
  StoreReport,
  WeekTrend,
  WorkingTimeReport,
} from './client'
import { getJson, sendJson } from './client'

export function useMeta() {
  return useQuery({
    queryKey: ['sched', 'meta'],
    queryFn: () => getJson<Meta>('/meta'),
    staleTime: 30_000,
    refetchInterval: 30_000,
  })
}

const useDataVersion = () => useMeta().data?.dataVersion ?? 0

export function useStores(readyOnly = false) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'stores', { readyOnly }, v],
    queryFn: () => getJson<Envelope<StoreItem[]>>('/stores', { ready_only: readyOnly }),
    select: (r) => r.data,
  })
}

export function useForecastWeeks() {
  return useQuery({
    queryKey: ['sched', 'forecast-weeks'],
    queryFn: () => getJson<Envelope<ForecastWeek[]>>('/forecast-weeks'),
    select: (r) => r.data,
  })
}

export function useSchedules(store: string | null) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'schedules', { store }, v],
    queryFn: () => getJson<Envelope<ScheduleWeek[]>>('/schedules', { store }),
    select: (r) => r.data,
    placeholderData: keepPreviousData,
  })
}

export function useOverview(store: string | null, week: string | null) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'overview', { store, week }, v],
    queryFn: () => getJson<Envelope<Overview>>(`/schedules/${store}/${week}/overview`),
    select: (r) => r.data,
    enabled: !!store && !!week,
    placeholderData: keepPreviousData,
    retry: (n, e: unknown) => !(e instanceof ApiError && e.status === 404) && n < 1,
  })
}

export function useRosterBoard(store: string | null, week: string | null) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'roster-board', { store, week }, v],
    queryFn: () => getJson<Envelope<RosterBoard>>(`/schedules/${store}/${week}/board`),
    select: (r) => r.data,
    enabled: !!store && !!week,
    placeholderData: keepPreviousData,
    retry: (n, e: unknown) => !(e instanceof ApiError && e.status === 404) && n < 1,
  })
}

export function useWeeklyTrend(store: string | null, week: string | null) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'trend', { store, week }, v],
    queryFn: () => getJson<Envelope<WeekTrend[]>>(`/schedules/${store}/${week}/trend`),
    select: (r) => r.data,
    enabled: !!store && !!week,
  })
}

export function useRuns(store: string | null, poll = false) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'runs', { store }, v],
    queryFn: () => getJson<Envelope<Run[]>>('/runs', { store, limit: 50 }),
    select: (r) => r.data,
    refetchInterval: poll ? 2_000 : false,
  })
}

export function useStartRun() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (req: RunRequest) => sendJson<Envelope<Run>>('/runs', req),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sched', 'runs'] }),
  })
}

/** So sánh 2 cách xếp CPCH (theo target / đảm bảo đủ người) của store-tuần; tính trong bộ nhớ, không ghi lịch. */
export function useComparePriorities(store: string | null, week: string | null) {
  return useMutation({
    mutationFn: () => sendJson<PriorityCompare>(`/schedules/${store}/${week}/compare-priorities`, {}),
  })
}

/** 2 bản lịch đang giữ (đang dùng + bản cất) của store-tuần, kèm gap để so sánh. */
export function useVersions(store: string | null, week: string | null, enabled = true) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'versions', store, week, v],
    queryFn: () => getJson<Envelope<ScheduleVersions | null>>(`/schedules/${store}/${week}/versions`),
    select: (r) => r.data,
    enabled: enabled && !!store && !!week,
  })
}

/** Chuyển sang bản lịch đang cất (bản đang dùng, kể cả ca sửa tay, thành bản cất). */
export function useSwitchVersion(store: string | null, week: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => sendJson<ShiftEditBatchResult>(`/schedules/${store}/${week}/switch-version`, {}),
    onSuccess: (r) => { if (r.saved) void qc.invalidateQueries({ queryKey: ['sched'] }) },
  })
}

/** Sửa ca tay (ghi thẳng vào lịch trong DB, không chạy lại engine); dữ liệu tự tải lại qua dataVersion. */
/** Ca sửa tạm của store-tuần: dryRun = chỉ kiểm tra ràng buộc; không dryRun = lưu xuống DB 1 lần. */
export function useEditShifts(store: string | null, week: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (req: { edits: ShiftEditRequest[]; dryRun: boolean }) =>
      sendJson<ShiftEditBatchResult>(`/schedules/${store}/${week}/shifts`, req),
    onSuccess: (r) => { if (r.saved) void qc.invalidateQueries({ queryKey: ['sched'] }) },
  })
}

/** "Báo cáo pilot" (Quản trị hệ thống, Administrator only). */
export function usePilotReport(stores: string[], from: string, to: string) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'pilot', { stores, from, to }, v],
    queryFn: () => getJson<Envelope<PilotReport>>('/pilot', { stores: stores.join(','), from, to }),
    select: (r) => r.data,
    enabled: stores.length > 0 && !!from && !!to && from <= to,
    placeholderData: keepPreviousData,
  })
}

/** Reasons a manual shift edit can carry (sched.edit_reason). */
export function useEditReasons() {
  return useQuery({
    queryKey: ['sched', 'edit-reasons'],
    queryFn: () => getJson<EditReason[]>('/edit-reasons'),
    staleTime: 60 * 60_000,
  })
}

/** "Cập nhật lịch": keep the stored roster, re-plan only the days changed busy / secondment data break (dryRun = preview). */
export function useUpdateSchedule(store: string | null, week: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dryRun: boolean) => sendJson<ShiftEditBatchResult>(`/schedules/${store}/${week}/update`, { dryRun }),
    onSuccess: (r) => { if (r.saved) void qc.invalidateQueries({ queryKey: ['sched'] }) },
  })
}

/** Báo cáo khu vực: tuần chọn + 7 tuần trước, lọc OM / AM (null = tất cả store của user). */
/** Giờ công theo tháng của các store; employeesOf = 1 store -> từng nhân viên. */
export function useWorkingTime(month: string | null, stores: string[], employeesOf: string | null = null) {
  const v = useDataVersion()
  const key = employeesOf ?? stores.join(',')
  return useQuery({
    queryKey: ['sched', 'working-time', { month, key, employeesOf }, v],
    queryFn: () => getJson<Envelope<WorkingTimeReport>>('/working-time', employeesOf ? { month, employees: employeesOf } : { month, stores: key }),
    select: (r) => r.data,
    enabled: !!month && !!key,
    placeholderData: keepPreviousData,
  })
}

/** Báo cáo khu vực: every store of the user x segments ("from:to,from:to"); plan = forecast-only + actual-only sums. */
export function useAreaReport(week: string, segments: string, plan: boolean) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'area', { week, segments, plan }, v],
    queryFn: () => getJson<Envelope<AreaReport>>('/area', { week, segments, plan }),
    select: (r) => r.data,
    staleTime: 10 * 60_000,          // ~280 stores: 7-13 s, keep it while switching tabs
  })
}

/** Trang "Báo cáo": daily forecast / actual / hours of a store (payroll year start -> end of W+2). */
export function useStoreReport(store: string | null, week: string | null) {
  const v = useDataVersion()
  return useQuery({
    queryKey: ['sched', 'store-report', { store, week }, v],
    queryFn: () => getJson<Envelope<StoreReport>>(`/report/${store}/${week}`),
    select: (r) => r.data,
    enabled: !!store && !!week,
    placeholderData: keepPreviousData,
  })
}
