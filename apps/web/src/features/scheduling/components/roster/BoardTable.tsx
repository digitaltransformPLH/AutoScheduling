// Weekly board like Palexy "Lịch làm việc": sticky KPI header per day, employees grouped in coloured bands, shift chips.
import { CheckOutlined, ExclamationOutlined, FundOutlined } from '@ant-design/icons'
import { Popover, Tooltip } from 'antd'
import { type ReactNode, useState } from 'react'
import type { BoardDay, BoardEmployee, DaySummary, HourCoverage, RosterDay, ScheduleWeek } from '../../api/client'
import { ddmm, fmt } from '../../lib/format'
import { dm, eventLabel, GROUPS, type GroupKey, shiftTone, STATIONS, topLevel, weatherInfo } from '../../lib/rosterBoard'
import { EmployeeHoverCard } from './EmployeeHoverCard'
import { useI18n } from '../../../../shared/i18n/I18nContext'

export type BoardRow = {
  id: string
  name: string
  position: string
  type: string
  laborGroup: string
  home: string | null
  group: GroupKey
  days: Record<string, RosterDay>
  weekHours: number
  weekDays: number
  skill?: BoardEmployee
}

type Props = {
  store: string
  week: ScheduleWeek
  dates: string[]
  weekdays: Record<string, string>
  daySummary: Record<string, DaySummary>
  board: Record<string, BoardDay>
  hourly: HourCoverage[]
  rows: BoardRow[]
  periodStart?: string
  periodEnd?: string
  prevWeek?: { weeklyTcph?: number | null; laborHours?: number | null } | null
  today: string
  onOpenForecast: () => void
  onEmployeeClick: (row: BoardRow) => void
  onCellClick: (row: BoardRow, date: string) => void
  /** bấm header ngày -> timeline "Ai làm lúc nào" của ngày đó */
  onDayClick: (date: string) => void
  selectedDay?: string | null
  /** cell can take part in drag & drop (editable day of an editable employee) */
  canDrag?: (row: BoardRow, date: string) => boolean
  /** a shift block dropped on another cell: move (empty / OFF target) or swap (target has a shift) */
  onShiftDrop?: (from: { id: string; date: string }, to: { id: string; date: string }) => void
}

type Spot = { id: string; date: string }
const spotKey = (s: Spot) => `${s.id}|${s.date}`

const OFF_LABEL: Record<string, string> = {
  'Chỉnh tay': 'OFF',
  'OFF bận': 'Bận',
  'OFF tuần': 'OFF',
  'OFF do đã đủ người': 'Đủ người',
  'Store đóng cửa': 'Đóng cửa',
  'Chưa vào làm': 'Chưa vào làm',
}

function SkillTag({ e }: { e?: BoardEmployee }) {
  const { t } = useI18n()
  const top = topLevel(e)
  const tip = (
    <div className="rb-skill-tip">
      <b>{t('Kỹ năng (6 quầy)')}</b>
      {STATIONS.map((s) => {
        const v = e?.[s.key] as number | null | undefined
        return (
          <div key={s.key}>
            <span>{s.label}</span>
            <span className={`lv ${v ? `lv-${v}` : 'lv-none'}`}>{v ?? '—'}</span>
          </div>
        )
      })}
      <small>{t('Chưa đánh giá = engine tính mức 1')}</small>
    </div>
  )
  return (
    <Tooltip title={tip}>
      <span className={`rb-skill ${top ? `lv-${top}` : 'lv-none'}`}>{top ? t('Mức {n}', { n: top }) : t('Chưa ĐG')}</span>
    </Tooltip>
  )
}

const ACTIVITY_LABEL: Record<string, string> = { TRAINING: 'Đi training', BUSINESS_TRIP: 'Công tác', MEETING: 'Họp' }

