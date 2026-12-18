import { ApiError, getApiBase } from '../../../shared/api/http'

export const SCHED_API_BASE = `${getApiBase().replace(/\/$/, '')}/sched`

export type Meta = {
  dataVersion: number
  builtAt?: string | null
  source: string
  backTest: boolean
  availabilityWeek?: string | null
}

export type Envelope<T> = { data: T; meta: Meta }

export type StoreItem = {
  storeCode: string
  storeName: string
  openingTime?: string | null
  closingTime?: string | null
  tcphTarget?: number | null
  employeeCount: number
  hasForecast: boolean
  readyToSchedule: boolean
  scheduledWeeks: number
}

export type ForecastWeek = { weekStart: string; storeCount: number; createdAt?: string | null; methodVersion?: string | null }

export type ScheduleWeek = {
  storeCode: string
  weekStart: string
  weekEnd: string
  storeName?: string | null
  openingTime?: string | null
  closingTime?: string | null
  status: string
  assessment?: string | null
  tcphTarget?: number | null
  weeklyTcph?: number | null
  tcphInTarget?: boolean | null
  forecastTc?: number | null
  laborHours?: number | null
  nsoHours?: number | null
  staffCoveragePct?: number | null
  managerCoveragePct?: number | null
  employeeCount?: number
  errorCount: number
  warningCount?: number
  availabilityWeek?: string | null
  runId?: number | null
  note?: string | null
  createdAt?: string
  createdBy?: string
  runStatus?: string | null
  runFinishedAt?: string | null
  /** % giờ quầy bắt buộc có nhân viên level 3 (Proficiency Chart); null = chưa kiểm tra */
  skillCoveragePct?: number | null
  /** khoảng TCPH = target x (1 ± 5%) */
  tcphMin?: number | null
  tcphMax?: number | null
  /** điều động của store-tuần đã đổi sau khi tạo lịch -> cần chạy lại */
  isStale?: boolean
  /** no schedule yet: forecast / target / needed staff / employees only, roster days have an empty dayType */
  isPreview?: boolean
  staleChangedAt?: string | null
  /** lý do "Lịch cũ": "Nguyễn A · Lịch bận 09/12: bận 07:00–12:00" (mới nhất trước) */
  staleReasons?: string[]
  /** chi phí nhân sự ước tính (VND, đơn giá bình quân SAP): FT/QL theo ngày đi làm + giờ PT x đơn giá; null = chưa có đơn giá */
  estLaborCost?: number | null
  estFtCost?: number | null
  estPtCost?: number | null
  /** TC dự báo x giá trị bill bình quân */
  estRevenue?: number | null
  estLaborCostPct?: number | null
  /** đơn giá COL (VND / giờ công, sched.labor_cost_rate.HourlyCost) áp dụng cho tuần; null = chưa có */
  laborHourlyCost?: number | null
  laborRateFrom?: string | null
  /** số ngày sửa ca tay (mất khi engine tạo lại lịch) */
  manualEdits?: number
  /** cpch hoặc tcph (null trên lịch cũ = TCPH) */
  demandMethod?: string | null
  cpchTarget?: number | null
  storeIsb?: number | null
  /** total cups / attendance hours of the latest 3 payroll periods before the week; null = no attendance */
  baselineCpch?: number | null
  /** cách xếp của lịch đang lưu: target / coverage (null = lịch cũ, xếp đảm bảo đủ người) */
  planPriority?: PlanPriority | null
  /** the same attendance hours as a weekly average */
  baselineWeeklyHours?: number | null
  baselinePeriods?: string | null
  weeklyCpch?: number | null
  cpchInTarget?: boolean | null
  forecastCups?: number | null
  cupPerTcWindowEnd?: string | null
  cpchMin?: number | null
  cpchMax?: number | null
}

export type DaySummary = {
  workDate: string
  weekday: string
  dayStatus: string
  forecastTc?: number | null
  regularHours?: number | null
  trainingHours?: number | null
  nsoHours?: number | null
  tcph?: number | null
  tcphInclNso?: number | null
  tcphInTarget?: boolean | null
  targetHoursMin?: number | null
  targetHoursMax?: number | null
  neededStaffHours?: number | null
  scheduledStaffHours?: number | null
  missingStaffHours?: number | null
  hoursWithoutManager?: number | null
  openers?: number | null
  closers?: number | null
  /** chi phí nhân sự ước tính (VND, đơn giá bình quân SAP): FT/QL theo ngày đi làm + giờ PT x đơn giá; null = chưa có đơn giá */
  estLaborCost?: number | null
  estFtCost?: number | null
  estPtCost?: number | null
  /** TC dự báo x giá trị bill bình quân */
  estRevenue?: number | null
  estLaborCostPct?: number | null
  forecastCups?: number | null
  cpch?: number | null
  cpchInTarget?: boolean | null
  cpchHoursMin?: number | null
  cpchHoursMax?: number | null
}

