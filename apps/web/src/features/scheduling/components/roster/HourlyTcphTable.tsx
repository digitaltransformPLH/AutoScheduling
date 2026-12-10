// Hour x day table (like Palexy "Fcst / Act"): TC, giờ công, TCPH; colour = people scheduled vs needed (engine coverage).
// Giờ công = minutes actually worked inside the hour by Regular staff (from the saved roster: a 07:30 start counts 0,5h
// in the 7h row, before-open / after-close hours get their own rows), so a day's total = the roster's TCPH hours
// (DaySummary.regularHours). NSO / Training hours are outside TCPH and only shown in the tooltip.
import { Button, Segmented, Tooltip } from 'antd'
import { useMemo, useState, type ReactNode } from 'react'
import type { BoardDay, DaySummary, HourCoverage, RosterDay, ScheduleWeek, SlotCoverage } from '../../api/client'
import { addDays, ddmm, fmt, toMin } from '../../lib/format'
import { neededStaff, staffTone } from '../../lib/rosterBoard'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Cov = { forecastTc: number; neededStaff: number; scheduledStaff: number; managersOnDuty: number; skillNote?: string | null }

type Props = {
  week: ScheduleWeek
  dates: string[]
  weekdays: Record<string, string>
  hourly: HourCoverage[]
  slotRows?: SlotCoverage[]
  /** saved roster (not drafts): same data as the hourly coverage */
  roster: RosterDay[]
  actualHourly: { workDate: string; hour: number; tc: number }[]
  daySummary: Record<string, DaySummary>
  board: Record<string, BoardDay>
  today: string
}

