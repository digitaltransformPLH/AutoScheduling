// Trang "Báo cáo": group the daily facts of a store (GET /report) into weeks (CW / W+1 / W+2), payroll periods
// (MTW, 26 -> 25) and the payroll year (YTW). Past days use actual sales / TC / cups, the rest the forecast;
// hours use chấm công when it exists, else the stored schedule; labor cost = SAP 641170* of closed months (spread over the
// days by hours, as FIN), else rate x chấm công hours, else the schedule estimate (decisions 18-Dec-2026).
// Target = CPCH 8-10 for every store, not the ISB target: target hours = cups / 10 .. cups / 8 and only hours outside
// that range are a gap [DECISION 18-Dec-2026, Thanh; the engine still sizes each slot on the ISB target].
import type { StoreReportDay } from '../api/client'
import { addDays } from './format'

/** CPCH range kept by the engine for every store (Config.cpch_min / cpch_max). */
export const CPCH_MIN = 8
export const CPCH_MAX = 10

export type HoursSource = 'attendance' | 'schedule' | 'mixed' | null

export type Agg = {
  days: number
  /** days that COL % is computed on (have both cost and sales) */
  costDays: number
  /** days with sales (actual or forecast); costDays split by source: SAP closed month / rate x chấm công / schedule */
  salesDays: number
  /** days with sales above 0: ADS = sales / sellDays */
  sellDays: number
  sapDays: number
  estAttDays: number
  estSchDays: number
  /** days with actual sales data / with forecast / with any hours */
  actualDays: number
  forecastDays: number
  hourDays: number
  tc: number | null
  cups: number | null
  sales: number | null
  /** forecast only (whole period, for "thực tế / dự báo") */
  forecastTc: number | null
  forecastCups: number | null
  forecastSales: number | null
  /** actual only (days that already have sales data) */
  actTc: number | null
  actCups: number | null
  actSales: number | null
  /** labor hours: Regular hours of the schedule (as the CPCH card), all worked hours of chấm công */
  hours: number | null
  source: HoursSource
  /** target hours range: cups / CPCH_MAX .. cups / CPCH_MIN */
  targetMin: number | null
  targetMax: number | null
  /** hours / cups of the days that have both (CPCH, gap to the target range) */
  cpchHours: number | null
  hourCups: number | null
  /** labor cost and the sales of the days that have a cost (COL %) */
  cost: number | null
  costSales: number | null
}

const add = (a: number | null, b: number | null | undefined) => (b === null || b === undefined ? a : (a ?? 0) + b)
/** The API omits null fields (WhenWritingNull): read every number as number | null. */
const v = (x: number | null | undefined) => (x === undefined ? null : x)

/** How a day counts: mix = actual when the day has it, else forecast; forecast = the plan only (forecast + schedule hours /
 *  cost); actual = only the days that already have actual sales (chấm công hours when there, else schedule). */
export type AggMode = 'mix' | 'forecast' | 'actual'

/** Sum the days in [from, to] (ISO, inclusive). */
export function aggregate(days: StoreReportDay[], from: string, to: string, mode: AggMode = 'mix'): Agg {
  const r: Agg = {
    days: 0, costDays: 0, salesDays: 0, sellDays: 0, sapDays: 0, estAttDays: 0, estSchDays: 0, actualDays: 0, forecastDays: 0, hourDays: 0, tc: null, cups: null, sales: null,
    forecastTc: null, forecastCups: null, forecastSales: null, actTc: null, actCups: null, actSales: null, hours: null, source: null, targetMin: null,
    targetMax: null, cpchHours: null, hourCups: null, cost: null, costSales: null,
  }
  let att = 0
  let sch = 0
  for (const raw of days) {
    if (raw.date < from || raw.date > to) continue
    const d = {
      actualTc: v(raw.actualTc), actualCups: v(raw.actualCups), actualSales: v(raw.actualSales),
      forecastTc: v(raw.forecastTc), forecastCups: v(raw.forecastCups), forecastSales: v(raw.forecastSales),
      scheduleRegularHours: v(raw.scheduleRegularHours), scheduleCost: v(raw.scheduleCost),
      attendanceHours: v(raw.attendanceHours), attendanceCost: v(raw.attendanceCost), sapCost: v(raw.sapCost),
    }
    const hasActual = d.actualTc !== null
    if (mode === 'actual' && !hasActual) continue
    if (mode === 'forecast') {                       // the plan: ignore what already happened
      d.actualTc = null; d.actualCups = null; d.actualSales = null
      d.attendanceHours = null; d.attendanceCost = null; d.sapCost = null
    }
    r.days++
    const actual = d.actualTc !== null
    if (actual) r.actualDays++
    if (d.forecastTc !== null) r.forecastDays++
    r.tc = add(r.tc, actual ? d.actualTc : d.forecastTc)
    const cups = actual ? d.actualCups : d.forecastCups
    r.cups = add(r.cups, cups)
    const sales = actual ? d.actualSales : d.forecastSales
    r.sales = add(r.sales, sales)
    if (sales !== null) r.salesDays++
    if (sales !== null && sales > 0) r.sellDays++
    r.forecastTc = add(r.forecastTc, d.forecastTc)
    r.forecastCups = add(r.forecastCups, d.forecastCups)
    r.forecastSales = add(r.forecastSales, d.forecastSales)
    if (actual) {
      r.actTc = add(r.actTc, d.actualTc)
      r.actCups = add(r.actCups, d.actualCups)
      r.actSales = add(r.actSales, d.actualSales)
    }
    if (cups !== null) {
      r.targetMin = add(r.targetMin, cups / CPCH_MAX)
      r.targetMax = add(r.targetMax, cups / CPCH_MIN)
    }
    const cost = d.sapCost ?? d.attendanceCost ?? d.scheduleCost
    if (cost !== null && sales !== null) {
      r.cost = add(r.cost, cost)
      r.costSales = add(r.costSales, sales)
      r.costDays++
      if (d.sapCost !== null) r.sapDays++
      else if (d.attendanceCost !== null) r.estAttDays++
      else r.estSchDays++
    }
    const fromAtt = d.attendanceHours !== null
    const hours = fromAtt ? d.attendanceHours : d.scheduleRegularHours
    if (hours === null) continue
    if (fromAtt) att++
    else sch++
    r.hours = add(r.hours, hours)
    if (cups === null) continue
    r.cpchHours = add(r.cpchHours, hours)
    r.hourCups = add(r.hourCups, cups)
  }
  r.hourDays = att + sch
  r.source = att && sch ? 'mixed' : att ? 'attendance' : sch ? 'schedule' : null
  return r
}

