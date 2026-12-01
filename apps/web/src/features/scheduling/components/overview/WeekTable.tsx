// Exact numbers behind the weekly trend charts (one row per week), with a CSV export.
// Store page: one store; area page: totals of the stores (TCPH / target over the scheduled stores only).
import { DownloadOutlined } from '@ant-design/icons'
import { Button, Table, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { WeekTrend } from '../../api/client'
import { downloadCsv } from '../../lib/csv'
import { addDays, ddmm, fmt, fmtMillion, isoWeek } from '../../lib/format'

type Props = { data?: WeekTrend[]; week: string; title?: string; fileName: string; area?: boolean }

const pct = (a?: number | null, b?: number | null) => (a == null || !b ? null : (100 * (a - b)) / b)
const hoursTarget = (d: WeekTrend) => {
  const fc = d.scheduledForecastTc ?? (d.hasSchedule ? d.forecastTc : null)
  return fc && d.tcphTarget ? fc / d.tcphTarget : null
}
const full = (d: WeekTrend) => d.actualDays >= 7

export function WeekTable({ data, week, title = 'Số liệu theo tuần', fileName, area = false }: Props) {
  const rows = (data ?? []).filter((d) => d.weekStart <= addDays(week, 28))
  const inBand = (v?: number | null, d?: WeekTrend) => v != null && d?.tcphMin != null && d.tcphMax != null && v >= d.tcphMin && v <= d.tcphMax
  const tcphCell = (v: number | null | undefined, d: WeekTrend) =>
    v == null ? '—' : <b style={{ color: inBand(v, d) ? 'var(--brand)' : 'var(--rust)' }}>{fmt(v, 2)}</b>

  const columns: ColumnsType<WeekTrend> = [
    { title: 'Tuần', dataIndex: 'weekStart', fixed: 'left', width: 120,
      render: (w: string) => <span style={{ fontWeight: w === week ? 800 : 500 }}>T{isoWeek(w)} · {ddmm(w)}–{ddmm(addDays(w, 6))}</span> },
    ...(area ? [{ title: 'Store có lịch', key: 'sched', align: 'right' as const, width: 90,
      render: (_: unknown, d: WeekTrend) => `${d.scheduledStores ?? 0}/${d.storeCount ?? 0}` }] : []),
    { title: 'TC', children: [
      { title: 'Dự báo', dataIndex: 'forecastTc', align: 'right', width: 80, render: (v) => fmt(v) },
      { title: 'Thực tế', key: 'act', align: 'right', width: 80,
        render: (_, d) => (d.actualTc == null ? '—' : <Tooltip title={full(d) ? '' : `Mới có ${d.actualDays}/7 ngày`}>
          <span style={{ color: full(d) ? undefined : 'var(--muted)' }}>{fmt(d.actualTc)}{full(d) ? '' : '*'}</span></Tooltip>) },
      { title: 'TT vs DB', key: 'dev', align: 'right', width: 76,
        render: (_, d) => { const v = full(d) ? pct(d.actualTc, d.forecastTc) : null
          return v == null ? '—' : <span style={{ color: Math.abs(v) > 10 ? 'var(--rust)' : undefined }}>{v > 0 ? '+' : ''}{fmt(v, 1)}%</span> } },
    ] },
    { title: 'Giờ công theo lịch', children: [
      { title: 'Regular', dataIndex: 'regularHours', align: 'right', width: 74, render: (v) => fmt(v) },
      { title: 'Training', dataIndex: 'trainingHours', align: 'right', width: 74, render: (v) => fmt(v) },
      { title: 'NSO', dataIndex: 'nsoHours', align: 'right', width: 60, render: (v) => fmt(v) },
      { title: 'Phép', dataIndex: 'alHours', align: 'right', width: 60, render: (v) => fmt(v) },
      { title: 'Target', key: 'target', align: 'right', width: 70, render: (_, d) => (d.hasSchedule ? fmt(hoursTarget(d)) : '—') },
    ] },
    { title: 'TCPH', children: [
      { title: 'Theo lịch', key: 'tcph', align: 'right', width: 76, render: (_, d) => tcphCell(d.tcph, d) },
      { title: 'Thực tế', key: 'atcph', align: 'right', width: 70, render: (_, d) => tcphCell(d.actualTcph, d) },
      { title: 'Target', dataIndex: 'tcphTarget', align: 'right', width: 66, render: (v) => fmt(v, 2) },
    ] },
    { title: 'Đủ người', dataIndex: 'staffCoveragePct', align: 'right', width: 76, render: (v) => (v == null ? '—' : `${fmt(v)}%`) },
    { title: 'Chi phí NS ước tính', key: 'cost', align: 'right', width: 120,
      render: (_, d) => (d.estLaborCost == null ? '—' : `${fmtMillion(d.estLaborCost)}${d.estLaborCostPct == null ? '' : ` · ${fmt(d.estLaborCostPct, 1)}%`}`) },
  ]

  const exportCsv = () =>
    downloadCsv(`${fileName}.csv`,
      ['Tuần', 'Từ ngày', ...(area ? ['Store có lịch', 'Số store'] : []), 'TC dự báo', 'TC thực tế', 'Số ngày có TC thực tế',
        'TT vs DB (%)', 'Giờ Regular', 'Giờ Training', 'Giờ NSO', 'Giờ phép', 'Giờ công target', 'TCPH theo lịch', 'TCPH thực tế',
        'TCPH target', 'Đủ người (%)', 'Chi phí NS ước tính (VND)', 'Chi phí / doanh thu (%)'],
      rows.map((d) => [isoWeek(d.weekStart), d.weekStart, ...(area ? [d.scheduledStores, d.storeCount] : []), d.forecastTc, d.actualTc,
        d.actualDays, full(d) ? pct(d.actualTc, d.forecastTc) : null, d.regularHours, d.trainingHours, d.nsoHours, d.alHours,
        d.hasSchedule ? hoursTarget(d) : null, d.tcph, d.actualTcph, d.tcphTarget, d.staffCoveragePct, d.estLaborCost, d.estLaborCostPct]))

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <div>
          <div className="card-title">{title}</div>
          <div className="card-sub">
            TCPH xanh = trong khung target ± 5% · TC thực tế có * = tuần chưa đủ 7 ngày (không so với dự báo) · ô trống = chưa có lịch / dữ liệu, không tính là 0
          </div>
        </div>
        <Button size="small" icon={<DownloadOutlined />} onClick={exportCsv} disabled={!rows.length}>Xuất Excel (.csv)</Button>
      </div>
      <Table<WeekTrend> size="small" rowKey="weekStart" columns={columns} dataSource={rows} pagination={false} bordered
        scroll={{ x: 'max-content' }}
        rowClassName={(d) => (d.weekStart === week ? 'row-selected-week' : '')} />
    </div>
  )
}