export type HourCoverage = {
  workDate: string
  weekday: string
  slot: number
  timeSlot: string
  forecastTc: number
  isPeakHour: boolean
  neededStaff: number
  scheduledStaff: number
  managersOnDuty: number
  missingStaff: number
  status: string
  /** quầy bắt buộc chưa có level 3, vd "Cashier lv1, Topping lv2" */
  skillNote?: string | null
}

export type SlotCoverage = {
  workDate: string
  weekday: string
  slotStartMin: number
  timeSlot: string
  forecastTc: number
  forecastTcInstore?: number | null
  forecastTcDelivery?: number | null
  cupPerTcInstore?: number | null
  cupPerTcDelivery?: number | null
  forecastCups?: number | null
  laborHours?: number | null
  neededStaff: number
  scheduledStaff: number
  managersOnDuty: number
  missingStaff: number
  status: string
  isPeak: boolean
}

export type RosterDay = {
  workDate: string
  weekday: string
  employeeId: string
  employeeName: string
  position: string
  employmentType: string
  laborGroup: string
  homeStore?: string | null
  dayType: string
  startTime?: string | null
  endTime?: string | null
  hours: number
  shiftCode?: string | null
  shiftRole?: string | null
  note?: string | null
  sortOrder: number
  /** OFF bận / OFF tuần / OFF do đã đủ người / Store đóng cửa */
  offReason?: string | null
  /** store nhận trong ngày "Đi hỗ trợ" */
  supportStore?: string | null
  /** quầy bắt buộc nhân viên này đứng nhưng chưa đạt level 3, vd "Lobby lv1 lúc 08h–11h" */
  skillNote?: string | null
  /** giờ bắt đầu các slot thiếu skill, vd "8,9,10" */
  skillGapSlots?: string | null
  /** quầy engine gán cho ca: "CASHIER" hoặc "CASHIER@07:00-11:00;TOPPING@11:00-15:00"; null = chưa có */
  stationPlan?: string | null
  /** hoạt động ngoài quầy (TRAINING / BUSINESS_TRIP / MEETING): cả ngày (dayType 'Hoạt động') hoặc khung giờ trên ngày 'Làm' */
  activityType?: string | null
  activityHours?: number | null
  activityStart?: string | null
  activityEnd?: string | null
  /** ngày sửa tay trên Roster tuần */
  isManual?: boolean
  editedBy?: string | null
  editedAt?: string | null
  /** client only: ca sửa tạm, chưa lưu xuống DB */
  isDraft?: boolean
}

export type ShiftEditRequest = {
  employeeId: string
  workDate: string
  action: 'set' | 'off'
  startTime?: string | null
  endTime?: string | null
  note?: string | null
  /** sched.edit_reason.Code: required before "Lưu xuống hệ thống" (pilot) */
  reasonCode?: string | null
  /** client only: the 2 days of one drag & drop (swap / move) share this id and get one reason */
  group?: string | null
}

/** Reason a manual shift edit can carry; needsNote = a note is required too (Khác, Lịch xếp sai quy định). */
export type EditReason = { code: string; label: string; needsNote: boolean }

export type ShiftViolation = {
  /** Lỗi / Cảnh báo */
  severity: string
  rule: string
  message: string
  employeeId?: string | null
  workDate?: string | null
  /** chưa có trước khi sửa (hoặc nặng hơn) */
  isNew: boolean
}

export type ShiftCheckSummary = {
  tcph?: number | null
  laborHours: number
  staffGapHours: number
  tcphMin?: number | null
  tcphMax?: number | null
  tcphTarget?: number | null
  method?: string | null
  cpch?: number | null
  cpchMin?: number | null
  cpchMax?: number | null
  cpchTarget?: number | null
}

