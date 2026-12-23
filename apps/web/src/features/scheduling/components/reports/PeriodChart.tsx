// Chart of the MTW (weeks) and YTW (payroll periods) reports [23-Dec-2026, Thanh]: bars = sales, TC, cups; lines = labor hours,
// CPCH, COL %. Two panels on one x axis, since the measures have different scales. ADS = a line over the sales bars, on a hidden
// axis of its own (the values are written on the points).
import ReactECharts from 'echarts-for-react'
import { fmt } from '../../lib/format'
import { ads, type Agg, colShown, cpch } from '../../lib/report'

type T = (vi: string, p?: Record<string, string | number>) => string

/** salesUnit 'tỷ' for a whole area (sales of ~280 stores). */
export function PeriodChart({ points, t, salesUnit = 'tr' }: { points: { label: string; a: Agg }[]; t: T; salesUnit?: 'tr' | 'tỷ' }) {
  const salesName = salesUnit === 'tr' ? t('Sales (tr)') : t('Sales (tỷ)')
  const div = salesUnit === 'tr' ? 1e6 : 1e9
  const digits = salesUnit === 'tr' ? 1 : 2
  const vals = (get: (a: Agg) => number | null, d: number) => points.map((p) => { const v = get(p.a); return v === null ? null : +v.toFixed(d) })
  const x = points.map((p) => p.label)
  const bar = (name: string, color: string, yAxisIndex: number, unit: string, d: number, data: (number | null)[]) => ({
    name, type: 'bar', color, xAxisIndex: 0, yAxisIndex, data, barMaxWidth: 34, tooltip: { valueFormatter: (v: number | null) => (v == null ? '—' : `${fmt(v, d)}${unit}`) },
  })
  const line = (name: string, color: string, yAxisIndex: number, unit: string, d: number, data: (number | null)[]) => ({
    name, type: 'line', color, xAxisIndex: 1, yAxisIndex, data, symbolSize: 7, tooltip: { valueFormatter: (v: number | null) => (v == null ? '—' : `${fmt(v, d)}${unit}`) },
  })
  const hours = t('Giờ công')
  const option = {
    tooltip: { trigger: 'axis' },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    legend: { top: 0 },
    grid: [{ left: 70, right: 80, top: 54, height: 150 }, { left: 70, right: 80, top: 252, height: 130 }],
    xAxis: [
      { type: 'category', gridIndex: 0, data: x, axisLabel: { show: false }, axisTick: { show: false } },
      { type: 'category', gridIndex: 1, data: x },
    ],
    yAxis: [
      { type: 'value', gridIndex: 0, name: salesName },
      { type: 'value', gridIndex: 0, name: `TC / ${t('Số ly')}`, splitLine: { show: false } },
      { type: 'value', gridIndex: 1, name: `${hours} (h)` },
      { type: 'value', gridIndex: 1, name: 'CPCH / COL %', splitLine: { show: false } },
      { type: 'value', gridIndex: 0, show: false, min: 0, max: (v: { max: number }) => v.max * 1.12 },
    ],
    series: [
      bar(salesName, '#A5D6A7', 0, ` ${salesUnit}`, digits, vals((a) => (a.sales === null ? null : a.sales / div), digits)),
      bar('TC', '#90CAF9', 1, '', 0, vals((a) => a.tc, 0)),
      bar(t('Số ly'), '#FFCC80', 1, '', 0, vals((a) => a.cups, 0)),
      {
        ...line('ADS', '#6A1B9A', 4, ` ${t('tr/ngày')}`, 1, vals((a) => { const x = ads(a); return x === null ? null : x / 1e6 }, 1)), xAxisIndex: 0, z: 5,
        label: { show: true, position: 'top', fontSize: 11, fontWeight: 700, color: '#6A1B9A', textBorderColor: '#fff', textBorderWidth: 3, formatter: (p: { value: number | null }) => (p.value == null ? '' : fmt(p.value, 1)) },
      },
      line(hours, '#2E7D32', 2, 'h', 1, vals((a) => a.hours, 1)),
      line('CPCH', '#1565C0', 3, '', 2, vals(cpch, 2)),
      line('COL %', '#E65100', 3, '%', 1, vals(colShown, 1)),
    ],
  }
  return <ReactECharts option={option} style={{ height: 430, marginTop: 14 }} notMerge />
}
