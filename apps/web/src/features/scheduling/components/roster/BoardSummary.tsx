// Week totals under the board (Palexy footer): TC, giờ công, COL %, số NV / giờ công FT-PT, TCPH, % giờ dư / thiếu người.
import { Tooltip } from 'antd'
import type { BoardDay, DaySummary, HourCoverage, ScheduleWeek } from '../../api/client'
import { fmt, fmtMillion } from '../../lib/format'
import { staffingGap } from '../../lib/rosterBoard'
import type { BoardRow } from './BoardTable'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = { week: ScheduleWeek; days: DaySummary[]; board: BoardDay[]; hourly: HourCoverage[]; rows: BoardRow[] }

/** FT / PT theo hình thức làm việc (FT gồm quản lý); gồm NSO Training và người mượn (giờ công tính cho store này). */
function byType(rows: BoardRow[]) {
  const x = { ft: { n: 0, h: 0, mgr: 0, nso: 0, support: 0 }, pt: { n: 0, h: 0, mgr: 0, nso: 0, support: 0 } }
  for (const r of rows) {
    const k = r.type === 'FT' ? x.ft : x.pt
    k.n += 1
    k.h += r.weekHours
    if (r.group === 'manager') k.mgr += 1
    if (r.group === 'nso') k.nso += 1
    if (r.group === 'support') k.support += 1
  }
  return x
}

export function BoardSummary({ week, days, board, hourly, rows }: Props) {
  const { t } = useI18n()
  const ty = byType(rows)
  const mix = (k: { mgr: number; nso: number; support: number }) =>
    [k.mgr && t('{n} quản lý', { n: k.mgr }), k.nso && t('{n} NSO Training', { n: k.nso }), k.support && t('{n} người hỗ trợ', { n: k.support })]
      .filter(Boolean).join(', ')
  const totalH = ty.ft.h + ty.pt.h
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
    {
      label: 'COL %',
      value: week.estLaborCostPct == null ? '—' : `${fmt(week.estLaborCostPct, 1)}%`,
      tip: week.estLaborCost == null
        ? t('Chưa có đơn giá nhân sự')
        : <>
            <div><b>{t('COL ước tính: {v}', { v: fmtMillion(week.estLaborCost) })}</b>
              {week.estRevenue != null && <> · {t('doanh thu dự báo {v}', { v: fmtMillion(week.estRevenue) })}</>}</div>
            <div>{t('Chi phí nhân sự ước tính = giờ công theo lịch (gồm phép có lương) × đơn giá giờ của store')}</div>
            {week.estLaborCostPct == null && <div>{t('Chưa có doanh thu dự báo để tính %')}</div>}
          </>,
    },
    {
      label: 'Nhân viên FT / PT',
      value: `${ty.ft.n} / ${ty.pt.n}`,
      tip: <>
        <div>{t('FT {n} người', { n: ty.ft.n })}{mix(ty.ft) && ` (${mix(ty.ft)})`}</div>
        <div>{t('PT {n} người', { n: ty.pt.n })}{mix(ty.pt) && ` (${mix(ty.pt)})`}</div>
        <div>{t('Nhân viên trong lịch tuần, theo hình thức làm việc')}</div>
      </>,
    },
    {
      label: 'Giờ công FT / PT',
      value: `${fmt(ty.ft.h, 0)}h / ${fmt(ty.pt.h, 0)}h`,
      tip: totalH > 0
        ? t('FT {a}% · PT {b}% giờ làm theo lịch (gồm NSO Training và người hỗ trợ, không gồm phép)', {
            a: fmt((ty.ft.h / totalH) * 100, 0), b: fmt((ty.pt.h / totalH) * 100, 0) })
        : t('Chưa có giờ làm'),
    },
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