function Cell({ d }: { d?: RosterDay }) {
  const { t } = useI18n()
  if (!d) return <span className="rb-off">–</span>
  switch (d.dayType) {
    case 'Làm': {
      const tip = [`${d.startTime} – ${d.endTime} (${fmt(d.hours, 1)}h)`, d.isDraft && t('Chưa lưu: bấm "Xác nhận" để lưu xuống hệ thống'),
        d.shiftCode && t('Mã ca {c}', { c: d.shiftCode }), d.shiftRole, d.skillNote && t('Thiếu kỹ năng: {s}', { s: d.skillNote }), d.note,
        d.activityType && `${t(ACTIVITY_LABEL[d.activityType] ?? d.activityType)} ${d.activityStart ?? ''}–${d.activityEnd ?? ''}`,
        d.isManual && !d.isDraft && t('Sửa tay bởi {u}', { u: d.editedBy ?? '?' }), t('Bấm để sửa ca')]
        .filter(Boolean).join(' · ')
      return (
        <Tooltip title={tip}>
          <div className={`rb-chip sh-${shiftTone(d.startTime)} ${d.isManual ? 'manual' : ''} ${d.isDraft ? 'draft' : ''}`}>
            {d.skillNote && !d.isDraft && <i className="rb-gap" />}
            {d.isManual && <i className="rb-manual" title={d.isDraft ? t('Chưa lưu') : t('Sửa tay bởi {u}', { u: d.editedBy ?? '?' })}>✎</i>}
            {d.activityType && <i className="rb-act" title={t(ACTIVITY_LABEL[d.activityType] ?? d.activityType)}>◔</i>}
            <b>{d.startTime} - {d.endTime}</b>
            <small>{d.isDraft ? `${t('Chưa lưu')} · ${fmt(d.hours, 1)}h` : `${d.shiftCode ?? ''}${d.shiftRole ? ` · ${d.shiftRole}` : ''}`}</small>
          </div>
        </Tooltip>
      )
    }
    case 'Nghỉ phép':
      return <div className="rb-chip sh-al"><b>{t('Nghỉ phép')}</b><small>AL</small></div>
    case 'Hoạt động':
      return (
        <Tooltip title={[t(ACTIVITY_LABEL[d.activityType ?? ''] ?? 'Hoạt động'), d.note, `${fmt(d.hours, 1)}h`, t('Có công ở store, không đứng quầy')].filter(Boolean).join(' · ')}>
          <div className="rb-chip sh-act"><b>{t(ACTIVITY_LABEL[d.activityType ?? ''] ?? 'Hoạt động')}</b><small>{d.note ?? `${fmt(d.hours, 1)}h`}</small></div>
        </Tooltip>
      )
    case 'Đi hỗ trợ':
      return (
        <Tooltip title={`${d.note ?? ''} ${t('Giờ công tính cho store nhận.')}`}>
          <div className="rb-chip sh-away"><b>{t('Đi hỗ trợ')}</b><small>{t('Tại {s}', { s: d.supportStore ?? '?' })}</small></div>
        </Tooltip>
      )
    case 'Ở store gốc':
      return <Tooltip title={d.note}><span className="rb-off">{t('Ở store gốc')}</span></Tooltip>
    default: {
      const r = d.offReason ?? (d.dayType === 'OFF' ? 'OFF tuần' : '')
      return (
        <Tooltip title={`${t(d.offReason ?? d.dayType)}${d.isDraft ? ` · ${t('chưa lưu')}` : d.isManual ? ` · ${t('sửa tay bởi {u}', { u: d.editedBy ?? '?' })}` : ''} · ${t('bấm để thêm ca')}`}>
          <span className={`rb-off ${r === 'OFF bận' ? 'busy' : ''} ${d.isDraft ? 'draft' : ''}`}>
            {OFF_LABEL[r] ? t(OFF_LABEL[r]) : d.dayType === 'OFF' ? 'OFF' : '–'}{d.isManual ? ' ✎' : ''}
          </span>
        </Tooltip>
      )
    }
  }
}

function DayHead({ date, wd, s, b, week, isToday }: {
  date: string; wd: string; s?: DaySummary; b?: BoardDay; week: ScheduleWeek; isToday: boolean
}) {
  const { t } = useI18n()
  const wx = weatherInfo(b?.weatherCode)
  const ev = eventLabel(b?.dayType, b?.eventKey)
  const fc = s?.forecastTc ?? null
  const act = b?.actualTc ?? null
  const diff = fc && act !== null ? (act - fc) / fc : null
  const hours = s?.regularHours ?? 0                    // TCPH hours: Regular only (NSO / Training outside)
  const isCpch = week.demandMethod === 'cpch'
  return (
    <div className={`rb-dayhd ${isToday ? 'today' : ''}`}>
      <div className="rb-dayhd-top">
        <b>{t(wd)}, {ddmm(date)}</b>
        {wx && (
          <Tooltip title={`${t(wx.label)} · ${fmt(b?.tempMin, 0)}–${fmt(b?.tempMax, 0)}°C · ${t('mưa')} ${fmt(b?.precipMm, 1)} mm`
            + (b?.precipProbMax !== null && b?.precipProbMax !== undefined ? ` (${b.precipProbMax}%)` : '')}>
            <span className="rb-wx">{wx.icon}<small>{fmt(b?.tempMax, 0)}°</small></span>
          </Tooltip>
        )}
      </div>
      {ev && <div className="rb-ev"><span className={`rb-evchip ${ev.tone}`}>{t(ev.label)}</span></div>}
      <Tooltip title={t('TC dự báo / TC thực tế (bill) · % lệch thực tế so với dự báo')}>
        <div className="rb-dm">
          <span>{t('TC dự báo')}: <u>{fmt(fc)}</u></span>
          <span>{t('TC thực tế')}: <b>{act === null ? '—' : fmt(act)}</b>
            {diff !== null && <i className={diff >= 0 ? 'pos' : 'neg'}> {diff >= 0 ? '+' : '−'}{fmt(Math.abs(diff) * 100, 1)}%</i>}</span>
        </div>
      </Tooltip>
      <Tooltip title={isCpch
        ? t('CPCH ngày · giờ công (khung {a}–{b}h; CPCH {c}–{d})',
          { a: fmt(s?.cpchHoursMin, 0), b: fmt(s?.cpchHoursMax, 0), c: fmt(week.cpchMin, 2), d: fmt(week.cpchMax, 2) })
        : t('TCPH ngày · giờ công (khung {a}–{b}h; TCPH {c}–{d})',
          { a: fmt(s?.targetHoursMin, 0), b: fmt(s?.targetHoursMax, 0), c: fmt(week.tcphMin, 2), d: fmt(week.tcphMax, 2) })}>
        <div className="rb-dm">
          <span>{isCpch ? 'CPCH' : 'TCPH'}: <b>{fmt(isCpch ? s?.cpch : s?.tcph, 2)}</b></span>
          <span>{t('Giờ công')}: <b>{fmt(hours, 0)}h</b></span>
        </div>
      </Tooltip>
    </div>
  )
}

