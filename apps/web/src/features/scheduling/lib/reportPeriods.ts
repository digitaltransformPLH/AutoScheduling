// Shared by "Báo cáo" (store) and "Báo cáo khu vực": payroll period pickers and small texts.
import { addDays, fmt } from './format'
import { type Agg, payrollPeriod } from './report'

export type T = (vi: string, p?: Record<string, string | number>) => string

export const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const signed = (v: number | null, d = 1, unit = '') => (v === null ? '—' : `${v > 0 ? '+' : ''}${fmt(v, d)}${unit}`)

/** Target hours = range CPCH 10 .. CPCH 8 of the period's cups. */
export const targetText = (a: Agg) => (a.targetMin === null || a.targetMax === null ? '—' : `${fmt(a.targetMin, 0)}–${fmt(a.targetMax, 0)}h`)

/** Monday of a week whose Thursday falls in the payroll period ending `end` (payrollPeriod() reads the Thursday). */
export const periodWeek = (end: string) => {
  const x = addDays(end, -3)
  return addDays(x, -((new Date(`${x}T00:00:00Z`).getUTCDay() + 6) % 7))
}

/** Payroll periods (26 -> 25) for the filter: the selected week's period and the 23 before it, newest first. */
export function periodOptions(week: string) {
  const cur = payrollPeriod(week)
  return Array.from({ length: 24 }, (_, i) => {
    const endD = new Date(Date.UTC(cur.year, cur.month - 1 - i, 25))
    const end = endD.toISOString().slice(0, 10)
    const start = addDays(new Date(Date.UTC(endD.getUTCFullYear(), endD.getUTCMonth() - 1, 26)).toISOString().slice(0, 10), 0)
    return { value: end.slice(0, 7), start, end, month: endD.getUTCMonth() + 1, year: endD.getUTCFullYear() }
  })
}
