// Hour x day table (like Palexy "Fcst / Act"): TC, giờ công (= người xếp trong giờ), TCPH coloured vs the TCPH band.
import { Segmented, Tooltip } from 'antd'
import { useMemo, useState } from 'react'
import type { BoardDay, DaySummary, HourCoverage, ScheduleWeek } from '../../api/client'
import { ddmm, fmt } from '../../lib/format'
import { neededStaff, staffTone } from '../../lib/rosterBoard'

type Props = {
  week: ScheduleWeek
  dates: string[]
  weekdays: Record<string, string>
  hourly: HourCoverage[]
  actualHourly: { workDate: string; hour: number; tc: number }[]
  daySummary: Record<string, DaySummary>
  board: Record<string, BoardDay>
  today: string
}

export function HourlyTcphTable({ week, dates, weekdays, hourly, actualHourly, daySummary, board, today }: Props) {
  const hasActual = actualHourly.length > 0
  const [basis, setBasis] = useState<'fc' | 'act'>('fc')
  const useAct = basis === 'act' && hasActual

  const { slots, cell } = useMemo(() => {
    const cov = new Map(hourly.map((h) => [`${h.workDate}|${h.slot}`, h]))
    const act = new Map(actualHourly.map((a) => [`${a.workDate}|${a.hour}`, a.tc]))
    const slots = [...new Set(hourly.map((h) => h.slot))].sort((a, b) => a - b)
    // the store's minimum people per hour (engine min_staff_per_slot) = smallest need the engine produced
    const minStaff = hourly.length ? Math.min(...hourly.map((h) => h.neededStaff)) : 2
    const cell = (d: string, s: number) => {
      const h = cov.get(`${d}|${s}`)
      const staff = h?.scheduledStaff ?? 0
      const tc = useAct ? (act.get(`${d}|${s}`) ?? 0) : (h?.forecastTc ?? 0)
      // need: the engine's number for the forecast; same rule (round(TC / target), >= min) for actual bills
      const need = !h ? 0 : useAct ? neededStaff(tc, week.tcphTarget, minStaff) : h.neededStaff
      const tone = h ? staffTone(need, staff, h.managersOnDuty) : ''
      const status = tone === 'mgr' ? 'Thiếu quản lý' : tone === 'hot' ? 'Thiếu người' : tone === 'cold' ? 'Dư người' : 'Đủ người'
      return { h, staff, tc, need, tone, status, tcph: staff ? tc / staff : null }
    }
    return { slots, cell }
  }, [hourly, actualHourly, useAct, week.tcphTarget])

  const totals = (d: string) => {
    let tc = 0
    let staff = 0
    for (const s of slots) {
      const c = cell(d, s)
      tc += c.tc
      staff += c.staff
    }
    return { tc, staff, tcph: staff ? tc / staff : null }
  }

  return (
    <div className="card rb-hourly">
      <div className="card-head">
        <div>
          <div className="card-title">TC · giờ công · TCPH theo giờ</div>
          <div className="card-sub">
            Giờ công = số người được xếp trong giờ · màu = người xếp so với người cần (cần = TC ÷ TCPH target {fmt(week.tcphTarget, 2)}, làm tròn, tối thiểu 2)
          </div>
        </div>
        <div className="legend">
          <span><i style={{ background: 'var(--tint-pink)' }} />Thiếu người</span>
          <span><i style={{ background: '#DDE9F0' }} />Dư người</span>
          <span><i style={{ background: 'var(--rust)' }} />Không có quản lý</span>
          <Tooltip title={hasActual ? '' : 'Chưa có TC thực tế cho tuần này'}>
            <Segmented size="small" value={useAct ? 'act' : 'fc'} onChange={(v) => setBasis(v as 'fc' | 'act')}
              options={[{ label: 'TC dự báo', value: 'fc' }, { label: 'TC thực tế', value: 'act', disabled: !hasActual }]} />
          </Tooltip>
        </div>
      </div>
      <div className="rb-hourly-scroll">
        <table className="rb-htable">
          <thead>
            <tr>
              <th rowSpan={2} className="rb-hcorner">Giờ</th>
              {dates.map((d) => (
                <th key={d} colSpan={3} className={`rb-hday ${d === today ? 'today' : ''}`}>
                  {weekdays[d]}, {ddmm(d)}
                  <small>
                    {fmt(daySummary[d]?.forecastTc)} / {board[d]?.actualTc === null || board[d]?.actualTc === undefined ? '—' : fmt(board[d]?.actualTc)}
                  </small>
                </th>
              ))}
            </tr>
            <tr>
              {dates.map((d) => (
                <th key={d} colSpan={3} className="rb-hsub-wrap">
                  <span>TC</span><span>Giờ công</span><span>TCPH</span>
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
                  if (!c.h) return <td key={d} colSpan={3} className="rb-hclosed" />
                  const tip = `${weekdays[d]} ${ddmm(d)} ${String(s).padStart(2, '0')}:00 · cần ${c.need}${useAct ? ' (theo TC thực tế)' : ''}, `
                    + `xếp ${c.staff} · ${c.status}${c.h.skillNote ? ` · ${c.h.skillNote}` : ''}`
                  return (
                    <Tooltip key={d} title={tip}>
                      <td className={`rb-h3 ${c.tone}`} colSpan={3}>
                        <span>{fmt(c.tc)}</span><span>{c.staff}</span><span>{c.tcph === null ? '—' : fmt(c.tcph, 2)}</span>
                      </td>
                    </Tooltip>
                  )
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th className="rb-hslot">Tổng</th>
              {dates.map((d) => {
                const t = totals(d)
                return (
                  <td key={d} colSpan={3} className="rb-h3">
                    <span>{fmt(t.tc)}</span><span>{fmt(t.staff)}</span><span>{t.tcph === null ? '—' : fmt(t.tcph, 2)}</span>
                  </td>
                )
              })}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}