/** "Baseline 8,03 · +3,2%": store average of the latest 3 payroll periods and the week's change against it. */
function Baseline({ value, base, digits, unit = '', periods }: { value?: number | null; base?: number | null; digits: number; unit?: string; periods?: string | null }) {
  const { t } = useI18n()
  if (base == null || !base) return <>{t('Chưa có baseline')}</>
  const pct = value == null ? null : ((value - base) / base) * 100
  return (
    <Tooltip title={t('Baseline = bình quân 3 kỳ lương gần nhất (cup bán / giờ công chấm công). {p}', { p: periods ?? '' })}>
      <span>{t('Baseline')} {fmt(base, digits)}{unit}{pct != null && <> · <b>{pct >= 0 ? '+' : ''}{fmt(pct, 1)}%</b></>}</span>
    </Tooltip>
  )
}

export function BoardTable(p: Props) {
  const { week, dates, rows } = p
  const { t } = useI18n()
  // drag & drop of shift blocks (HTML5): the dragged cell and the cell under the pointer
  const [drag, setDrag] = useState<Spot | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const isCpch = week.demandMethod === 'cpch'
  // labor hours allowed by the band of the method in use (CPCH: cups ÷ target ±5%; TCPH: TC ÷ target ±5%)
  const bandMin = dates.reduce((a, d) => a + ((isCpch ? p.daySummary[d]?.cpchHoursMin : p.daySummary[d]?.targetHoursMin) ?? 0), 0)
  const bandMax = dates.reduce((a, d) => a + ((isCpch ? p.daySummary[d]?.cpchHoursMax : p.daySummary[d]?.targetHoursMax) ?? 0), 0)
  const hours = week.laborHours ?? 0
  const inBand = hours >= bandMin - 0.01 && hours <= bandMax + 0.01
  const period = p.periodStart ? `${dm(p.periodStart)}–${dm(p.periodEnd)}` : ''

  const body: ReactNode[] = []
  for (const g of GROUPS) {
    const list = rows.filter((r) => r.group === g.key)
    body.push(
      <tr key={`g-${g.key}`} className={`rb-group g-${g.key}`}>
        <th colSpan={dates.length + 1}>
          <Tooltip title={t(g.hint)}><span>{t(g.label)}</span></Tooltip>
          <small>{t('{n} người', { n: list.length })} · {fmt(list.reduce((a, r) => a + r.weekHours, 0), 0)}h</small>
        </th>
      </tr>,
    )
    if (!list.length) {
      body.push(<tr key={`e-${g.key}`} className="rb-empty"><td className="rb-name" /><td colSpan={dates.length}>{t('Không có nhân viên')}</td></tr>)
    }
    for (const r of list) {
      body.push(
        <tr key={r.id}>
          <td className="rb-name">
            <Popover placement="rightTop" mouseEnterDelay={0.25} title={r.name}
              content={<EmployeeHoverCard row={r} store={p.store} periodStart={p.periodStart} periodEnd={p.periodEnd} />}>
            <div className="rb-emp clickable" role="button" tabIndex={0} onClick={() => p.onEmployeeClick(r)}
              onKeyDown={(ev) => { if (ev.key === 'Enter') p.onEmployeeClick(r) }}>
              <div>
                <b>{r.name}</b>
                <div className="rb-emp-hours">
                  {fmt(r.weekHours, 0)}h / {t('{n} ngày', { n: r.weekDays })}
                  {period && <span> · {t('kỳ {p}: {h}h / {d}n', { p: period, h: fmt(r.skill?.periodHours ?? 0, 0), d: r.skill?.periodDays ?? 0 })}</span>}
                </div>
                <div className="rb-emp-meta">
                  {r.type} · {r.position}{r.laborGroup && r.laborGroup !== 'Regular' ? ` · ${r.laborGroup}` : ''}
                  <SkillTag e={r.skill} />
                  {r.home && r.home !== p.store && <span className="tag-borrowed">{t('Từ {s}', { s: r.home })}</span>}
                </div>
              </div>
            </div>
            </Popover>
          </td>
          {dates.map((d) => {
            const spot = { id: r.id, date: d }
            const k = spotKey(spot)
            const editable = !!p.onShiftDrop && !!p.canDrag?.(r, d)
            const source = editable && r.days[d]?.dayType === 'Làm'
            const target = editable && !!drag && spotKey(drag) !== k
            return (
              <td key={d} onClick={() => p.onCellClick(r, d)}
                className={`rb-cell clickable ${d === p.today ? 'today' : ''} ${drag && spotKey(drag) === k ? 'dragging' : ''}`
                  + `${over === k ? (r.days[d]?.dayType === 'Làm' ? ' drop-swap' : ' drop-move') : ''}${drag && !target && spotKey(drag) !== k ? ' no-drop' : ''}`}
                draggable={source}
                onDragStart={source ? (ev) => {
                  ev.dataTransfer.effectAllowed = 'move'
                  ev.dataTransfer.setData('text/plain', k)
                  setDrag(spot)
                } : undefined}
                onDragEnd={() => { setDrag(null); setOver(null) }}
                onDragOver={target ? (ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; if (over !== k) setOver(k) } : undefined}
                onDragLeave={target ? () => setOver((o) => (o === k ? null : o)) : undefined}
                onDrop={target ? (ev) => {
                  ev.preventDefault()
                  if (drag) p.onShiftDrop!(drag, spot)
                  setDrag(null)
                  setOver(null)
                } : undefined}>
                <Cell d={r.days[d]} />
              </td>
            )
          })}
        </tr>,
      )
    }
  }

  return (
    <div className="rb-scroll">
      <table className="rb-table">
        <thead>
          <tr>
            <th className="rb-corner">
              <div className="rb-kpis">
                <div>
                  <label>{isCpch ? t('CPCH tuần') : t('TCPH tuần')}</label>
                  <span className="rb-kpi-v">
                    {isCpch
                      ? <b>{fmt(week.weeklyCpch, 2)}</b>
                      : <>
                        <b className={week.tcphInTarget === false ? 'out' : ''}>{fmt(week.weeklyTcph, 2)}</b>
                      </>}
                  </span>
                  <span className="rb-kpi-sub">
                    {isCpch
                      ? <Baseline value={week.weeklyCpch} base={week.baselineCpch} digits={2} periods={week.baselinePeriods} />
                      : t('Target {v} ({a}–{b})', { v: fmt(week.tcphTarget, 2), a: fmt(week.tcphMin, 2), b: fmt(week.tcphMax, 2) })}
                  </span>
                </div>
                <div>
                  <label>{t('Giờ công')}</label>
                  <span className="rb-kpi-v">
                    <b>{fmt(hours, 0)}h</b>
                  </span>
                  <span className="rb-kpi-sub">
                    {isCpch
                      ? <Baseline value={hours} base={week.baselineWeeklyHours} digits={0} unit="h" periods={week.baselinePeriods} />
                      : <span className={`rb-band ${inBand ? 'ok' : 'warn'}`}>
                          {inBand ? <CheckOutlined /> : <ExclamationOutlined />} {t('WH cho phép {a}–{b}h', { a: fmt(bandMin, 0), b: fmt(bandMax, 0) })}
                        </span>}
                  </span>
                </div>
              </div>
              <div className="rb-corner-foot">
                <button type="button" className="rb-link" onClick={p.onOpenForecast}><FundOutlined /> {t('Sự kiện & Dự báo')}</button>
              </div>
            </th>
            {dates.map((d) => (
              <th key={d} className={`rb-dayth ${d === p.today ? 'today' : ''} ${d === p.selectedDay ? 'sel' : ''}`}
                onClick={() => p.onDayClick(d)} title={t('Bấm để xem timeline ai làm lúc nào trong ngày')}>
                <DayHead date={d} wd={p.weekdays[d]} s={p.daySummary[d]} b={p.board[d]} week={week} isToday={d === p.today} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  )
}