/** ADS (average daily sales, excl. VAT) = sales / days with sales; for several stores the days are store-days, so it stays the
 *  average of one store on one day [23-Dec-2026, Thanh]. adsForecast = forecast of the same days (mode 'actual'). */
export const ads = (a: Agg) => (a.sales !== null && a.sellDays ? a.sales / a.sellDays : null)
export const adsForecast = (a: Agg) => (a.forecastSales !== null && a.sellDays ? a.forecastSales / a.sellDays : null)
export const cpch = (a: Agg) => (a.hourCups !== null && a.cpchHours ? a.hourCups / a.cpchHours : null)
export const colPct = (a: Agg) => (a.cost !== null && a.costSales ? (100 * a.cost) / a.costSales : null)
/** COL % to show for a period: null when less than half of its days have a cost (5 SAP days of November are not the COL of
 *  the period 26/11 - 25/12) [23-Dec-2026, Thanh]. */
export const colShown = (a: Agg) => (a.costDays * 2 >= a.salesDays ? colPct(a) : null)
/** Target hours range of the days that have hours and cups (CPCH 10 .. CPCH 8). */
export const hourRange = (a: Agg) =>
  a.hourCups !== null && a.cpchHours ? { min: a.hourCups / CPCH_MAX, max: a.hourCups / CPCH_MIN } : null
/** Hours above the range (+, CPCH < 8) / below it (-, CPCH > 10), 0 inside; on the days that have hours and cups. */
export const overHours = (a: Agg) => {
  const g = hourRange(a)
  if (!g || a.cpchHours === null) return null
  return a.cpchHours > g.max ? a.cpchHours - g.max : a.cpchHours < g.min ? a.cpchHours - g.min : 0
}
/** Gap in % of the bound that was crossed. */
export const overPct = (a: Agg) => {
  const o = overHours(a)
  const g = hourRange(a)
  if (o === null || !g) return null
  return o > 0 ? (100 * o) / g.max : o < 0 ? (100 * o) / g.min : 0
}
export const pctChange = (a: number | null, b: number | null) => (a !== null && b ? (100 * (a - b)) / b : null)

/** Payroll period 26 -> 25 holding the date's week Thursday; month = the month the period ends in. */
export function payrollPeriod(weekStart: string) {
  const thu = addDays(weekStart, 3)
  const [y, m, d] = thu.split('-').map(Number)
  const startMonth = d >= 26 ? new Date(Date.UTC(y, m - 1, 26)) : new Date(Date.UTC(y, m - 2, 26))
  const start = startMonth.toISOString().slice(0, 10)
  const end = addDays(new Date(Date.UTC(startMonth.getUTCFullYear(), startMonth.getUTCMonth() + 1, 26)).toISOString().slice(0, 10), -1)
  return { start, end, month: Number(end.slice(5, 7)), year: Number(end.slice(0, 4)) }
}

/** Payroll periods of the payroll year (tháng 1 = 26/12 -> 25/01) up to and including the given one. */
export function payrollMonthsUpTo(weekStart: string) {
  const cur = payrollPeriod(weekStart)
  const out: { start: string; end: string; month: number }[] = []
  for (let m = 1; m <= cur.month; m++) {
    const start = new Date(Date.UTC(cur.year, m - 2, 26)).toISOString().slice(0, 10)
    const end = addDays(new Date(Date.UTC(cur.year, m - 1, 26)).toISOString().slice(0, 10), -1)
    out.push({ start, end, month: m })
  }
  return out
}

/** Weeks (Mon -> Sun) touching [start, end], clipped to it. */
export function weeksIn(start: string, end: string) {
  const out: { start: string; end: string; monday: string }[] = []
  const dow = (new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7
  for (let mon = addDays(start, -dow); mon <= end; mon = addDays(mon, 7)) {
    const s = mon < start ? start : mon
    const e = addDays(mon, 6) > end ? end : addDays(mon, 6)
    out.push({ start: s, end: e, monday: mon })
  }
  return out
}