export type ShiftEditBatchResult = {
  ok: boolean
  saved: boolean
  /** not written: TCPH after the edits is outside the band, sent to an AM / OM */
  pendingApproval?: boolean
  approvalRequestId?: number | null
  message: string
  edits: number
  violations: ShiftViolation[]
  resolved: number
  before?: ShiftCheckSummary | null
  after?: ShiftCheckSummary | null
  /** "Cập nhật lịch": shifts that change from today on */
  changes?: ScheduleChange[]
  /** "Cập nhật lịch": days re-planned (yyyy-MM-dd) */
  affectedDays?: string[]
}

export type ScheduleChange = {
  employeeId: string
  employeeName: string
  workDate: string
  oldValue: string
  newValue: string
  reason: string
}

export type Issue = {
  severity: string
  workDate?: string | null
  employeeId?: string | null
  employeeName?: string | null
  message: string
  issueCode?: string | null
}

export type Overview = {
  week: ScheduleWeek
  days: DaySummary[]
  hourly: HourCoverage[]
  roster: RosterDay[]
  issues: Issue[]
  slots?: SlotCoverage[]
}

/** Roster tuần (bố cục kiểu Palexy): thời tiết, ngày đặc biệt, TC thực tế, skill, giờ tháng */
export type BoardDay = {
  workDate: string
  /** loại ngày trong forecast: NORMAL / MEGA (double day) / SOCIAL / HOLIDAY ... */
  dayType?: string | null
  eventKey?: string | null
  actualTc?: number | null
  /** số ly thực tế của ngày */
  actualCups?: number | null
  /** sales thực tế của ngày (VND, net sau giảm giá, gồm VAT) */
  actualSales?: number | null
  /** WMO weather code (Open-Meteo) */
  weatherCode?: number | null
  tempMax?: number | null
  tempMin?: number | null
  precipMm?: number | null
  precipProbMax?: number | null
}

export type BoardEmployee = {
  employeeId: string
  /** dbo.dim_employee.Id (API Employees / Proficiency) */
  employeeDbId?: number | null
  teaCoffee?: number | null
  topping?: number | null
  bread?: number | null
  cashier?: number | null
  lobby?: number | null
  presenter?: number | null
  /** kỳ lương 26 -> 25: giờ được trả lương (làm + phép), ngày công, ngày phép; theo các tuần đã có lịch của store */
  periodHours: number
  periodDays: number
  periodAlDays: number
  periodWeeks: number
}

export type BoardPromotion = {
  workDate: string
  orderType: string
  channel: string
  /** 1P = dine in + own channels, 3P = delivery partners */
  channelGroup: '1P' | '3P'
  description: string
  kind: 'campaign' | 'standing'
  /** what the offer gives (buy / get, combo contents, price, time window) */
  detail?: string
}

/** Trang "Báo cáo": daily facts of one store, payroll year start (26/12) -> end of W+2 (GET /report/{store}/{week}). */
export type StoreReportDay = {
  date: string
  forecastTc: number | null
  forecastCups: number | null
  forecastSales: number | null
  actualTc: number | null
  actualCups: number | null
  actualSales: number | null
  /** stored schedule: Regular hours (CPCH), all hours (Regular + Training + NSO), estimated cost */
  scheduleRegularHours: number | null
  scheduleHours: number | null
  scheduleCost: number | null
  /** chấm công: worked hours, labor cost */
  attendanceHours: number | null
  attendanceCost: number | null
  /** SAP labor cost (641170*) of past months, spread over the days by hours (as FIN) */
  sapCost: number | null
}
export type StoreReport = {
  storeCode: string
  storeName: string | null
  weekStart: string
  rangeStart: string
  rangeEnd: string
  cpchTarget: number | null
  hourlyCost: number | null
  avgTicket: number | null
  days: StoreReportDay[]
}

