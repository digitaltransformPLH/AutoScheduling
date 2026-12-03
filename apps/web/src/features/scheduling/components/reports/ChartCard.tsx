// Small line / bar chart card used by the reports of the "Lịch làm việc" page (PLH colours, Manrope).
import ReactECharts from 'echarts-for-react'
import { fmt } from '../../lib/format'
import { fontFamily, plh } from '../../theme/tokens'
import { useI18n } from '../../../../shared/i18n/I18nContext'

export type Series = {
  name: string
  data: (number | null)[]
  color: string
  type?: 'line' | 'bar'
  dashed?: boolean
  /** value labels on the points / bars */
  labels?: boolean
}

type Props = {
  title: string
  sub?: string
  categories: string[]
  series: Series[]
  digits?: number
  /** index of the selected category (bold axis label + dashed marker) */
  sel?: number
  height?: number
  /** shaded band (e.g. TCPH min-max) */
  band?: { min?: number | null; max?: number | null; label?: string }
  /** y axis starts at 0 (hours / TC); false = fit to data (TCPH) */
  fromZero?: boolean
}

export function ChartCard({ title, sub, categories, series, digits = 0, sel = -1, height = 240, band, fromZero = true }: Props) {
  const { t } = useI18n()
  const values = series.flatMap((s) => s.data).filter((v): v is number => v != null)
  const lo = Math.min(...values, band?.min ?? Infinity)
  const hi = Math.max(...values, band?.max ?? -Infinity)
  const pad = Number.isFinite(lo) && Number.isFinite(hi) ? Math.max((hi - lo) * 0.25, 0.2) : 0
  const option = {
    textStyle: { fontFamily },
    grid: { left: 44, right: 18, top: 36, bottom: 30 },
    legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { color: plh.muted, fontSize: 11 } },
    tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => (v == null ? '—' : fmt(v, digits)) },
    xAxis: {
      type: 'category', data: categories, axisTick: { show: false },
      axisLabel: {
        color: plh.text, fontSize: 10.5, interval: 0,
        formatter: (v: string, i: number) => (i === sel ? `{sel|${v}}` : v),
        rich: { sel: { color: plh.green, fontWeight: 800, fontSize: 10.5 } },
      },
    },
    yAxis: {
      type: 'value', splitLine: { lineStyle: { color: plh.warm } }, axisLabel: { color: plh.muted, fontSize: 10.5 },
      ...(fromZero ? { min: 0 } : Number.isFinite(lo) ? { min: Math.floor((lo - pad) * 10) / 10, max: Math.ceil((hi + pad) * 10) / 10 } : {}),
    },
    series: series.map((s, idx) => ({
      name: s.name,
      type: s.type ?? 'line',
      data: s.data,
      connectNulls: true,
      smooth: false,
      symbolSize: 6,
      barMaxWidth: 22,
      itemStyle: { color: s.color },
      lineStyle: { color: s.color, width: 2, type: s.dashed ? 'dashed' : 'solid' },
      label: s.labels === false ? undefined : {
        show: true, position: 'top', color: s.color, fontSize: 10, fontWeight: 700,
        formatter: (p: { value: number | null }) => (p.value == null ? '' : fmt(p.value, digits)),
      },
      ...(idx === 0 && band && band.min != null && band.max != null ? {
        markArea: { silent: true, itemStyle: { color: plh.tintGreen, opacity: 0.6 },
          label: { show: !!band.label, position: 'insideTopRight', color: plh.muted, fontSize: 10, formatter: band.label ?? '' },
          data: [[{ yAxis: band.min }, { yAxis: band.max }]] },
      } : {}),
      ...(idx === 0 && sel >= 0 ? {
        markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: plh.green, type: 'dashed', width: 1 },
          data: [{ xAxis: categories[sel] }] },
      } : {}),
    })),
  }
  return (
    <div className="card rp-chart">
      <div className="card-title">{title}</div>
      {sub && <div className="card-sub">{sub}</div>}
      {values.length ? <ReactECharts option={option} style={{ height }} notMerge /> : <div className="rp-empty">{t('Chưa có dữ liệu')}</div>}
    </div>
  )
}
