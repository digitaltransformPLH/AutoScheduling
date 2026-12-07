// Hour x day table (like Palexy "Fcst / Act"): TC, giờ công, TCPH; colour = people scheduled vs needed (engine coverage).
// Giờ công = minutes actually worked inside the hour by Regular staff (from the saved roster: a 07:30 start counts 0,5h
// in the 7h row, before-open / after-close hours get their own rows), so a day's total = the roster's TCPH hours
// (DaySummary.regularHours). NSO / Training hours are outside TCPH and only shown in the tooltip.
import { Segmented, Tooltip } from 'antd'
import { useMemo, useState } from 'react'
import type { BoardDay, DaySummary, HourCoverage, RosterDay, ScheduleWeek } from '../../api/client'
import { addDays, ddmm, fmt, toMin } from '../../lib/format'
import { neededStaff, staffTone } from '../../lib/rosterBoard'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = {
  week: ScheduleWeek
  dates: string[]
  weekdays: Record<string, string>
  hourly: HourCoverage[]
  /** saved roster (not drafts): same data as the hourly coverage */
  roster: RosterDay[]
  actualHourly: { workDate: string; hour: number; tc: number }[]
  daySummary: Record<string, DaySummary>
  board: Record<string, BoardDay>
  today: string
}

export function HourlyTcphTable({ week, dates, weekdays, hourly, roster, actualHourly, daySummary, board, today }: Props) {
  const { t } = useI18n()
  const hasActual = actualHourly.length > 0
  const [basis, setBasis] = useState<'fc' | 'act'>('fc')
  const useAct = basis === 'act' && hasActual

  const { slots, cell } = useMemo(() => {
    const cov = new Map(hourly.map((h) => [`${h.workDate}|${h.slot}`, h]))
    const act = new Map(actualHourly.map((a) => [`${a.workDate}|${a.hour}`, a.tc]))
    // worked hours per date|hour from the roster (overnight shifts: hours after 24:00 go to the next date)
    const worked = new Map<string, { reg: number; nso: number }>()
    for (const r of roster) {
      if (r.dayType !== 'Làm' || !r.startTime || !r.endTime) continue
      const s0 = toMin(r.startTime)
      let e0 = toMin(r.endTime)
      if (e0 <= s0) e0 += 24 * 60
      const nso = r.laborGroup === 'NSO' || r.laborGroup === 'Training'
      for (let h = Math.floor(s0 / 60); h * 60 < e0; h++) {
        const mins = Math.min(e0, (h + 1) * 60) - Math.max(s0, h * 60)
        if (mins <= 0) continue
        const k = `${h >= 24 ? addDays(r.workDate, Math.floor(h / 24)) : r.workDate}|${h % 24}`
        const v = worked.get(k) ?? { reg: 0, nso: 0 }
        if (nso) v.nso += mins / 60
        else v.reg += mins / 60
        worked.set(k, v)
      }
    }
    const slots = [...new Set([...hourly.map((h) => h.slot), ...[...worked.keys()].map((k) => Number(k.split('|')[1]))])]
      .sort((a, b) => a - b)
    // the store's minimum people per hour (engine min_staff_per_slot) = smallest need the engine produced
    const minStaff = hourly.length ? Math.min(...hourly.map((h) => h.neededStaff)) : 2
    const cell = (d: string, s: number) => {
      const h = cov.get(`${d}|${s}`)
      const staff = h?.scheduledStaff ?? 0
      const w = worked.get(`${d}|${s}`)
      const hours = w?.reg ?? 0
      const nsoHours = w?.nso ?? 0
      const tc = useAct ? (act.get(`${d}|${s}`) ?? 0) : (h?.forecastTc ?? 0)
      // need: the engine's number for the forecast; same rule (round(TC / target), >= min) for actual bills
      const need = !h ? 0 : useAct ? neededStaff(tc, week.tcphTarget, minStaff) : h.neededStaff
      const tone = h ? staffTone(need, staff, h.managersOnDuty) : ''
      const status = tone === 'mgr' ? 'Thiếu quản lý' : tone === 'hot' ? 'Thiếu người' : tone === 'cold' ? 'Dư người' : 'Đủ người'
      return { h, staff, hours, nsoHours, tc, need, tone, status, tcph: hours ? tc / hours : null }
    }
    return { slots, cell }
  }, [hourly, roster, actualHourly, useAct, week.tcphTarget])

  const totals = (d: string) => {
    let tc = 0
    let hours = 0
    for (const s of slots) {
      const c = cell(d, s)
      tc += c.tc
      hours += c.hours
    }
    return { tc, hours, tcph: hours ? tc / hours : null }
  }
  // whole week: one hour row over the 7 days, and the week total (= roster TCPH hours of the week)
  const weekRow = (s: number) => {
    let tc = 0
    let hours = 0
    for (const d of dates) {
      const c = cell(d, s)
      tc += c.tc
      hours += c.hours
    }
    return { tc, hours, tcph: hours ? tc / hours : null, open: hourly.some((h) => h.slot === s) }
  }
  const weekTotal = dates.reduce((a, d) => {
    const x = totals(d)
    return { tc: a.tc + x.tc, hours: a.hours + x.hours }
  }, { tc: 0, hours: 0 })
  const weekFc = dates.reduce((a, d) => a + (daySummary[d]?.forecastTc ?? 0), 0)
  const actDays = dates.filter((d) => board[d]?.actualTc !== null && board[d]?.actualTc !== undefined)
  const weekAct = actDays.length ? actDays.reduce((a, d) => a + (board[d]?.actualTc ?? 0), 0) : null

  return (
    <div className="card rb-hourly">
      <div className="card-head">
        <div>
          <div className="card-title">{t('TC · giờ công · TCPH theo giờ')}</div>
          <div className="card-sub">
            {t('Giờ công = giờ làm thực tế trong khung giờ (ca bắt đầu :30 tính 0,5h, gồm trước mở / sau đóng cửa, không gồm NSO Training) · tổng ngày = giờ công TCPH của roster · màu = người xếp so với người cần (cần = TC ÷ TCPH target {v}, làm tròn, tối thiểu 2)', { v: fmt(week.tcphTarget, 2) })}
          </div>
        </div>
        <div className="legend">
          <span><i style={{ background: 'var(--tint-pink)' }} />{t('Thiếu người')}</span>
          <span><i style={{ background: '#DDE9F0' }} />{t('Dư người')}</span>
          <span><i style={{ background: 'var(--rust)' }} />{t('Không có quản lý')}</span>
          <Tooltip title={hasActual ? '' : t('Chưa có TC thực tế cho tuần này')}>
            <Segmented size="small" value={useAct ? 'act' : 'fc'} onChange={(v) => setBasis(v as 'fc' | 'act')}
              options={[{ label: t('TC dự báo'), value: 'fc' }, { label: t('TC thực tế'), value: 'act', disabled: !hasActual }]} />
          </Tooltip>
        </div>
      </div>
      <div className="rb-hourly-scroll">
        <table className="rb-htable">
          <thead>
            <tr>
              <th rowSpan={2} className="rb-hcorner">{t('Giờ')}</th>
              {dates.map((d) => (
                <th key={d} colSpan={3} className={`rb-hday ${d === today ? 'today' : ''}`}>
                  {t(weekdays[d])}, {ddmm(d)}
                  <small>
                    {fmt(daySummary[d]?.forecastTc)} / {board[d]?.actualTc === null || board[d]?.actualTc === undefined ? '—' : fmt(board[d]?.actualTc)}
                  </small>
                </th>
              ))}
              <th colSpan={3} className="rb-hday rb-hweek">
                {t('Cả tuần')}
                <small>{fmt(weekFc)} / {weekAct === null ? '—' : fmt(weekAct)}</small>
              </th>
            </tr>
            <tr>
              {[...dates, 'week'].map((d) => (
                <th key={d} colSpan={3} className={`rb-hsub-wrap ${d === 'week' ? 'rb-hweek' : ''}`}>
                  <span>TC</span><span>{t('Giờ công')}</span><span>TCPH</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slots.map((s) => (
              <tr key={s}>
                <th className="rb-hslot">{String(s).padStart(2, '0')}:00</th>
                {dates.map((d) => {
                  const c = cell(d, s)
                  if (!c.h) {
                    // before open / after close (or closed day): only worked hours, no TC / need
                    if (!c.hours && !c.nsoHours) return <td key={d} colSpan={3} className="rb-hclosed" />
                    const tipOut = `${t(weekdays[d])} ${ddmm(d)} ${String(s).padStart(2, '0')}:00 · ${t('ngoài giờ mở cửa')} · `
                      + `${t('giờ công {h}h', { h: fmt(c.hours, 1) })}${c.nsoHours ? ` · ${t('+ {h}h NSO Training (ngoài TCPH)', { h: fmt(c.nsoHours, 1) })}` : ''}`
                    return (
                      <Tooltip key={d} title={tipOut}>
                        <td className="rb-h3 rb-hout" colSpan={3}>
                          <span>—</span><span>{fmtHours(c.hours)}</span><span>—</span>
                        </td>
                      </Tooltip>
                    )
                  }
                  const tip = `${t(weekdays[d])} ${ddmm(d)} ${String(s).padStart(2, '0')}:00 · ${t('cần {n}', { n: c.need })}`
                    + `${useAct ? ` ${t('(theo TC thực tế)')}` : ''}, `
                    + `${t('xếp {n}', { n: c.staff })} · ${t(c.status)} · ${t('giờ công {h}h', { h: fmt(c.hours, 1) })}`
                    + `${c.nsoHours ? ` · ${t('+ {h}h NSO Training (ngoài TCPH)', { h: fmt(c.nsoHours, 1) })}` : ''}`
                    + `${c.h.skillNote ? ` · ${c.h.skillNote}` : ''}`
                  return (
                    <Tooltip key={d} title={tip}>
                      <td className={`rb-h3 ${c.tone}`} colSpan={3}>
                        <span>{fmt(c.tc)}</span><span>{fmtHours(c.hours)}</span><span>{c.tcph === null ? '—' : fmt(c.tcph, 2)}</span>
                      </td>
                    </Tooltip>
                  )
                })}
                {(() => {
                  const x = weekRow(s)
                  return (
                    <td className="rb-h3 rb-hweek" colSpan={3}>
                      <span>{x.open ? fmt(x.tc) : '—'}</span><span>{fmtHours(x.hours)}</span>
                      <span>{x.open && x.tcph !== null ? fmt(x.tcph, 2) : '—'}</span>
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
                  <td key={d} colSpan={3} className="rb-h3">
                    <span>{fmt(t.tc)}</span><span>{fmtHours(t.hours)}</span><span>{t.tcph === null ? '—' : fmt(t.tcph, 2)}</span>
                  </td>
                )
              })}
              <td colSpan={3} className="rb-h3 rb-hweek">
                <span>{fmt(weekTotal.tc)}</span><span>{fmtHours(weekTotal.hours)}</span>
                <span>{weekTotal.hours ? fmt(weekTotal.tc / weekTotal.hours, 2) : '—'}</span>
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
