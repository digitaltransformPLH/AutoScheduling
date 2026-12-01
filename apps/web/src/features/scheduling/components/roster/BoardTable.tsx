// Weekly board like Palexy "Lịch làm việc": sticky KPI header per day, employees grouped in coloured bands, shift chips.
import { CheckOutlined, ExclamationOutlined, FundOutlined } from '@ant-design/icons'
import { Popover, Tooltip } from 'antd'
import type { ReactNode } from 'react'
import type { BoardDay, BoardEmployee, DaySummary, HourCoverage, RosterDay, ScheduleWeek } from '../../api/client'
import { ddmm, fmt } from '../../lib/format'
import { dm, eventLabel, GROUPS, type GroupKey, pctChange, shiftTone, STATIONS, topLevel, weatherInfo } from '../../lib/rosterBoard'
import { EmployeeHoverCard } from './EmployeeHoverCard'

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
}

const OFF_LABEL: Record<string, string> = {
  'Chỉnh tay': 'OFF',
  'OFF bận': 'Bận',
  'OFF tuần': 'OFF',
  'OFF do đã đủ người': 'Đủ người',
  'Store đóng cửa': 'Đóng cửa',
}

function Change({ v }: { v: number | null }) {
  if (v === null) return null
  const up = v >= 0
  return <span className={`rb-delta ${up ? 'up' : 'down'}`}>{up ? '▲' : '▼'} {fmt(Math.abs(v) * 100, 1)}%</span>
}

function SkillTag({ e }: { e?: BoardEmployee }) {
  const top = topLevel(e)
  const tip = (
    <div className="rb-skill-tip">
      <b>Proficiency (6 quầy)</b>
      {STATIONS.map((s) => {
        const v = e?.[s.key] as number | null | undefined
        return (
          <div key={s.key}>
            <span>{s.label}</span>
            <span className={`lv ${v ? `lv-${v}` : 'lv-none'}`}>{v ?? '—'}</span>
          </div>
        )
      })}
      <small>Chưa đánh giá = engine tính level 1</small>
    </div>
  )
  return (
    <Tooltip title={tip}>
      <span className={`rb-skill ${top ? `lv-${top}` : 'lv-none'}`}>{top ? `Mức ${top}` : 'Chưa ĐG'}</span>
    </Tooltip>
  )
}

function Cell({ d }: { d?: RosterDay }) {
  if (!d) return <span className="rb-off">–</span>
  switch (d.dayType) {
    case 'Làm': {
      const tip = [`${d.startTime} – ${d.endTime} (${fmt(d.hours, 1)}h)`, d.shiftCode && `Mã ca ${d.shiftCode}`, d.shiftRole,
        d.skillNote && `Thiếu skill: ${d.skillNote}`, d.note, d.isManual && `Sửa tay bởi ${d.editedBy ?? '?'}`, 'Bấm để sửa ca']
        .filter(Boolean).join(' · ')
      return (
        <Tooltip title={tip}>
          <div className={`rb-chip sh-${shiftTone(d.startTime)} ${d.isManual ? 'manual' : ''}`}>
            {d.skillNote && <i className="rb-gap" />}
            {d.isManual && <i className="rb-manual" title={`Sửa tay bởi ${d.editedBy ?? '?'}`}>✎</i>}
            <b>{d.startTime} - {d.endTime}</b>
            <small>{d.shiftCode ?? ''}{d.shiftRole ? ` · ${d.shiftRole}` : ''}</small>
          </div>
        </Tooltip>
      )
    }
    case 'Nghỉ phép':
      return <div className="rb-chip sh-al"><b>Nghỉ phép</b><small>AL</small></div>
    case 'Đi hỗ trợ':
      return (
        <Tooltip title={`${d.note ?? ''} Giờ công tính cho store nhận.`}>
          <div className="rb-chip sh-away"><b>Đi hỗ trợ</b><small>Tại {d.supportStore ?? '?'}</small></div>
        </Tooltip>
      )
    case 'Ở store gốc':
      return <Tooltip title={d.note}><span className="rb-off">Ở store gốc</span></Tooltip>
    default: {
      const r = d.offReason ?? (d.dayType === 'OFF' ? 'OFF tuần' : '')
      return (
        <Tooltip title={`${d.offReason ?? d.dayType}${d.isManual ? ` · sửa tay bởi ${d.editedBy ?? '?'}` : ''} · bấm để thêm ca`}>
          <span className={`rb-off ${r === 'OFF bận' ? 'busy' : ''}`}>{OFF_LABEL[r] ?? (d.dayType === 'OFF' ? 'OFF' : '–')}{d.isManual ? ' ✎' : ''}</span>
        </Tooltip>
      )
    }
  }
}

