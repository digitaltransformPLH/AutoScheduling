// Roster tuần (bố cục kiểu "Lịch làm việc" Palexy): nhóm nhân viên, skill, màu ca, thời tiết, sự kiện, TCPH theo giờ.
import type { BoardEmployee, HourCoverage } from '../api/client'
import { isManagerPos, toMin } from './format'

export type GroupKey = 'manager' | 'ft' | 'pt' | 'nso' | 'support'

export const GROUPS: { key: GroupKey; label: string; hint: string }[] = [
  { key: 'manager', label: 'Manager', hint: 'Store Manager / Shift Supervisor' },
  { key: 'ft', label: 'FT', hint: 'Nhân viên toàn thời gian' },
  { key: 'pt', label: 'PT', hint: 'Nhân viên bán thời gian' },
  { key: 'nso', label: 'NSO', hint: 'Nhân viên của cửa hàng sắp mở, giờ công không tính cho store này' },
  { key: 'support', label: 'Hỗ trợ', hint: 'Nhân viên store khác đến hỗ trợ (giờ công tính cho store này)' },
]

/** Nhóm của nhân viên: người mượn từ store khác -> Support; NSO; quản lý; FT; PT. Training = nhân viên mới của store, nằm trong quản lý / FT / PT. */
export function groupOf(e: { position: string; employmentType: string; laborGroup: string; homeStore?: string | null }, store: string): GroupKey {
  if (e.homeStore && e.homeStore !== store) return 'support'
  if (/^NSO$/i.test(e.laborGroup)) return 'nso'
  // chức danh tiếng Việt: file chấm công HR của người không còn trong danh sách nhân viên
  if (isManagerPos(e.position) || /^(Quản lý|Giám sát)/i.test(e.position)) return 'manager'
  return e.employmentType === 'FT' ? 'ft' : 'pt'
}

export const STATIONS: { key: keyof BoardEmployee; label: string }[] = [
  { key: 'teaCoffee', label: 'Tea & Coffee' },
  { key: 'topping', label: 'Topping' },
  { key: 'bread', label: 'Bread' },
  { key: 'cashier', label: 'Cashier' },
  { key: 'lobby', label: 'Lobby' },
  { key: 'presenter', label: 'Presenter' },
]

/** Mức cao nhất trong 6 quầy (Proficiency Chart); null = chưa đánh giá quầy nào. */
export function topLevel(e?: BoardEmployee): number | null {
  if (!e) return null
  const lv = STATIONS.map((s) => e[s.key] as number | null | undefined).filter((v): v is number => typeof v === 'number')
  return lv.length ? Math.max(...lv) : null
}

/** Ca sáng / giữa / chiều theo giờ bắt đầu (màu chip). */
export function shiftTone(start?: string | null): 'am' | 'mid' | 'pm' {
  if (!start) return 'mid'
  const m = toMin(start)
  if (m < 10 * 60) return 'am'
  if (m < 14 * 60) return 'mid'
  return 'pm'
}

/** WMO code -> icon + nhãn tiếng Việt. */
export function weatherInfo(code?: number | null): { icon: string; label: string } | null {
  if (code === null || code === undefined) return null
  if (code === 0) return { icon: '☀️', label: 'Trời quang' }
  if (code <= 2) return { icon: '🌤️', label: 'Ít mây' }
  if (code === 3) return { icon: '☁️', label: 'Nhiều mây' }
  if (code === 45 || code === 48) return { icon: '🌫️', label: 'Sương mù' }
  if (code >= 51 && code <= 57) return { icon: '🌦️', label: 'Mưa phùn' }
  if (code >= 61 && code <= 67) return { icon: '🌧️', label: code >= 65 ? 'Mưa to' : 'Mưa' }
  if (code >= 80 && code <= 82) return { icon: '🌧️', label: code === 82 ? 'Mưa rào lớn' : 'Mưa rào' }
  if (code >= 95) return { icon: '⛈️', label: 'Dông' }
  return { icon: '☁️', label: 'Có mây' }
}