/** "Báo cáo pilot": stores x weeks [from, to] (GET /pilot, Administrator only). */
export type PilotReasonCount = { code: string; shifts: number; hoursDelta: number }
export type PilotWeek = {
  weekStart: string
  hasSchedule: boolean
  createdAt?: string | null
  createdBy?: string | null
  /** ca "Làm" của lịch đang lưu */
  workShifts: number
  /** NV-ngày SM sửa tay (set / off) / do "Cập nhật lịch" */
  editedShifts: number
  updatedShifts: number
  /** giờ ca sau lần sửa cuối − trước lần sửa đầu */
  editHoursDelta: number
  editHoursAdded: number
  editHoursRemoved: number
  /** sửa trong / sau ngày làm */
  sameDayEdits: number
  reasons: PilotReasonCount[]
  pendingRequests: number
  requests: number
}
export type PilotStore = {
  storeCode: string
  storeName?: string | null
  cpchTarget?: number | null
  days: StoreReportDay[]
  weeks: PilotWeek[]
  /** COL % SAP 12 tháng trước pilot */
  baselineColPct?: number | null
  baselineFrom?: string | null
  baselineTo?: string | null
}
export type PilotReport = { from: string; to: string; reasons: EditReason[]; stores: PilotStore[] }

export type RosterBoard = {
  days: BoardDay[]
  promotions?: BoardPromotion[]
  actualHourly: { workDate: string; hour: number; tc: number }[]
  employees: BoardEmployee[]
  /** kỳ lương 26 -> 25 chứa tuần này (yyyy-MM-dd) */
  periodStart: string
  periodEnd: string
  prevWeek?: { weekStart: string; weeklyTcph?: number | null; laborHours?: number | null; forecastTc?: number | null } | null
}

/** Xu hướng theo tuần của store (chart kiểu Palexy) */
export type WeekTrend = {
  weekStart: string
  hasSchedule: boolean
  /** TC dự báo trong giờ mở cửa */
  forecastTc?: number | null
  /** bill thực tế; actualDays < 7 = tuần chưa đủ */
  actualTc?: number | null
  actualDays: number
  /** giờ công Regular (tính TCPH), Training + NSO (ngoài TCPH), nghỉ phép có lương */
  laborHours?: number | null
  nsoHours?: number | null
  alHours?: number | null
  targetHoursMin?: number | null
  targetHoursMax?: number | null
  tcph?: number | null
  /** TC thực tế / giờ công theo lịch */
  actualTcph?: number | null
  tcphTarget?: number | null
  tcphMin?: number | null
  tcphMax?: number | null
  /** TCPH theo lịch của Thứ 2–Thứ 6 / Thứ 7–Chủ nhật (chỉ xu hướng 1 store) */
  weekdayTcph?: number | null
  weekendTcph?: number | null
  /** doanh thu ước tính của lịch = TC dự báo x giá trị bill (VND, chỉ xu hướng 1 store) */
  estRevenue?: number | null
  /** doanh thu thực tế (net sau giảm giá, gồm VAT; bill Databricks); salesDays < 7 = tuần chưa đủ */
  actualSales?: number | null
  salesDays?: number
  /** giờ Regular / Training của lịch */
  regularHours?: number | null
  trainingHours?: number | null
  estLaborCost?: number | null
  estLaborCostPct?: number | null
  staffCoveragePct?: number | null
  /** TC dự báo của các store đã có lịch (gốc tính giờ công target) */
  scheduledForecastTc?: number | null
  /** báo cáo khu vực: số store có lịch / số store */
  scheduledStores?: number
  storeCount?: number
}

/** Báo cáo khu vực (OM / AM) */
export type AreaStatus = 'Có lịch' | 'Lịch cũ' | 'Không xếp được' | 'Chưa có lịch'

export type AreaStoreRow = {
  storeCode: string
  storeName: string
  operationManager: string
  areaManager: string
  region?: string | null
  readyToSchedule: boolean
  /** thiếu input (TCPH target / giờ mở cửa / NV / forecast) */
  notReadyReason?: string | null
  employeeCount: number
  status: AreaStatus
  createdAt?: string | null
  createdBy?: string | null
  staleChangedAt?: string | null
  manualEdits: number
  errorCount: number
  warningCount: number
  forecastTc?: number | null
  actualTc?: number | null
  actualDays: number
  regularHours?: number | null
  trainingHours?: number | null
  nsoHours?: number | null
  alHours?: number | null
  laborHours?: number | null
  targetHoursMin?: number | null
  targetHoursMax?: number | null
  tcph?: number | null
  actualTcph?: number | null
  tcphTarget?: number | null
  tcphMin?: number | null
  tcphMax?: number | null
  tcphInTarget?: boolean | null
  openDays: number
  daysInTarget: number
  slots: number
  /** khung giờ mở cửa thiếu người so với nhu cầu */
  staffGapSlots: number
  neededStaffHours: number
  missingStaffHours: number
  hoursWithoutManager: number
  staffCoveragePct?: number | null
  managerCoveragePct?: number | null
  skillCoveragePct?: number | null
  estLaborCost?: number | null
  estRevenue?: number | null
  estLaborCostPct?: number | null
}