export function HourlyTcphTable({ week, dates, weekdays, hourly, slotRows = [], roster, actualHourly, daySummary, board, today }: Props) {
  const { t } = useI18n()
  const hasActual = actualHourly.length > 0
  const [basis, setBasis] = useState<'fc' | 'act'>('fc')
  const [halfHour, setHalfHour] = useState(false)
  // 30-minute view keeps the same matrix (rows = 30-min windows); actual TC only exists per hour, so it stays on the forecast
  const isCpch = week.demandMethod === 'cpch'
  const N = isCpch ? 5 : 4
  const useAct = basis === 'act' && hasActual && !halfHour && !isCpch
  const step = halfHour ? 30 : 60
  // CPCH colours: over target = one person makes more cups = understaffed (red); under = overstaffed (green-blue).
  // The week band (target ± band) is the neutral zone, so only real gaps are coloured.
  const cpchTarget = week.cpchTarget ?? null
  const cpchLo = week.cpchMin ?? cpchTarget
  const cpchHi = week.cpchMax ?? cpchTarget

  const { slots, cell } = useMemo(() => {
    // coverage per window start minute
    const cov = new Map<string, Cov>()
    if (halfHour) {
      for (const s of slotRows) {
        cov.set(`${s.workDate}|${s.slotStartMin}`, {
          forecastTc: s.forecastTc, neededStaff: s.neededStaff, scheduledStaff: s.scheduledStaff,
          managersOnDuty: s.managersOnDuty, skillNote: null,
        })
      }
    } else {
      // CPCH view: "xếp" = the most people on the floor in any slot of the hour (the stored hour value is the minimum)
      const peak = new Map<string, number>()
      for (const s of slotRows) {
        const k = `${s.workDate}|${Math.floor(s.slotStartMin / 60) * 60}`
        peak.set(k, Math.max(peak.get(k) ?? 0, s.scheduledStaff))
      }
      for (const h of hourly) {
        const k = `${h.workDate}|${h.slot * 60}`
        cov.set(k, isCpch && peak.has(k) ? { ...h, scheduledStaff: peak.get(k)! } : h)
      }
    }
    const act = new Map(actualHourly.map((a) => [`${a.workDate}|${a.hour * 60}`, a.tc]))
    // forecast cups per window (the hour = sum of its 30-min slots); null when a slot has no cup per TC
    const cups = new Map<string, number | null>()
    for (const s of slotRows) {
      const k = `${s.workDate}|${Math.floor(s.slotStartMin / step) * step}`
      const prev = cups.get(k)
      if (s.forecastCups == null || prev === null) cups.set(k, null)
      else cups.set(k, (prev ?? 0) + s.forecastCups)
    }
    // worked hours per date|window from the roster (overnight shifts: windows after 24:00 go to the next date)
    const worked = new Map<string, { reg: number; nso: number; n: number }>()
    for (const r of roster) {
      if (r.dayType !== 'Làm' || !r.startTime || !r.endTime) continue
      const s0 = toMin(r.startTime)
      let e0 = toMin(r.endTime)
      if (e0 <= s0) e0 += 24 * 60
      const nso = r.laborGroup === 'NSO' || r.laborGroup === 'Training'
      for (let w = Math.floor(s0 / step) * step; w < e0; w += step) {
        const mins = Math.min(e0, w + step) - Math.max(s0, w)
        if (mins <= 0) continue
        const k = `${w >= 1440 ? addDays(r.workDate, Math.floor(w / 1440)) : r.workDate}|${w % 1440}`
        const v = worked.get(k) ?? { reg: 0, nso: 0, n: 0 }
        if (nso) v.nso += mins / 60
        else { v.reg += mins / 60; v.n += 1 }
        worked.set(k, v)
      }
    }
    const slots = [...new Set([...[...cov.keys()].map((k) => Number(k.split('|')[1])), ...[...worked.keys()].map((k) => Number(k.split('|')[1]))])]
      .sort((a, b) => a - b)
    // the store's minimum people per hour (engine min_staff_per_slot) = smallest need the engine produced
    const minStaff = hourly.length ? Math.min(...hourly.map((h) => h.neededStaff)) : 2
    const cell = (d: string, s: number) => {
      const h = cov.get(`${d}|${s}`)
      const staff = h?.scheduledStaff ?? 0
      const w = worked.get(`${d}|${s}`)
      const headcount = h ? staff : (w?.n ?? 0)
      const hours = w?.reg ?? 0
      const nsoHours = w?.nso ?? 0
      const tc = useAct ? (act.get(`${d}|${s}`) ?? 0) : (h?.forecastTc ?? 0)
      // need: the engine's number for the forecast; same rule (round(TC / target), >= min) for actual bills
      const need = !h ? 0 : useAct ? neededStaff(tc, week.tcphTarget, minStaff) : h.neededStaff
      const cup = cups.get(`${d}|${s}`) ?? null
      const cpch = hours && cup != null ? cup / hours : null
      let tone = h ? staffTone(need, staff, h.managersOnDuty) : ''
      if (isCpch) {
        tone = ''                                         // CPCH view: no staffing colours [10-Dec-2026]
      }
      const status = tone === 'mgr' ? 'Thiếu quản lý' : tone === 'hot' ? 'Thiếu người' : tone === 'cold' ? 'Dư người' : 'Đủ người'
      return { h, staff, headcount, hours, nsoHours, tc, cup, need, tone, status, tcph: hours ? tc / hours : null, cpch }
    }
    return { slots, cell }
  }, [hourly, slotRows, halfHour, step, roster, actualHourly, useAct, week.tcphTarget, isCpch, cpchLo, cpchHi])

  const isReg = (r: RosterDay) => r.dayType === 'Làm' && !!r.startTime && r.laborGroup !== 'NSO' && r.laborGroup !== 'Training'
  const headOfDay = (d: string) => new Set(roster.filter((r) => r.workDate === d && isReg(r)).map((r) => r.employeeId)).size
  const headOfWeek = new Set(roster.filter(isReg).map((r) => r.employeeId)).size
  const totals = (d: string) => {
    let tc = 0
    let hours = 0
    let cup: number | null = 0
    for (const s of slots) {
      const c = cell(d, s)
      tc += c.tc
      hours += c.hours
      if (c.h) cup = c.cup == null || cup === null ? null : cup + c.cup
    }
    return { tc, hours, cup, head: headOfDay(d), tcph: hours ? tc / hours : null, cpch: hours && cup != null ? cup / hours : null }
  }
  // whole week: one hour row over the 7 days, and the week total (= roster TCPH hours of the week)
  const weekRow = (s: number) => {
    let tc = 0
    let hours = 0
    let head = 0
    let cup: number | null = 0
    for (const d of dates) {
      const c = cell(d, s)
      tc += c.tc
      hours += c.hours
      head += c.headcount
      if (c.h) cup = c.cup == null || cup === null ? null : cup + c.cup
    }
    // headcount of the week row = average people per day in that window
    return { tc, hours, cup, head: dates.length ? head / dates.length : 0, tcph: hours ? tc / hours : null,
      cpch: hours && cup != null ? cup / hours : null, open: dates.some((d) => cell(d, s).h) }
  }
  const weekTotal = dates.reduce((a, d) => {
    const x = totals(d)
    return { tc: a.tc + x.tc, hours: a.hours + x.hours, cup: a.cup == null || x.cup == null ? null : a.cup + x.cup }
  }, { tc: 0, hours: 0, cup: 0 as number | null })
  // the spans of one cell: TC | Cup | WH | HC | CPCH (CPCH schedule) or TC | WH | HC | TCPH
  const metric = (tc: string, cup: string, wh: string, hc: ReactNode, ratio: string): ReactNode[] =>
    isCpch ? [tc, cup, wh, hc, ratio] : [tc, wh, hc, ratio]
  const dash = (v: number | null | undefined, d = 0) => (v == null ? '—' : fmt(v, d))
  const weekFc = dates.reduce((a, d) => a + (daySummary[d]?.forecastTc ?? 0), 0)
  const actDays = dates.filter((d) => board[d]?.actualTc !== null && board[d]?.actualTc !== undefined)
  const weekAct = actDays.length ? actDays.reduce((a, d) => a + (board[d]?.actualTc ?? 0), 0) : null

  return (
    <div className="card rb-hourly">
      <div className="card-head">
        <div>
          <div className="card-title">{isCpch ? t('TC · Cup · giờ công · CPCH theo giờ') : t('TC · giờ công · TCPH theo giờ')}</div>
          <div className="card-sub">
            {isCpch ? t('Cup = số ly dự báo (TC × cup per TC) · WH = giờ làm thực tế trong khung giờ (không gồm NSO Training) · HC = số người xếp · CPCH = Cup ÷ WH',
              {}) : t('Giờ công = giờ làm thực tế trong khung giờ (ca bắt đầu :30 tính 0,5h, gồm trước mở / sau đóng cửa, không gồm NSO Training) · tổng ngày = giờ công TCPH của roster · màu = người xếp so với người cần (cần = TC ÷ TCPH target {v}, làm tròn, tối thiểu 2)', { v: fmt(week.tcphTarget, 2) })}
          </div>
        </div>
        <div className="legend">
          {!isCpch && <span><i style={{ background: 'var(--tint-pink)' }} />{t('Thiếu người')}</span>}
          {!isCpch && <span><i style={{ background: '#DDE9F0' }} />{t('Dư người')}</span>}
          {!isCpch && <span><i style={{ background: 'var(--rust)' }} />{t('Không có quản lý')}</span>}
          <Tooltip title={slotRows.length ? '' : t('Lịch này chưa có số liệu 30 phút')}>
            <Button size="small" disabled={!slotRows.length} onClick={() => setHalfHour((v) => !v)}>
              {halfHour ? t('Xem theo giờ') : t('Xem 30 phút')}
            </Button>
          </Tooltip>
          {!isCpch && <Tooltip title={hasActual ? '' : t('Chưa có TC thực tế cho tuần này')}>
            <Segmented size="small" value={useAct ? 'act' : 'fc'} onChange={(v) => setBasis(v as 'fc' | 'act')}
              options={[{ label: t('TC dự báo'), value: 'fc' }, { label: t('TC thực tế'), value: 'act', disabled: !hasActual }]} />
          </Tooltip>}
        </div>
      </div>
      <div className="rb-hourly-scroll">
        <table className={`rb-htable cols${N}`}>
          <thead>
            <tr>
              <th rowSpan={2} className="rb-hcorner">{t('Giờ')}</th>
              {dates.map((d) => (
                <th key={d} colSpan={N} className={`rb-hday ${d === today ? 'today' : ''}`}>
                  {t(weekdays[d])}, {ddmm(d)}
                  <small>
                    {fmt(daySummary[d]?.forecastTc)} / {board[d]?.actualTc === null || board[d]?.actualTc === undefined ? '—' : fmt(board[d]?.actualTc)}
                  </small>
                </th>
              ))}
              <th colSpan={N} className="rb-hday rb-hweek">
                {t('Cả tuần')}
                <small>{fmt(weekFc)} / {weekAct === null ? '—' : fmt(weekAct)}</small>
              </th>
            </tr>
            <tr>
              {[...dates, 'week'].map((d) => (
                <th key={d} colSpan={N} className={`rb-hsub-wrap ${d === 'week' ? 'rb-hweek' : ''}`}>
                  {(isCpch ? ['TC', 'Cup', 'WH', t('Xếp/Cần'), 'CPCH'] : ['TC', t('Giờ công'), t('Headcount'), 'TCPH']).map((x) => <span key={x}>{x}</span>)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slots.map((s) => (
              <tr key={s}>
                <th className="rb-hslot">{String(Math.floor(s / 60)).padStart(2, '0')}:{String(s % 60).padStart(2, '0')}</th>
                {dates.map((d) => {
                  const c = cell(d, s)
                  if (!c.h) {
                    // before open / after close (or closed day): only worked hours, no TC / need
                    if (!c.hours && !c.nsoHours) return <td key={d} colSpan={N} className="rb-hclosed" />
                    const tipOut = `${t(weekdays[d])} ${ddmm(d)} ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')} · ${t('ngoài giờ mở cửa')} · `
                      + `${t('giờ công {h}h', { h: fmt(c.hours, 1) })}${c.nsoHours ? ` · ${t('+ {h}h NSO Training (ngoài TCPH)', { h: fmt(c.nsoHours, 1) })}` : ''}`
                    return (
                      <Tooltip key={d} title={tipOut}>
                        <td className="rb-h3 rb-hout" colSpan={N}>
                          {metric('—', '—', fmtHours(c.hours), String(c.headcount || '—'), '—').map((x, i) => <span key={i}>{x}</span>)}
                        </td>
                      </Tooltip>
                    )
                  }
                  const tip = `${t(weekdays[d])} ${ddmm(d)} ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')} · ${t('cần {n}', { n: c.need })}`
                    + `${useAct ? ` ${t('(theo TC thực tế)')}` : ''}, `
                    + `${t('xếp {n}', { n: c.staff })} · ${t(c.status)} · ${t('giờ công {h}h', { h: fmt(c.hours, 1) })}`
                    + `${c.nsoHours ? ` · ${t('+ {h}h NSO Training (ngoài TCPH)', { h: fmt(c.nsoHours, 1) })}` : ''}`
                    + `${c.h.skillNote ? ` · ${c.h.skillNote}` : ''}`
                    + `${isCpch && c.cpch != null && cpchTarget != null ? ` · CPCH ${fmt(c.cpch, 2)} / target ${fmt(cpchTarget, 2)}` : ''}`
                  if (isCpch) {
                    // CPCH view: no hover text; HC = scheduled / needed, red when short, blue when over
                    const hcTone = c.staff < c.need ? 'hc-short' : c.staff > c.need ? 'hc-over' : ''
                    const hc = <b className={hcTone}>{c.staff}/{c.need}</b>
                    return (
                      <td key={d} className="rb-h3" colSpan={N}>
                        {metric(fmt(c.tc), dash(c.cup), fmtHours(c.hours), hc, dash(c.cpch, 2)).map((x, i) => <span key={i}>{x}</span>)}
                      </td>
                    )
                  }
                  return (
                    <Tooltip key={d} title={tip}>
                      <td className={`rb-h3 ${c.tone}`} colSpan={N}>
                        {metric(fmt(c.tc), dash(c.cup), fmtHours(c.hours), String(c.headcount), dash(c.tcph, 2)).map((x, i) => <span key={i}>{x}</span>)}
                      </td>
                    </Tooltip>
                  )
                })}
                {(() => {
                  const x = weekRow(s)
                  return (
                    <td className="rb-h3 rb-hweek" colSpan={N}>
                      {metric(x.open ? fmt(x.tc) : '—', x.open ? dash(x.cup) : '—', fmtHours(x.hours), x.head ? fmt(x.head, 1) : '—',
                        x.open ? dash(isCpch ? x.cpch : x.tcph, 2) : '—').map((v, i) => <span key={i}>{v}</span>)}
                    </td>
                  )
                })()}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th className="rb-hslot">{t('Tổng')}</th>
              {dates.map((d) => {
                const t = totals(d)
                return (
                  <td key={d} colSpan={N} className="rb-h3">
                    {metric(fmt(t.tc), dash(t.cup), fmtHours(t.hours), String(t.head), dash(isCpch ? t.cpch : t.tcph, 2)).map((v, i) => <span key={i}>{v}</span>)}
                  </td>
                )
              })}
              <td colSpan={N} className="rb-h3 rb-hweek">
                {metric(fmt(weekTotal.tc), dash(weekTotal.cup), fmtHours(weekTotal.hours), String(headOfWeek),
                  weekTotal.hours ? dash(isCpch ? (weekTotal.cup == null ? null : weekTotal.cup / weekTotal.hours) : weekTotal.tc / weekTotal.hours, 2) : '—').map((v, i) => <span key={i}>{v}</span>)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

/** 4 -> "4", 3.5 -> "3,5", 0 -> "0" */
const fmtHours = (h: number) => fmt(h, Number.isInteger(Math.round(h * 10) / 10) ? 0 : 1)