const EVENT_LABELS: Record<string, string> = {
  MEGA: 'Double day',
  VIETNAMESE_TEACHERS_DAY: 'Ngày Nhà giáo VN',
  VIETNAMESE_WOMENS_DAY: 'Ngày Phụ nữ VN',
  INTERNATIONAL_WOMENS_DAY: 'Quốc tế Phụ nữ',
  VALENTINE: 'Valentine',
  CHRISTMAS: 'Giáng sinh',
  CHRISTMAS_EVE: 'Đêm Giáng sinh',
  CHRISTMAS_DAY: 'Giáng sinh',
  NEW_YEAR_EVE: 'Giao thừa Dương lịch',
  NEW_YEAR: 'Tết Dương lịch',
  TET: 'Tết Nguyên đán',
}
const DAYTYPE_LABELS: Record<string, string> = { MEGA: 'Double day', SOCIAL: 'Ngày lễ xã hội', HOLIDAY: 'Ngày lễ', HOLIDAY_EVE: 'Trước ngày lễ', TET: 'Tết' }

/** Sự kiện của ngày (holiday / double day ...) từ forecast; null = ngày thường. */
export function eventLabel(dayType?: string | null, eventKey?: string | null): { label: string; tone: 'mega' | 'holiday' } | null {
  if (!dayType || dayType === 'NORMAL') return null
  const key = (eventKey ?? '').toUpperCase()
  const label = EVENT_LABELS[key] ?? (key && key !== dayType ? key.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())
    : DAYTYPE_LABELS[dayType] ?? dayType)
  return { label, tone: dayType === 'MEGA' ? 'mega' : 'holiday' }
}

type HeatTone = 'hot' | 'cold' | 'mgr' | ''

/** Số người cần trong 1 giờ, giống engine: làm tròn (TC ÷ TCPH target), tối thiểu 2 người (min_staff_per_slot). */
export function neededStaff(tc: number, tcphTarget: number | null | undefined, minStaff = 2) {
  if (!tcphTarget) return minStaff
  return Math.max(minStaff, Math.floor(tc / tcphTarget + 0.5))
}

/** Màu ô theo người xếp vs người cần: hot = thiếu người, cold = dư người, mgr = không có quản lý trực. */
export function staffTone(need: number, staff: number, managers: number): HeatTone {
  if (staff > 0 && managers <= 0) return 'mgr'
  if (staff < need) return 'hot'
  if (staff > need) return 'cold'
  return ''
}

/** % giờ dư / thiếu người: Σ max(0, xếp − cần) / Σ xếp và Σ max(0, cần − xếp) / Σ cần. */
/** With the 30-minute slots the gap is exact (an hour row only keeps the min staffed / max needed of its two slots, which
 *  shows a shortage the roster does not have). Hours = slot count x 0.5. */
export function staffingGap(hourly: HourCoverage[], slots?: { scheduledStaff: number; neededStaff: number }[]) {
  const rows: { scheduledStaff: number; neededStaff: number }[] = slots?.length ? slots : hourly
  const unit = slots?.length ? 0.5 : 1
  let over = 0
  let under = 0
  let sched = 0
  let need = 0
  for (const h of rows) {
    sched += h.scheduledStaff
    need += h.neededStaff
    over += Math.max(0, h.scheduledStaff - h.neededStaff)
    under += Math.max(0, h.neededStaff - h.scheduledStaff)
  }
  return { overPct: sched ? over / sched : null, underPct: need ? under / need : null, overHours: over * unit, underHours: under * unit }
}

/** Giới hạn giờ của engine (auto_scheduling Config: ft_shift_hours, ft_max_weekly_hours, pt_min/max_hours). */
export const HOUR_LIMITS = {
  FT: { perDay: 8, perWeek: 48, note: 'ca 8h, tối đa 48h / 6 ngày mỗi tuần, 1 ngày OFF' },
  PT: { perDay: 8, perWeek: null as number | null, note: 'ca 4–8h' },
}

/** "2026-10-26" -> "26/10" */
export const dm = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '')

/** Giờ giữa 2 mốc HH:mm (qua đêm thì + 24h). */
export function spanHours(start?: string | null, end?: string | null) {
  if (!start || !end) return 0
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  let m = eh * 60 + em - (sh * 60 + sm)
  if (m <= 0) m += 24 * 60
  return m / 60
}

export const pctChange =(cur?: number | null, prev?: number | null) =>
  cur === null || cur === undefined || !prev ? null : (cur - prev) / prev