/** Ca sáng = bắt đầu trước 14:00 (gồm ca giữa của màu chip), ca chiều = từ 14:00; đếm người làm ca tại store này trong ngày. */
const PM_FROM = 14 * 60
const isPmShift = (start: string) => {
  const [h, m] = start.split(':').map(Number)
  return h * 60 + m >= PM_FROM
}

function DayHead({ date, wd, s, b, hourly, week, isToday, rows }: {
  date: string; wd: string; s?: DaySummary; b?: BoardDay; hourly: HourCoverage[]; week: ScheduleWeek; isToday: boolean; rows: BoardRow[]
}) {
  const wx = weatherInfo(b?.weatherCode)
  const ev = eventLabel(b?.dayType, b?.eventKey)
  const fc = s?.forecastTc ?? null
  const act = b?.actualTc ?? null
  const diff = fc && act !== null ? (act - fc) / fc : null
  const hours = (s?.regularHours ?? 0) + (s?.trainingHours ?? 0)
  const needPeak = Math.max(0, ...hourly.map((h) => h.neededStaff))
  const schedPeak = Math.max(0, ...hourly.map((h) => h.scheduledStaff))
  const inBand = s?.tcphInTarget
  const starts = rows.map((r) => r.days[date]).filter((x) => x?.dayType === 'Làm' && x.startTime).map((x) => x!.startTime!)
  const pm = starts.filter(isPmShift).length
  const am = starts.length - pm
  return (
    <div className={`rb-dayhd ${isToday ? 'today' : ''}`}>
      <div className="rb-dayhd-top">
        <b>{wd}, {ddmm(date)}</b>
        {wx && (
          <Tooltip title={`${wx.label} · ${fmt(b?.tempMin, 0)}–${fmt(b?.tempMax, 0)}°C · mưa ${fmt(b?.precipMm, 1)} mm`
            + (b?.precipProbMax !== null && b?.precipProbMax !== undefined ? ` (${b.precipProbMax}%)` : '')}>
            <span className="rb-wx">{wx.icon}<small>{fmt(b?.tempMax, 0)}°</small></span>
          </Tooltip>
        )}
      </div>
      <div className="rb-ev">{ev ? <span className={`rb-evchip ${ev.tone}`}>{ev.label}</span> : null}</div>
      <Tooltip title="TC dự báo / TC thực tế (bill) · % lệch thực tế so với dự báo">
        <div className="rb-tc">
          <u>{fmt(fc)}</u> / {act === null ? '—' : fmt(act)}
          {diff !== null && <span className={diff >= 0 ? 'pos' : 'neg'}> {diff >= 0 ? '+' : '−'}{fmt(Math.abs(diff) * 100, 1)}%</span>}
        </div>
      </Tooltip>
      <Tooltip title={`TCPH ngày · giờ công (khung ${fmt(s?.targetHoursMin, 0)}–${fmt(s?.targetHoursMax, 0)}h; TCPH ${fmt(week.tcphMin, 2)}–${fmt(week.tcphMax, 2)})`}>
        <div className="rb-tcph"><span className={inBand === false ? 'out' : ''}>{fmt(s?.tcph, 2)}</span> · {fmt(hours, 0)}h</div>
      </Tooltip>
      <Tooltip title={<>Ca sáng (bắt đầu trước 14:00): {am} người · Ca chiều (từ 14:00): {pm} người
        <br />Giờ cao điểm: cần {needPeak} / đã xếp {schedPeak} người</>}>
        <div className="rb-peak"><span className="am">{am}</span><span className="pm">{pm}</span></div>
      </Tooltip>
    </div>
  )
}

