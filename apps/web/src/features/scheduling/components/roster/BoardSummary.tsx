// Week totals under the board (Palexy footer): TC, giờ công, TCPH, % giờ dư / thiếu người.
import { Tooltip } from 'antd'
import type { BoardDay, DaySummary, HourCoverage, ScheduleWeek } from '../../api/client'
import { fmt } from '../../lib/format'
import { staffingGap } from '../../lib/rosterBoard'
import { useI18n } from '../../../../shared/i18n/I18nContext'

export function BoardSummary({ week, days, board, hourly }: { week: ScheduleWeek; days: DaySummary[]; board: BoardDay[]; hourly: HourCoverage[] }) {
  const { t } = useI18n()
  const act = board.some((b) => b.actualTc !== null && b.actualTc !== undefined)
    ? board.reduce((a, b) => a + (b.actualTc ?? 0), 0)
    : null
  const fc = week.forecastTc ?? days.reduce((a, d) => a + (d.forecastTc ?? 0), 0)
  const gap = staffingGap(hourly)
  const noMgr = days.reduce((a, d) => a + (d.hoursWithoutManager ?? 0), 0)
  const items = [
    { label: 'TC dự báo', value: fmt(fc), tip: t('Tổng TC dự báo trong giờ mở cửa') },
    { label: 'TC thực tế', value: act === null ? '—' : fmt(act), tip: act === null ? t('Chưa có TC thực tế') : t('Lệch {p}% so với dự báo', { p: fmt(((act - fc) / fc) * 100, 1) }) },
    { label: 'Giờ công', value: `${fmt(week.laborHours, 0)}h`, tip: t('Gồm {h}h NSO', { h: fmt(week.nsoHours ?? 0, 0) }) },
    { label: 'TCPH tuần', value: fmt(week.weeklyTcph, 2), tip: t('Khung {a}–{b} (target {c})', { a: fmt(week.tcphMin, 2), b: fmt(week.tcphMax, 2), c: fmt(week.tcphTarget, 2) }) },
    { label: '% giờ dư người', value: gap.overPct === null ? '—' : `${fmt(gap.overPct * 100, 1)}%`, tip: t('{h} giờ-người xếp vượt số cần', { h: fmt(gap.overHours) }) },
    { label: '% giờ thiếu người', value: gap.underPct === null ? '—' : `${fmt(gap.underPct * 100, 1)}%`, tip: t('{h} giờ-người còn thiếu so với số cần', { h: fmt(gap.underHours) }) },
    { label: 'Giờ thiếu quản lý', value: `${fmt(noMgr)}h`, tip: t('Số giờ mở cửa không có quản lý trong ca') },
  ]
  return (
    <div className="rb-summary">
      {items.map((x) => (
        <Tooltip key={x.label} title={x.tip}>
          <div className="rb-sum"><label>{t(x.label)}</label><b>{x.value}</b></div>
        </Tooltip>
      ))}
    </div>
  )
}
