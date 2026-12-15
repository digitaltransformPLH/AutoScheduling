// Hour x day comparison of two schedule versions (same layout idea as "TC · Cup · giờ công · CPCH theo giờ"):
// per day, for each version: Xếp/Cần (people staffed / needed) and CPCH (cups ÷ worked regular hours).
import { useMemo } from 'react'
import { addDays, ddmm, fmt, toMin } from '../lib/format'
import { useI18n } from '../../../shared/i18n/I18nContext'
import type { PriorityVariant } from '../api/client'

type Cell = { staff: number; need: number; cups: number | null; wh: number }

const hourLabel = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:00`

function grid(v: PriorityVariant) {
  const cells = new Map<string, Cell>()
  const get = (k: string) => {
    let c = cells.get(k)
    if (!c) { c = { staff: 0, need: 0, cups: 0, wh: 0 }; cells.set(k, c) }
    return c
  }
  for (const s of v.slots ?? []) {
    const c = get(`${s.date}|${Math.floor(s.start / 60) * 60}`)
    c.staff = Math.max(c.staff, s.staff)
    c.need = Math.max(c.need, s.need)
    c.cups = s.cups == null || c.cups === null ? null : c.cups + s.cups
  }
  for (const r of v.shifts ?? []) {
    if (r.group === 'NSO' || r.group === 'Training') continue
    const s0 = toMin(r.start)
    let e0 = toMin(r.end)
    if (e0 <= s0) e0 += 24 * 60
    for (let w = Math.floor(s0 / 60) * 60; w < e0; w += 60) {
      const mins = Math.min(e0, w + 60) - Math.max(s0, w)
      if (mins > 0) get(`${w >= 1440 ? addDays(r.date, Math.floor(w / 1440)) : r.date}|${w % 1440}`).wh += mins / 60
    }
  }
  return cells
}

export function PriorityHourlyCompare({ a, b, dates, weekdays }: { a: PriorityVariant; b: PriorityVariant; dates: string[]; weekdays: Record<string, string> }) {
  const { t } = useI18n()
  const { ga, gb, hours } = useMemo(() => {
    const ga = grid(a)
    const gb = grid(b)
    const hours = [...new Set([...ga.keys(), ...gb.keys()].map((k) => Number(k.split('|')[1])))].sort((x, y) => x - y)
    return { ga, gb, hours }
  }, [a, b])
  if (!a.slots?.length || !b.slots?.length) return null

  const one = (g: Map<string, Cell>, ds: string[], h: number | null) => {
    let staff = 0, need = 0, wh = 0
    let cups: number | null = 0
    let open = false
    for (const d of ds) {
      for (const hh of h === null ? hours : [h]) {
        const c = g.get(`${d}|${hh}`)
        if (!c) continue
        if (c.need || c.staff) open = true
        staff = h === null ? staff + c.staff : Math.max(staff, c.staff)
        need = h === null ? need + c.need : Math.max(need, c.need)
        wh += c.wh
        cups = c.cups == null || cups === null ? null : cups + c.cups
      }
    }
    return { staff, need, wh, cpch: wh > 0 && cups != null ? cups / wh : null, open }
  }
  const pair = (key: string, g: Map<string, Cell>, ds: string[], h: number | null) => {
    const x = one(g, ds, h)
    const tone = ds.length > 1 || h === null ? '' : x.staff < x.need ? 'short' : x.staff > x.need ? 'over' : ''
    return [
      <td key={`${key}n`} className={`pch-n ${tone}`}>{ds.length > 1 || h === null ? (x.wh ? `${fmt(x.wh, 0)}h` : '—') : x.open ? `${x.staff}/${x.need}` : '—'}</td>,
      <td key={`${key}c`}>{x.cpch == null ? '—' : fmt(x.cpch, 2)}</td>,
    ]
  }
  const cols = [...dates.map((d) => ({ key: d, ds: [d], head: `${t(weekdays[d] ?? '')} ${ddmm(d)}` })), { key: 'w', ds: dates, head: t('Cả tuần') }]

  return (
    <>
      <div className="pc-days-title">{t('Theo giờ (Xếp/Cần · CPCH)')}</div>
      <div className="pch-scroll">
        <table className="pch">
          <thead>
            <tr>
              <th rowSpan={3}>{t('Giờ')}</th>
              {cols.map((c) => <th key={c.key} colSpan={4} className="pch-day">{c.head}</th>)}
            </tr>
            <tr>
              {cols.map((c) => [
                <th key={`${c.key}a`} colSpan={2} className="pch-va">{t('Target')}</th>,
                <th key={`${c.key}b`} colSpan={2} className="pch-vb">{t('Đủ người')}</th>,
              ])}
            </tr>
            <tr>
              {cols.map((c) => ['a', 'b'].map((v) => [
                <th key={`${c.key}${v}n`}>{c.key === 'w' ? 'WH' : t('Xếp/Cần')}</th>,
                <th key={`${c.key}${v}c`}>CPCH</th>,
              ]))}
            </tr>
          </thead>
          <tbody>
            {hours.map((h) => (
              <tr key={h}>
                <th>{hourLabel(h)}</th>
                {cols.map((c) => [...pair(`${c.key}a`, ga, c.ds, h), ...pair(`${c.key}b`, gb, c.ds, h)])}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{t('Tổng')}</th>
              {cols.map((c) => [...pair(`${c.key}a`, ga, c.ds, null), ...pair(`${c.key}b`, gb, c.ds, null)])}
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  )
}