export type AreaReport = {
  weekStart: string
  /** OM đang xem (API chọn OM đầu tiên khi chưa lọc); null = tất cả OM */
  operationManager?: string | null
  weeks: string[]
  org: { operationManager: string; areaManager: string; storeCount: number }[]
  stores: AreaStoreRow[]
  trend: WeekTrend[]
  tcphBandPct: number
}

/** Giờ công theo tháng (kỳ lương 26 -> 25): lịch (sched.ScheduleRoster) và chấm công HR (sched.actual_attendance) */
export type WorkingTimeCells = {
  paidHours: number
  paidLeaveHours: number
  workHours: number
  otHours: number
  coveredDays: number
  /** giờ trả lương từng tuần của kỳ; null = tuần chưa có dữ liệu */
  weekPaidHours: (number | null)[]
}

export type WorkingTimeRow = {
  storeCode: string
  employeeId?: string | null
  employeeName?: string | null
  position?: string | null
  employmentType?: string | null
  laborGroup?: string | null
  homeStore?: string | null
  /** null = store chưa có lịch / chấm công trong kỳ */
  plan?: WorkingTimeCells | null
  actual?: WorkingTimeCells | null
}

export type WorkingTimeReport = {
  month: string
  periodStart: string
  periodEnd: string
  weeks: { start: string; end: string }[]
  rows: WorkingTimeRow[]
}

export type Run = {
  runId: number
  storeCode: string
  weekStart: string
  availabilityWeek?: string | null
  status: string
  assessment?: string | null
  message?: string | null
  requestedBy: string
  requestedAt: string
  startedAt?: string | null
  finishedAt?: string | null
  demandMethod?: string | null
}

/** target = xếp theo target (band CPCH, ít giờ công hơn); coverage = xếp đảm bảo đủ người mỗi slot */
export type PlanPriority = 'target' | 'coverage'
export type RunRequest = { storeCode: string; weekStart: string; availabilityWeek?: string | null; demandMethod?: 'cpch' | 'tcph'; priority?: PlanPriority; keepBoth?: boolean }

export type PriorityDay = { date: string; scheduledHours: number; underHours: number; overHours: number; cpch?: number | null }
export type PriorityVariant = {
  key: PlanPriority
  label: string
  scheduledHours: number
  demandHours: number
  weeklyCpch?: number | null
  cpchTarget?: number | null
  cpchBandMin?: number | null
  cpchBandMax?: number | null
  cpchInBand?: boolean | null
  coveragePct: number
  managerCoveragePct: number
  underHours: number
  overHours: number
  underPct?: number | null
  overPct?: number | null
  errors: number
  warnings: number
  statusLabel: string
  days: PriorityDay[]
  slots?: { date: string; start: number; need: number; staff: number; cups?: number | null; tc: number }[]
  shifts?: { date: string; start: string; end: string; group?: string | null }[]
}
export type PriorityCompare = { ok: boolean; message?: string | null; variants: PriorityVariant[] }
/** 2 bản lịch đang giữ của store-tuần: bản đang dùng (số liệu thật) + bản cất (snapshot) */
export type ScheduleVersions = {
  activeKey: PlanPriority
  active: PriorityVariant
  parked?: PriorityVariant | null
  parkedAt?: string | null
  parkedBy?: string | null
}

export type Params = Record<string, string | number | boolean | null | undefined>

export const qs = (p: Params = {}) => {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(p)) {
    if (v !== undefined && v !== null && v !== '' && v !== false) sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = res.statusText
    try {
      const b = await res.json()
      msg = typeof b.detail === 'string' ? b.detail : (b.message ?? JSON.stringify(b.detail ?? msg))
    } catch {
      /* not JSON */
    }
    throw new ApiError(msg, res.status)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export async function getJson<T>(path: string, params?: Params): Promise<T> {
  const url = `${SCHED_API_BASE}${path}${qs(params)}`
  return handle<T>(
    await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } }),
  )
}

export async function sendJson<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  return handle<T>(
    await fetch(`${SCHED_API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

export const fileUrl = (path: string, params?: Params) => `${SCHED_API_BASE}${path}${qs(params)}`