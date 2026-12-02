// Weekly trend charts (like Palexy reports): Transactions per Labor hour, Scheduled Paid Labor Hours, Transactions.
// Weeks without a schedule only have TC (forecast / actual bills); labour and TPLH need a schedule.
import { Empty, Spin } from 'antd'
import ReactECharts from 'echarts-for-react'
import type { WeekTrend } from '../../api/client'
import { ddmm, fmt, isoWeek } from '../../lib/format'
import { fontFamily, plh } from '../../theme/tokens'

type Props = {
  data?: WeekTrend[]; loading: boolean; week: string; tcphMin?: number | null; tcphMax?: number | null; tcphTarget?: number | null
  /** one chart per row, full width (báo cáo Khu vực) */
  stacked?: boolean
}

const base = (labels: string[], sel: number) => ({
  textStyle: { fontFamily },
  grid: { left: 44, right: 52, top: 40, bottom: 46 },
  legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { color: plh.muted, fontSize: 11 } },
  tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => (v === null || v === undefined ? '—' : fmt(v, Number.isInteger(v) ? 0 : 2)) },
  xAxis: {
    type: 'category',
    data: labels,
    axisTick: { show: false },
    axisLabel: {
      color: plh.text, fontSize: 10.5, interval: 0,
      formatter: (v: string, i: number) => (i === sel ? `{sel|${v}}` : v),
      rich: { sel: { color: plh.green, fontWeight: 800, fontSize: 10.5 } },
    },
  },
  // y from 0: small differences stay small on screen
  yAxis: { type: 'value', min: 0, splitLine: { lineStyle: { color: plh.warm } }, axisLabel: { color: plh.muted, fontSize: 10.5 } },
})

const ACTUAL = plh.overText   // "thực tế" lines: dark blue (red reads as bad)

/** Points with a value label; the label goes above when this line is the higher one at that week, below otherwise. */
const pts = (values: (number | null)[], other: (number | null)[], digits: number, color: string) =>
  values.map((v, i) => (v === null ? null : {
    value: v,
    label: { show: true, position: other[i] !== null && other[i]! > v ? 'bottom' : 'top', color, fontWeight: 700, fontSize: 10.5,
             formatter: () => fmt(v, digits) },
  }))

const endLabel = (text: string) => ({ show: true, formatter: text, color: plh.muted, fontSize: 10.5, fontWeight: 700 })

const selMark = (sel: number, labels: string[]) =>
  sel < 0 ? undefined : { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: plh.green, type: 'dashed', width: 1 }, data: [{ xAxis: labels[sel] }] }

export function WeeklyTrends({ data, loading, week, tcphMin, tcphMax, tcphTarget, stacked = false }: Props) {
  if (loading) return <div className="card"><Spin /></div>
  if (!data?.length) return <div className="card"><Empty description="Chưa có dữ liệu theo tuần" /></div>
  const labels = data.map((d) => `T${isoWeek(d.weekStart)}\n${ddmm(d.weekStart)}`)
  const sel = data.findIndex((d) => d.weekStart === week)
  const full = (d: WeekTrend) => d.actualDays >= 7
  const actual = data.map((d) => (full(d) ? d.actualTc ?? null : null))

  const plan = data.map((d) => d.tcph ?? null)
  const real = data.map((d) => d.actualTcph ?? null)
  const tplh = {
    ...base(labels, sel),
    series: [
      { name: 'TPLH theo lịch (TC dự báo)', type: 'line', data: pts(plan, real, 2, plh.dkgreen), connectNulls: true, symbolSize: 7,
        lineStyle: { color: plh.green, width: 2 }, itemStyle: { color: plh.green }, markLine: selMark(sel, labels),
        markArea: tcphMin && tcphMax ? { silent: true, itemStyle: { color: plh.tintGreen, opacity: 0.6 },
          label: { show: true, position: 'insideTopLeft', color: plh.muted, fontSize: 10, formatter: `Khung ${fmt(tcphMin, 2)}–${fmt(tcphMax, 2)}` },
          data: [[{ yAxis: tcphMin }, { yAxis: tcphMax }]] } : undefined },
      { name: 'TPLH thực tế (bill thực / giờ lịch)', type: 'line', data: pts(real, plan, 2, ACTUAL), connectNulls: true, symbolSize: 7,
        lineStyle: { color: ACTUAL, width: 2 }, itemStyle: { color: ACTUAL } },
      ...(tcphTarget ? [{ name: 'Target', type: 'line', data: data.map(() => tcphTarget), symbol: 'none',
        lineStyle: { color: plh.muted, width: 1, type: 'dashed' }, itemStyle: { color: plh.muted }, endLabel: endLabel(fmt(tcphTarget, 2)) }] : []),
    ],
  }

  const target = (d: WeekTrend) => d.tcphTarget ?? tcphTarget ?? null
  const totalHours = data.map((d) => (d.hasSchedule ? (d.laborHours ?? 0) + (d.nsoHours ?? 0) + (d.alHours ?? 0) : null))
  const targetHours = data.map((d) => { const t = target(d); const fc = d.scheduledForecastTc ?? d.forecastTc
    return t && fc && (d.hasSchedule || d.scheduledForecastTc == null) ? Math.round(fc / t) : null })
  const hours = {
    ...base(labels, sel),
    series: [
      { name: 'Tổng giờ công', type: 'line', data: pts(totalHours, targetHours, 0, plh.dkgreen), connectNulls: true, symbolSize: 7,
        lineStyle: { color: plh.green, width: 2 }, itemStyle: { color: plh.green }, markLine: selMark(sel, labels) },
      { name: 'Target', type: 'line', data: pts(targetHours, totalHours, 0, plh.muted), connectNulls: true, symbolSize: 5,
        lineStyle: { color: plh.muted, width: 2, type: 'dashed' }, itemStyle: { color: plh.muted } },
    ],
  }

  const fc = data.map((d) => (d.forecastTc === null || d.forecastTc === undefined ? null : Math.round(d.forecastTc)))
  const tc = {
    ...base(labels, sel),
    series: [
      { name: 'TC dự báo', type: 'line', data: pts(fc, actual, 0, plh.dkgreen), connectNulls: true, symbolSize: 7,
        lineStyle: { color: plh.green, width: 2 }, itemStyle: { color: plh.green }, markLine: selMark(sel, labels) },
      { name: 'TC thực tế', type: 'line', data: pts(actual, fc, 0, ACTUAL), connectNulls: true, symbolSize: 7,
        lineStyle: { color: ACTUAL, width: 2 }, itemStyle: { color: ACTUAL } },
    ],
  }

  const charts = [
    { title: 'Xu hướng Transactions per Labor hours', sub: 'TC / giờ công theo lịch · vùng xanh = khung TCPH', option: tplh },
    { title: 'Xu hướng Scheduled Paid Labor Hours', sub: 'Tổng giờ công theo lịch (gồm NSO, phép) · nét đứt = target = TC dự báo ÷ TCPH target', option: hours },
    { title: 'Xu hướng Transaction', sub: 'Bill dự báo và thực tế theo tuần (tuần chưa đủ 7 ngày không vẽ thực tế)', option: tc },
  ]
  return (
    <section className={`trend-row ${stacked ? 'stacked' : ''}`}>
      {charts.map((c) => (
        <div key={c.title} className="card">
          <div className="card-head"><div><div className="card-title">{c.title}</div><div className="card-sub">{c.sub}</div></div></div>
          <ReactECharts option={c.option} style={{ height: stacked ? 300 : 260 }} notMerge />
        </div>
      ))}
    </section>
  )
}
