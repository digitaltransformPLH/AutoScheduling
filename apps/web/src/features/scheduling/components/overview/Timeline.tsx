// "Ai làm lúc nào": one bar per shift of the selected day, axis from setup (opening - 30') to cleaning (closing + 30'),
// forecast TC per hour on top, headcount vs need at the bottom.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { DaySummary, HourCoverage, RosterDay, ScheduleWeek } from '../../api/client'
import { ddmm, fmt, hhmm, shortName, toMin } from '../../lib/format'
import { groupOf } from '../../lib/rosterBoard'
import { Pill } from '../Pill'
import { translate, useI18n } from '../../../../shared/i18n/I18nContext'

// bar colour = group, same colours as the Roster tuần group headers (Manager / FT / PT / NSO Training / Hỗ trợ)
const barClass = (r: RosterDay, store: string) => `tg-${groupOf(r, store)}`

const TL_DESIGN_WIDTH = 1000

function TimelineScaler({ children }: { children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState({ scale: 1, width: TL_DESIGN_WIDTH, height: 0 })

  useEffect(() => {
    const host = hostRef.current
    const inner = innerRef.current
    if (!host || !inner) return

    // wide screen: stretch to the full card width (bars are % based); narrow screen: shrink the 1000px design
    const update = () => {
      const w = host.clientWidth
      const width = w > TL_DESIGN_WIDTH ? w : TL_DESIGN_WIDTH
      const scale = w > 0 ? Math.min(1, w / TL_DESIGN_WIDTH) : 1
      const height = inner.offsetHeight * scale
      setFit((f) => (f.scale === scale && f.width === width && f.height === height ? f : { scale, width, height }))
    }

    update()
    const ro = new ResizeObserver(update)
    ro.observe(host)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [])

  return (
    <div ref={hostRef} className="tl-fit-host" style={{ height: fit.height > 0 ? fit.height : undefined }}>
      <div
        ref={innerRef}
        className="tl-fit-inner"
        style={{
          width: fit.width,
          transform: `scale(${fit.scale})`,
        }}
      >
        {children}
      </div>
    </div>
  )
}

export function DayTabs({ days, selected, onSelect }: { days: DaySummary[]; selected: string; onSelect: (d: string) => void }) {
  const { t } = useI18n()
  return (
    <div className="day-tabs">
      {days.map((d) => {
        const c = d.hoursWithoutManager ? 'var(--rust)' : d.missingStaffHours ? '#e3a58c' : '#9DB97A'
        return (
          <button
            key={d.workDate}
            type="button"
            className={d.workDate === selected ? 'active' : ''}
            onClick={() => onSelect(d.workDate)}
            title={`${t(d.weekday)} · ${ddmm(d.workDate)}`}
          >
            <span className="day-tab-label">{t(d.weekday)}</span>
            <span className="day-tab-date">{ddmm(d.workDate)}</span>
            <span className="dot" style={{ background: c }} />
          </button>
        )
      })}
    </div>
  )
}

export function Timeline({ week, day, roster, hourly }: { week: ScheduleWeek; day: DaySummary; roster: RosterDay[]; hourly: HourCoverage[] }) {
  const { t } = useI18n()
  const open = toMin(week.openingTime ?? '07:00')
  const close = toMin(week.closingTime ?? '22:00')
  const rows = roster
    .filter((r) => r.workDate === day.workDate && r.dayType === 'Làm' && r.startTime && r.endTime)
    .map((r) => {
      const s = toMin(r.startTime!)
      const e0 = toMin(r.endTime!)
      return { ...r, s, e: e0 <= s ? e0 + 1440 : e0 }
    })
    .sort((a, b) => a.s - b.s || a.e - b.e || a.employeeName.localeCompare(b.employeeName))
  const lo = Math.min(open - 30, ...rows.map((r) => r.s))
  const hi = Math.max(close + 30, ...rows.map((r) => r.e))
  const a0 = Math.floor(lo / 60) * 60
  const a1 = Math.ceil(hi / 60) * 60
  const span = a1 - a0
  const x = (m: number) => `${((m - a0) / span) * 100}%`
  const colW = (60 / span) * 100
  const hours = hourly.filter((h) => h.workDate === day.workDate)
  const maxTc = Math.max(1, ...hours.map((h) => h.forecastTc))
  const others = roster.filter((r) => r.workDate === day.workDate && r.dayType !== 'Làm' && r.dayType !== 'Ở store gốc')
  // no shift: grouped by reason (OFF tuần / OFF bận / OFF do đã đủ người ...)
  const offReason = (r: RosterDay) => r.offReason ?? (r.dayType === 'OFF' ? 'OFF tuần' : 'OFF do đã đủ người')
  const isOff = (r: RosterDay) => r.dayType === 'OFF' || r.dayType === 'Không xếp ca'
  const groups: [string, RosterDay[], 'neutral' | 'warn' | 'good' | 'bad'][] = [
    ['OFF tuần', others.filter((r) => isOff(r) && offReason(r) === 'OFF tuần'), 'neutral'],
    ['OFF bận', others.filter((r) => isOff(r) && offReason(r) === 'OFF bận'), 'bad'],
    ['OFF do đã đủ người', others.filter((r) => isOff(r) && offReason(r) === 'OFF do đã đủ người'), 'neutral'],
    ['Store đóng cửa', others.filter((r) => isOff(r) && offReason(r) === 'Store đóng cửa'), 'neutral'],
    ['Nghỉ phép', others.filter((r) => r.dayType === 'Nghỉ phép'), 'warn'],
    ['Đi hỗ trợ', others.filter((r) => r.dayType === 'Đi hỗ trợ'), 'good'],
  ]
  const gapSlots = (r: RosterDay) => (r.skillGapSlots ?? '').split(',').filter(Boolean).map(Number)
  const cols = []
  for (let m = a0; m < a1; m += 60) cols.push(m)

  return (
    <>
      <div className="tl-wrap">
        <TimelineScaler>
        <div className="tl tl-designed">
          <div className="tl-axis">
            {[...cols, a1].map((m) => <span key={m} style={{ left: x(m) }}>{hhmm(m)}</span>)}
          </div>
          <div className="tl-body">
            <div className="tl-grid">
              {cols.map((m) => <div key={m} className={`col ${(m / 60) % 2 ? 'alt' : ''}`} style={{ left: x(m), width: `${colW}%` }} />)}
              <div className="closed" style={{ left: 0, width: x(open) }} />
              <div className="closed" style={{ left: x(close), right: 0 }} />
              <div className="mark" style={{ left: x(open) }}><b>{t('Mở cửa {t}', { t: week.openingTime })}</b></div>
              <div className="mark" style={{ left: x(close) }}><b>{t('Đóng cửa {t}', { t: week.closingTime })}</b></div>
            </div>
            <div className="tl-row fc">
              <div className="who"><b>{t('TC dự báo')}</b><span>{t('bill / giờ · tổng {n}', { n: fmt(day.forecastTc) })}</span></div>
              <div className="lane">
                {hours.map((h) => {
                  const ht = Math.max(2, Math.round((h.forecastTc / maxTc) * 36))
                  return (
                    <span key={h.slot}>
                      <div className={`fcbar ${h.isPeakHour ? 'peak' : ''}`} title={`${h.timeSlot} · TC ${fmt(h.forecastTc, 1)} · ${t('cần {n} người', { n: h.neededStaff })}`}
                        style={{ left: `calc(${x(h.slot * 60)} + ${colW * 0.15}%)`, width: `${colW * 0.7}%`, height: ht }} />
                      <span className="fcval" style={{ left: x(h.slot * 60 + 30), bottom: ht + 6 }}>{fmt(h.forecastTc)}</span>
                    </span>
                  )
                })}
              </div>
            </div>
            {rows.length === 0 && <div className="tl-row"><div className="who" /><div className="lane" style={{ padding: 10, color: 'var(--muted)' }}>{t('Không có ca làm')}</div></div>}
            {rows.map((r) => (
              <div key={r.employeeId} className="tl-row">
                <div className="who">
                  <b title={r.employeeName}>{r.skillNote && <i className="skill-dot" title={t('Thiếu kỹ năng: {s}', { s: r.skillNote })} />}{r.employeeName}</b>
                  <span>{r.position} · {r.employmentType}{r.laborGroup !== 'Regular' ? ` · ${r.laborGroup}` : ''}{r.homeStore ? ` · ${t('mượn {s}', { s: r.homeStore })}` : ''}</span>
                </div>
                <div className="lane">
                  <div className={`bar ${barClass(r, week.storeCode)}`} style={{ left: x(r.s), width: `${((r.e - r.s) / span) * 100}%` }}
                    title={`${r.employeeName} · ${r.startTime}–${r.endTime} · ${t('mã ca {c}', { c: r.shiftCode ?? '—' })}${r.note ? ` · ${r.note}` : ''}`
                      + `${r.skillNote ? ` · ${t('thiếu skill: {s}', { s: r.skillNote })}` : ''}`}>
                    <b>{shortName(r.employeeName)}</b>
                    <span className="t">{r.startTime}–{r.endTime} · {fmt((r.e - r.s) / 60)}h</span>
                    {r.shiftRole && <span className="tag">{r.shiftRole}</span>}
                  </div>
                  {gapSlots(r).map((h) => (
                    // red dot in the middle of each hour this employee stands at a mandatory station below level 3
                    <i key={h} className="skill-dot on-bar" style={{ left: x(h * 60 + 30) }} title={`${String(h).padStart(2, '0')}h · ${r.skillNote}`} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="tl-count">
            <em className="tl-lab">{t('Xếp / cần')}</em>
            {hours.map((h) => (
              <span key={h.slot} style={{ left: x(h.slot * 60 + 30), color: h.status === 'Đủ người' ? 'var(--brand)' : h.status === 'Dư người' ? '#1f4b63' : 'var(--rust)' }}
                title={`${h.timeSlot} · ${t('xếp {a} / cần {b}', { a: h.scheduledStaff, b: h.neededStaff })}`}>
                {h.scheduledStaff}/{h.neededStaff}
              </span>
            ))}
          </div>
          <div className="tl-count tl-tcph">
            <em className="tl-lab">TCPH</em>
            {hours.map((h) => (
              <span key={h.slot} style={{ left: x(h.slot * 60 + 30) }}
                title={`${h.timeSlot} · ${t('TC dự báo {v} ÷ {n} người', { v: fmt(h.forecastTc, 1), n: h.scheduledStaff })}`}>
                {h.scheduledStaff ? fmt(h.forecastTc / h.scheduledStaff, 1) : '—'}
              </span>
            ))}
          </div>
        </div>
        </TimelineScaler>
      </div>
      <div className="tl-off">
        {groups.filter(([, l]) => l.length).map(([label, list, tone]) => (
          <span key={label} style={{ display: 'contents' }}>
            <span className="lbl">{t(label)}</span>
            {list.map((r) => (
              <span key={r.employeeId} title={`${r.employeeName} · ${t(r.offReason ?? r.dayType)}${r.note ? ` · ${r.note}` : ''}`}>
                <Pill tone={tone}>{shortName(r.employeeName)}{label === 'Đi hỗ trợ' && r.supportStore ? ` → ${r.supportStore}` : ''}</Pill>
              </span>
            ))}
          </span>
        ))}
      </div>
    </>
  )
}

type T = (vi: string, params?: Record<string, string | number | null | undefined>) => string

export function timelineSubtitle(day: DaySummary, roster: RosterDay[], t: T = (vi, p) => translate('vi', vi, p)) {
  const n = roster.filter((r) => r.workDate === day.workDate && r.dayType === 'Làm').length
  const parts = [`${t(day.weekday)} ${ddmm(day.workDate)}`, t('{n} người đi làm', { n }),
    t('{h} giờ công', { h: fmt((day.regularHours ?? 0) + (day.trainingHours ?? 0) + (day.nsoHours ?? 0)) }), `TCPH ${fmt(day.tcph, 2)}`]
  if (day.hoursWithoutManager) parts.push(t('{n} giờ không có quản lý', { n: day.hoursWithoutManager }))
  if (day.missingStaffHours) parts.push(t('thiếu {n} giờ-người', { n: day.missingStaffHours }))
  if (day.estLaborCost != null)
    parts.push(t('chi phí NS ước tính {v}', { v: t('{v} tr', { v: fmt(day.estLaborCost / 1e6, 1) }) })
      + (day.estLaborCostPct == null ? '' : ` (${fmt(day.estLaborCostPct, 1)}%)`))
  return parts.join(' · ')
}