export function BoardTable(p: Props) {
  const { week, dates, rows } = p
  const bandMin = dates.reduce((a, d) => a + (p.daySummary[d]?.targetHoursMin ?? 0), 0)
  const bandMax = dates.reduce((a, d) => a + (p.daySummary[d]?.targetHoursMax ?? 0), 0)
  const hours = week.laborHours ?? 0
  const inBand = hours >= bandMin - 0.01 && hours <= bandMax + 0.01
  const period = p.periodStart ? `${dm(p.periodStart)}–${dm(p.periodEnd)}` : ''

  const body: ReactNode[] = []
  for (const g of GROUPS) {
    const list = rows.filter((r) => r.group === g.key)
    body.push(
      <tr key={`g-${g.key}`} className={`rb-group g-${g.key}`}>
        <th colSpan={dates.length + 1}>
          <Tooltip title={g.hint}><span>{g.label}</span></Tooltip>
          <small>{list.length} người · {fmt(list.reduce((a, r) => a + r.weekHours, 0), 0)}h</small>
        </th>
      </tr>,
    )
    if (!list.length) {
      body.push(<tr key={`e-${g.key}`} className="rb-empty"><td className="rb-name" /><td colSpan={dates.length}>Không có nhân viên</td></tr>)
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
                  {fmt(r.weekHours, 0)}h / {r.weekDays} ngày
                  {period && <span> · kỳ {period}: {fmt(r.skill?.periodHours ?? 0, 0)}h / {r.skill?.periodDays ?? 0}n</span>}
                </div>
                <div className="rb-emp-meta">
                  {r.type} · {r.position}{r.laborGroup && r.laborGroup !== 'Regular' ? ` · ${r.laborGroup}` : ''}
                  <SkillTag e={r.skill} />
                  {r.home && r.home !== p.store && <span className="tag-borrowed">Từ {r.home}</span>}
                </div>
              </div>
            </div>
            </Popover>
          </td>
          {dates.map((d) => (
            <td key={d} className={`rb-cell clickable ${d === p.today ? 'today' : ''}`} onClick={() => p.onCellClick(r, d)}>
              <Cell d={r.days[d]} />
            </td>
          ))}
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
                  <label>TCPH tuần</label>
                  <b className={week.tcphInTarget === false ? 'out' : ''}>{fmt(week.weeklyTcph, 2)}</b>
                  <Change v={pctChange(week.weeklyTcph, p.prevWeek?.weeklyTcph)} />
                </div>
                <div>
                  <label>Giờ công</label>
                  <b>{fmt(hours, 0)}h</b>
                  <Change v={pctChange(week.laborHours, p.prevWeek?.laborHours)} />
                </div>
              </div>
              <div className={`rb-band ${inBand ? 'ok' : 'warn'}`}>
                {inBand ? <CheckOutlined /> : <ExclamationOutlined />} {fmt(hours, 0)}h {inBand ? 'trong' : 'ngoài'} khung {fmt(bandMin, 0)}–{fmt(bandMax, 0)}h
              </div>
              <button type="button" className="rb-link" onClick={p.onOpenForecast}><FundOutlined /> Sự kiện &amp; Dự báo</button>
            </th>
            {dates.map((d) => (
              <th key={d} className={`rb-dayth ${d === p.today ? 'today' : ''} ${d === p.selectedDay ? 'sel' : ''}`}
                onClick={() => p.onDayClick(d)} title="Bấm để xem timeline ai làm lúc nào trong ngày">
                <DayHead date={d} wd={p.weekdays[d]} s={p.daySummary[d]} b={p.board[d]} hourly={p.hourly.filter((h) => h.workDate === d)}
                  week={week} isToday={d === p.today} rows={rows} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  )
}
