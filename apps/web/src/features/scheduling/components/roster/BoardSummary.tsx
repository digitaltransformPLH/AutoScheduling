// Week totals under the board (Palexy footer): TC, giờ công, TCPH, % giờ dư / thiếu người.
import { Tooltip } from 'antd'
import type { BoardDay, DaySummary, HourCoverage, ScheduleWeek } from '../../api/client'
import { fmt } from '../../lib/format'
import { staffingGap } from '../../lib/rosterBoard'

export function BoardSummary({ week, days, board, hourly }: { week: ScheduleWeek; days: DaySummary[]; board: BoardDay[]; hourly: HourCoverage[] }) {
  const act = board.some((b) => b.actualTc !== null && b.actualTc !== undefined)
    ? board.reduce((a, b) => a + (b.actualTc ?? 0), 0)
    : null
  const fc = week.forecastTc ?? days.reduce((a, d) => a + (d.forecastTc ?? 0), 0)
  const gap = staffingGap(hourly)
  const noMgr = days.reduce((a, d) => a + (d.hoursWithoutManager ?? 0), 0)
  const items = [
    { label: 'TC dự báo', value: fmt(fc), tip: 'Tổng TC dự báo trong giờ mở cửa' },
    { label: 'TC thực tế', value: act === null ? '—' : fmt(act), tip: act === null ? 'Chưa có TC thực tế' : `Lệch ${fmt(((act - fc) / fc) * 100, 1)}% so với dự báo` },
    { label: 'Giờ công', value: `${fmt(week.laborHours, 0)}h`, tip: `Gồm ${fmt(week.nsoHours ?? 0, 0)}h NSO` },
    { label: 'TCPH tuần', value: fmt(week.weeklyTcph, 2), tip: `Khung ${fmt(week.tcphMin, 2)}–${fmt(week.tcphMax, 2)} (target ${fmt(week.tcphTarget, 2)})` },
    { label: '% giờ dư người', value: gap.overPct === null ? '—' : `${fmt(gap.overPct * 100, 1)}%`, tip: `${fmt(gap.overHours)} giờ-người xếp vượt số cần` },
    { label: '% giờ thiếu người', value: gap.underPct === null ? '—' : `${fmt(gap.underPct * 100, 1)}%`, tip: `${fmt(gap.underHours)} giờ-người còn thiếu so với số cần` },
    { label: 'Giờ thiếu quản lý', value: `${fmt(noMgr)}h`, tip: 'Số giờ mở cửa không có quản lý trong ca' },
  ]
  return (
    <div className="rb-summary">
      {items.map((x) => (
        <Tooltip key={x.label} title={x.tip}>
          <div className="rb-sum"><label>{x.label}</label><b>{x.value}</b></div>
        </Tooltip>
      ))}
    </div>
  )
}
