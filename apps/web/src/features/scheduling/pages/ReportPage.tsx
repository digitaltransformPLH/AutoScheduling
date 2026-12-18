// Trang "Báo cáo" (18-Dec-2026, menu dưới Lịch làm việc; thay nút "Báo cáo" của trang lịch):
// - Kế hoạch tuần: tuần đang chọn (thực tế đến hôm qua + dự báo), W+1, W+2: sales, TC, số ly, giờ công vs target = khoảng CPCH 8–10 (số ly ÷ 10 .. ÷ 8).
//   Lệch target ở cột "Lệch so với target", biểu đồ ngày có vùng target (CPCH 10 .. 8); không gợi ý giờ. W+2 trống khi chưa có forecast.
// - MTW: các tuần của kỳ lương 26 -> 25 đến hết tuần đang chọn. YTW: các kỳ lương từ tháng 1 (26/12).
// - Giờ công = chấm công, ngày chưa có chấm công lấy giờ trên lịch (ghi nguồn). Sales chưa VAT (COL % so được với SAP).
//   COL %: tháng đã qua = chi phí SAP 641170* (sched.sap_labor_cost_monthly, chia theo giờ công), còn lại ước tính.
//   Báo cáo khác: 3 báo cáo cũ.
import { CalendarOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons'
import { Button, Empty, Select, Spin, Table, Tabs, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import ReactECharts from 'echarts-for-react'
import { useEffect, useMemo, useState } from 'react'
import type { StoreReport, WorkingTimeRow } from '../api/client'
import { useStoreReport, useStores, useWorkingTime } from '../api/hooks'
import { OtherReports } from '../components/reports/OtherReports'
import { addDays, ddmm, fmt, fmtMillion, isoWeek } from '../lib/format'
import {
  type Agg, aggregate, colPct, CPCH_MAX, CPCH_MIN, cpch, type HoursSource, overHours, overPct, payrollMonthsUpTo, payrollPeriod, pctChange, weeksIn,
} from '../lib/report'
import { GROUPS, groupOf, type GroupKey } from '../lib/rosterBoard'
import { useUrlFilters } from '../lib/useUrlFilters'
import { PageLoading } from '../../../shared/components/PageLoading'
import { useI18n } from '../../../shared/i18n/I18nContext'

type T = (vi: string, p?: Record<string, string | number>) => string

const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const signed = (v: number | null, d = 1, unit = '') => (v === null ? '—' : `${v > 0 ? '+' : ''}${fmt(v, d)}${unit}`)

function SourceTag({ s, t }: { s: HoursSource; t: T }) {
  if (!s) return null
  const label = s === 'attendance' ? t('Chấm công') : s === 'schedule' ? t('Lịch') : t('Chấm công + lịch')
  return <Tag color={s === 'attendance' ? 'green' : s === 'schedule' ? 'blue' : 'gold'} style={{ marginInlineStart: 6 }}>{label}</Tag>
}

/** COL % + where the cost comes from (SAP booked cost of past months / estimate = rate x hours). */
function ColCell({ a, t }: { a: Agg; t: T }) {
  const v = colPct(a)
  if (v === null) return <>—</>
  const s = a.costSource
  return (
    <span className="rp-diff">
      <b>{fmt(v, 1)}%</b>
      {s && <small className="rp-note">{s === 'sap' ? 'SAP' : s === 'estimate' ? t('Ước tính') : t('SAP + ước tính')}</small>}
    </span>
  )
}

/** CPCH, red outside 8-10. */
function CpchText({ a }: { a: Agg }) {
  const v = cpch(a)
  return <span className={v !== null && (v < CPCH_MIN - 1e-9 || v > CPCH_MAX + 1e-9) ? 'rp-bad' : undefined}>{fmt(v, 2)}</span>
}

/** Target hours = range CPCH 10 .. CPCH 8 of the period's cups. */
const targetText = (a: Agg) => (a.targetMin === null || a.targetMax === null ? '—' : `${fmt(a.targetMin, 0)}–${fmt(a.targetMax, 0)}h`)

/** Hours outside the target range (CPCH 8-10), on the days that have hours (a note when some days have none). */
function OverCell({ a, t }: { a: Agg; t: T }) {
  const o = overHours(a)
  if (o === null) return <>—</>
  return (
    <span className="rp-diff">
      {o === 0 ? <span className="rp-ok">{t('Trong khoảng')}</span>
        : <span className={o > 0 ? 'rp-bad' : 'rp-warn'}>{o > 0 ? t('Vượt') : t('Thiếu')} {fmt(Math.abs(o), 1)}h ({signed(overPct(a), 1, '%')})</span>}
      {a.hourDays < a.days && <small className="rp-note">{t('Tính trên {a}/{n} ngày có giờ công', { a: a.hourDays, n: a.days })}</small>}
    </span>
  )
}

/** Header of one report: title + what it covers on the left, its own filters on the right. */
/** One slim bar above a report: the period it covers (a control when it can be changed) and a short note. */
function ReportHeader({ period, note }: { period: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="rp-bar">
      <div className="rp-bar-period">{period}</div>
      {note && <div className="rp-bar-note">{note}</div>}
    </div>
  )
}

/** Store of the report, on the tab bar (same default as the other pages: first store of the user). */
function StoreSelect({ t }: { t: T }) {
  const [{ store }, setFilters] = useUrlFilters()
  const stores = useStores(false)
  useEffect(() => {
    if (!stores.data?.length) return
    if (!store || !stores.data.some((s) => s.storeCode === store)) setFilters({ store: stores.data[0].storeCode })
  }, [store, stores.data, setFilters])
  return (
    <Select className="rp-store" prefix={<span className="rp-prefix">{t('Cửa hàng')}</span>} style={{ width: 340 }}
      value={store ?? undefined} loading={stores.isLoading} showSearch optionFilterProp="label"
      onChange={(v) => setFilters({ store: v }, false)}
      options={(stores.data ?? []).map((x) => ({ value: x.storeCode, label: `${x.storeCode} · ${x.storeName}` }))} />
  )
}

const weekRange = (w: string) => `${ddmm(w)} – ${ddmm(addDays(w, 6))}/${addDays(w, 6).slice(0, 4)}`

// ---------- Kế hoạch tuần ----------

function WeekPlan({ r, week, today, t }: { r: StoreReport; week: string; today: string; t: T }) {
  const weeks = [0, 1, 2].map((i) => {
    const s = addDays(week, 7 * i)
    return { start: s, end: addDays(s, 6), a: aggregate(r.days, s, addDays(s, 6), 'forecast') }
  })
  // this week in 2 columns [DECISION 18-Dec-2026, Thanh]: the plan of the whole week (forecast + schedule) for the overview,
  // and what really happened, adding up day by day (actual sales so far, chấm công / schedule hours of those days)
  const fc = aggregate(r.days, week, addDays(week, 6), 'forecast')
  const act = aggregate(r.days, week, addDays(week, 6), 'actual')
  const lastActual = r.days.filter((d) => d.date >= week && d.date <= addDays(week, 6) && d.actualTc != null).map((d) => d.date).sort().pop()
  const noForecast = (a: Agg) => a.forecastDays === 0 && a.actualDays === 0

  type Kind = 'fc' | 'act' | 'next'
  type Col = { key: string; a: Agg; kind: Kind; title: React.ReactNode; className?: string }
  /** plan = labor rows: this week shows only the forecast, Thực tế left empty [DECISION 18-Dec-2026, Thanh] */
  type Row = { key: string; label: React.ReactNode; cell: (a: Agg, kind: Kind) => React.ReactNode; plan?: boolean }
  const sub = (a: Agg, kind: Kind, get: (x: Agg) => number | null, getF: (x: Agg) => number | null) =>
    kind === 'act' ? (a.days > 0 && <small className="rp-note">{t('{p} dự báo cùng ngày', { p: fmt(pctChange(get(a), getF(a)) === null ? null : 100 + (pctChange(get(a), getF(a)) as number), 1) + '%' })}</small>)
      : kind === 'next' ? <small className="rp-note">{t('So với tuần này')} {signed(pctChange(get(a), get(fc)), 1, '%')}</small>
        : null
  const value = (get: (x: Agg) => number | null, getF: (x: Agg) => number | null, show: (v: number | null) => string) => (a: Agg, kind: Kind) => {
    if (kind === 'act' && a.days === 0) return <span className="rp-note">{t('Chưa có số thực tế')}</span>
    if (kind !== 'act' && noForecast(a)) return <span className="rp-note">{t('Chưa có forecast')}</span>
    return <span className="rp-diff"><b>{show(get(a))}</b>{sub(a, kind, get, getF)}</span>
  }
  const empty = (a: Agg, kind: Kind) => kind === 'act' && a.days === 0
  const rows: Row[] = [
    { key: 'sales', label: t('Sales (chưa VAT)'), cell: value((a) => a.sales, (a) => a.forecastSales, fmtMillion) },
    { key: 'tc', label: 'TC', cell: value((a) => a.tc, (a) => a.forecastTc, (v) => fmt(v)) },
    { key: 'cups', label: t('Số ly'), cell: value((a) => a.cups, (a) => a.forecastCups, (v) => fmt(v)) },
    {
      plan: true, key: 'hours', label: t('Giờ công'),
      cell: (a, kind) => (empty(a, kind) ? '—' : a.hours === null ? <span className="rp-note">{t('Chưa có lịch')}</span>
        : <span className="rp-hrs">{fmt(a.hours, 1)}h<SourceTag s={a.source} t={t} /></span>),
    },
    { plan: true, key: 'target', label: <Tooltip title={t('Số ly ÷ 10 đến số ly ÷ 8 (CPCH 8–10)')}>{t('Giờ target')}</Tooltip>, cell: (a, kind) => (empty(a, kind) ? '—' : targetText(a)) },
    { plan: true, key: 'over', label: t('Lệch so với target'), cell: (a, kind) => (empty(a, kind) ? '—' : <OverCell a={a} t={t} />) },
    { plan: true, key: 'cpch', label: 'CPCH', cell: (a, kind) => (empty(a, kind) ? '—' : <CpchText a={a} />) },
    { plan: true, key: 'col', label: <Tooltip title={t('Chi phí nhân sự ÷ sales chưa VAT. Tháng đã qua: chi phí SAP 641170* (như FIN), chia cho từng ngày theo giờ công. Còn lại: đơn giá giờ × giờ công (ước tính)')}>COL %</Tooltip>, cell: (a, kind) => (empty(a, kind) ? '—' : <ColCell a={a} t={t} />) },
  ]
  const head = (top: React.ReactNode, small: React.ReactNode) => <span className="rp-dayh"><span>{top}</span><small>{small}</small></span>
  const render = (c: Col) => ({
    key: c.key, className: c.className, title: c.title, width: 220,
    // labor rows: this week shows the forecast only, the Thực tế cell stays empty (the column divider runs down the table)
    render: (_: unknown, row: Row) => (row.plan && c.kind === 'act' ? null : row.cell(c.a, c.kind)),
  })
  const cur: Col[] = [
    { key: 'fc', a: fc, kind: 'fc', className: 'rp-cur-col', title: head(t('Dự báo'), t('cả tuần · lịch')) },
    { key: 'act', a: act, kind: 'act', className: 'rp-cur-col rp-act-col',
      title: head(t('Thực tế'), lastActual ? t('{a} ngày, đến {d}', { a: act.days, d: ddmm(lastActual) }) : t('chưa có ngày nào')) },
  ]
  // W+1 / W+2: same "Dự báo" sub-column as this week (forecast + schedule), compared with this week's forecast
  const next = weeks.slice(1).map((w, k) => ({
    key: `g${k + 1}`, align: 'center' as const,
    title: head(`W+${k + 1}`, `${t('Tuần {n}', { n: isoWeek(w.start) })} · ${ddmm(w.start)} – ${ddmm(w.end)}`),
    children: [render({ key: `w${k + 1}`, a: w.a, kind: 'next', title: head(t('Dự báo'), t('cả tuần · lịch')) })],
  }))
  const columns: ColumnsType<Row> = [
    { title: '', dataIndex: 'label', key: 'label', width: 170, fixed: 'left', render: (v: React.ReactNode) => <b>{v}</b> },
    {
      key: 'cur', className: 'rp-cur-col', align: 'center',
      title: head(week === addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)) ? t('Tuần này') : t('Tuần {n}', { n: isoWeek(week) }),
        `${t('Tuần {n}', { n: isoWeek(week) })} · ${ddmm(week)} – ${ddmm(addDays(week, 6))}`),
      children: cur.map(render),
    },
    ...next,
  ]

  // daily chart of the 3 weeks: cups (actual / forecast), hours, target hours
  const dates = Array.from({ length: 21 }, (_, i) => addDays(week, i))
  const byDate = new Map(r.days.map((d) => [d.date, d]))
  // target hours band: CPCH 10 (min) .. CPCH 8 (max), drawn as a stacked area (base = min, band = max - min)
  const cupsOf = (d: string) => { const x = byDate.get(d); return x?.actualCups ?? x?.forecastCups ?? null }
  const tMin = dates.map((d) => { const c = cupsOf(d); return c == null ? null : +(c / CPCH_MAX).toFixed(1) })
  const tMax = dates.map((d) => { const c = cupsOf(d); return c == null ? null : +(c / CPCH_MIN).toFixed(1) })
  const minName = t('Giờ target tối thiểu (CPCH 10)')
  const bandName = t('Khoảng target (CPCH 8–10)')
  type TipParam = { axisValue: string; seriesName: string; marker: string; value: number | null; dataIndex: number }
  const option = {
    tooltip: {
      trigger: 'axis',
      formatter: (ps: TipParam[]) => {
        const i = ps[0]?.dataIndex ?? 0
        const lines = ps.filter((p) => p.seriesName !== minName && p.value != null).map((p) =>
          p.seriesName === bandName
            ? `${p.marker}${t('Giờ target')}: ${fmt(tMin[i], 0)}–${fmt(tMax[i], 0)}h`
            : `${p.marker}${p.seriesName}: ${fmt(p.value, p.seriesName === t('Giờ công') ? 1 : 0)}`)
        return [ps[0]?.axisValue, ...lines].join('<br/>')
      },
    },
    legend: { top: 0, data: [t('Ly thực tế'), t('Ly dự báo'), t('Giờ công'), bandName] },
    grid: { left: 48, right: 48, top: 36, bottom: 28 },
    xAxis: { type: 'category', data: dates.map(ddmm) },
    yAxis: [{ type: 'value', name: t('Số ly') }, { type: 'value', name: t('Giờ') }],
    series: [
      { name: t('Ly thực tế'), type: 'bar', stack: 'cups', color: '#2E7D32', data: dates.map((d) => byDate.get(d)?.actualCups ?? null) },
      { name: t('Ly dự báo'), type: 'bar', stack: 'cups', color: '#C5E1A5', data: dates.map((d) => (byDate.get(d)?.actualCups == null ? byDate.get(d)?.forecastCups ?? null : null)) },
      {
        name: minName, type: 'line', yAxisIndex: 1, stack: 'target', symbol: 'none', color: '#E65100',
        lineStyle: { width: 1, type: 'dashed' }, data: tMin,
      },
      {
        name: bandName, type: 'line', yAxisIndex: 1, stack: 'target', symbol: 'none', color: '#E65100',
        lineStyle: { width: 1, type: 'dashed' }, areaStyle: { color: 'rgba(230, 81, 0, 0.15)' },
        data: tMax.map((v, i) => (v == null || tMin[i] == null ? null : +(v - (tMin[i] as number)).toFixed(1))),
      },
      { name: t('Giờ công'), type: 'line', yAxisIndex: 1, color: '#1565C0', z: 5, data: dates.map((d) => { const x = byDate.get(d); return x?.attendanceHours ?? x?.scheduleRegularHours ?? null }) },
    ],
  }

  return (
    <div className="rp-body">
      <ReportHeader
        period={<span className="rp-chip"><CalendarOutlined /><b>{t('Tuần {n}', { n: isoWeek(week) })}</b>{weekRange(week)}<Tag color="green">{t('Tuần này')}</Tag></span>}
        note={t('So sánh với 2 tuần tới (W+1, W+2) để cân đối giờ công')} />
      <Table size="small" bordered pagination={false} rowKey="key" columns={columns} dataSource={rows} />
      <ReactECharts option={option} style={{ height: 300 }} notMerge />
    </div>
  )
}

// ---------- MTW / YTW ----------

type PeriodRow = { key: string; label: React.ReactNode; a: Agg; total?: boolean }

function PeriodTable({ rows, t, expand }: { rows: PeriodRow[]; t: T; expand?: (r: PeriodRow) => React.ReactNode }) {
  const columns: ColumnsType<PeriodRow> = [
    { title: '', key: 'label', width: 190, render: (_, r) => r.label },
    { title: t('Sales (chưa VAT)'), key: 'sales', align: 'right', render: (_, r) => fmtMillion(r.a.sales) },
    { title: 'TC', key: 'tc', align: 'right', render: (_, r) => fmt(r.a.tc) },
    { title: t('Số ly'), key: 'cups', align: 'right', render: (_, r) => fmt(r.a.cups) },
    {
      title: <Tooltip title={t('Lịch: giờ Regular (như card CPCH, không gồm NSO / Training). Chấm công: toàn bộ giờ làm thực tế')}>{t('Giờ công')}</Tooltip>,
      key: 'hours', align: 'right',
      render: (_, r) => (r.a.hours === null ? '—' : <span className="rp-hrs">{fmt(r.a.hours, 1)}h<SourceTag s={r.a.source} t={t} /></span>),
    },
    { title: <Tooltip title={t('Số ly ÷ 10 đến số ly ÷ 8 (CPCH 8–10)')}>{t('Giờ target')}</Tooltip>, key: 'target', align: 'right', render: (_, r) => targetText(r.a) },
    { title: t('Lệch so với target'), key: 'over', align: 'right', render: (_, r) => <OverCell a={r.a} t={t} /> },
    {
      title: <Tooltip title={t('Số ly ÷ giờ công (ngày có giờ công)')}>CPCH</Tooltip>, key: 'cpch', align: 'right',
      render: (_, r) => <CpchText a={r.a} />,
    },
    { title: <Tooltip title={t('Chi phí nhân sự ÷ sales chưa VAT. Tháng đã qua: chi phí SAP 641170* (như FIN), chia cho từng ngày theo giờ công. Còn lại: đơn giá giờ × giờ công (ước tính)')}>COL %</Tooltip>, key: 'col', align: 'right', render: (_, r) => <ColCell a={r.a} t={t} /> },
    { title: t('Số thực tế'), key: 'days', align: 'right', render: (_, r) => <span className="rp-note">{t('{a}/{n} ngày', { a: r.a.actualDays, n: r.a.days })}</span> },
  ]
  return <Table size="small" bordered pagination={false} rowKey="key" columns={columns} dataSource={rows}
    rowClassName={(r) => (r.total ? 'rp-total' : '')}
    expandable={expand ? { expandedRowRender: expand, rowExpandable: (r) => !r.total, expandRowByClick: true } : undefined} />
}

/** Monday of a week whose Thursday falls in the payroll period ending `end` (payrollPeriod() reads the Thursday). */
const periodWeek = (end: string) => {
  const x = addDays(end, -3)
  return addDays(x, -((new Date(`${x}T00:00:00Z`).getUTCDay() + 6) % 7))
}

/** Payroll periods (26 -> 25) for the filter: the selected week's period and the 23 before it, newest first. */
function periodOptions(week: string) {
  const cur = payrollPeriod(week)
  return Array.from({ length: 24 }, (_, i) => {
    const endD = new Date(Date.UTC(cur.year, cur.month - 1 - i, 25))
    const end = endD.toISOString().slice(0, 10)
    const start = addDays(new Date(Date.UTC(endD.getUTCFullYear(), endD.getUTCMonth() - 1, 26)).toISOString().slice(0, 10), 0)
    return { value: end.slice(0, 7), start, end, month: endD.getUTCMonth() + 1, year: endD.getUTCFullYear() }
  })
}

/** Hours of each employee in one week of the payroll period: schedule (Regular + paid) and chấm công. */
function WeekEmployees({ store, month, weekStart, t }: { store: string; month: string; weekStart: string; t: T }) {
  const gOrder = (r: WorkingTimeRow) => GROUPS.findIndex((g) => g.key === groupOf({ position: r.position ?? '', employmentType: r.employmentType ?? '', laborGroup: r.laborGroup ?? 'Regular', homeStore: r.homeStore }, store))
  const q = useWorkingTime(month, [store], store)
  const rep = q.data && q.data.month === month ? q.data : undefined
  if (!rep) return <Spin size="small" />
  const i = rep.weeks.findIndex((w) => w.start === weekStart)
  const rows = rep.rows
    .map((r: WorkingTimeRow) => ({ r, plan: i < 0 ? null : r.plan?.weekPaidHours[i] ?? null, act: i < 0 ? null : r.actual?.weekPaidHours[i] ?? null }))
    .filter((x) => x.plan !== null || x.act !== null)
    .sort((a, b) => gOrder(a.r) - gOrder(b.r) || (a.r.employeeName ?? '').localeCompare(b.r.employeeName ?? ''))
  if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('Chưa có lịch / chấm công của nhân viên trong tuần')} />
  type Row = (typeof rows)[number]
  const h = (v: number | null) => (v === null ? <span className="rp-note">—</span> : `${fmt(v, v % 1 ? 1 : 0)}h`)
  const sum = (get: (x: Row) => number | null) => {
    const v = rows.map(get).filter((x): x is number => x !== null)
    return v.length ? v.reduce((a, b) => a + b, 0) : null
  }
  const columns: ColumnsType<Row> = [
    { title: t('Nhân viên'), key: 'name', render: (_, x) => {
      const g = GROUPS[gOrder(x.r)]
      return <span><span className={`rp-gdot tg-${g?.key}`} />{x.r.employeeName ?? x.r.employeeId} <span className="rp-note">{[g?.label, x.r.position].filter(Boolean).join(' · ')}</span></span>
    } },
    { title: t('Giờ trả lương theo lịch'), key: 'plan', align: 'right', width: 170, render: (_, x) => h(x.plan) },
    { title: t('Giờ trả lương chấm công'), key: 'act', align: 'right', width: 170, render: (_, x) => h(x.act) },
  ]
  return (
    <Table<Row> size="small" pagination={false} rowKey={(x) => x.r.employeeId ?? x.r.employeeName ?? ''} columns={columns} dataSource={rows}
      className="rp-emp"
      summary={() => (
        <Table.Summary.Row className="rp-total">
          <Table.Summary.Cell index={0}><b>{t('Tổng {n} nhân viên', { n: rows.length })}</b></Table.Summary.Cell>
          <Table.Summary.Cell index={1} align="right"><b>{h(sum((x) => x.plan))}</b></Table.Summary.Cell>
          <Table.Summary.Cell index={2} align="right"><b>{h(sum((x) => x.act))}</b></Table.Summary.Cell>
        </Table.Summary.Row>
      )} />
  )
}

/** PT paid hours in one payroll period from which social insurance (BHXH) applies [DECISION 18-Dec-2026, Thanh]. */
const BHXH_PT_HOURS = 90
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1

type WeekVal = { v: number | null; src: 'act' | 'plan' | 'est' }
type EmpPeriod = { r: WorkingTimeRow; g: GroupKey; weeks: WeekVal[]; actual: number | null; projected: number | null }

/** Paid hours of one employee in the period, week by week: past weeks = chấm công (else schedule), others = schedule
 *  (else chấm công); weeks with neither = the average day of the known weeks (estimate). projected = the whole period. */
function projectEmployee(r: WorkingTimeRow, store: string, weeks: { start: string; end: string }[], today: string): EmpPeriod {
  let known = 0
  let knownDays = 0
  const vals = weeks.map((w, i): WeekVal => {
    const a = r.actual?.weekPaidHours[i] ?? null
    const p = r.plan?.weekPaidHours[i] ?? null
    const past = w.end < today
    const v = past ? (a ?? p) : (p ?? a)
    if (v !== null) { known += v; knownDays += daysBetween(w.start, w.end) }
    return { v, src: v === null ? 'est' : (past ? a !== null : p === null) ? 'act' : 'plan' }
  })
  const perDay = knownDays ? known / knownDays : null
  const filled = vals.map((x, i) => (x.v === null && perDay !== null ? { v: perDay * daysBetween(weeks[i].start, weeks[i].end), src: 'est' as const } : x))
  const projected = perDay === null ? null : filled.reduce((s, x) => s + (x.v ?? 0), 0)
  const g = groupOf({ position: r.position ?? '', employmentType: r.employmentType ?? '', laborGroup: r.laborGroup ?? 'Regular', homeStore: r.homeStore }, store)
  return { r, g, weeks: filled, actual: r.actual?.paidHours ?? null, projected }
}

type EmpRow = { key: string; group?: { key: GroupKey; label: string; n: number; total: number; bhxh: number }; x?: EmpPeriod }

/** Every employee of the store in the payroll period, in the 5 groups of the schedule (Manager / FT / PT / NSO Training /
 *  Hỗ trợ): paid hours per week, projection for the whole period, BHXH flag for PT [DECISION 18-Dec-2026, Thanh]. */
function PeriodEmployees({ store, month, t }: { store: string; month: string; t: T }) {
  const q = useWorkingTime(month, [store], store)
  const rep = q.data && q.data.month === month ? q.data : undefined
  if (!rep) return <Spin size="small" />
  const today = localIso()
  const all = rep.rows.map((r) => projectEmployee(r, store, rep.weeks, today))
  if (!all.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('Chưa có lịch / chấm công của nhân viên trong kỳ')} />
  const bhxh = (x: EmpPeriod) => x.r.employmentType === 'PT' && x.g !== 'support' && x.projected !== null && x.projected >= BHXH_PT_HOURS
  const rows: EmpRow[] = []
  for (const g of GROUPS) {
    const list = all.filter((x) => x.g === g.key).sort((a, b) => (b.projected ?? 0) - (a.projected ?? 0))
    if (!list.length) continue
    rows.push({ key: `g-${g.key}`, group: { key: g.key, label: g.label, n: list.length, total: list.reduce((s, x) => s + (x.projected ?? 0), 0), bhxh: list.filter(bhxh).length } })
    list.forEach((x) => rows.push({ key: x.r.employeeId ?? x.r.employeeName ?? '', x }))
  }
  const flagged = all.filter(bhxh).length
  const hasActual = all.some((x) => x.actual !== null)
  const hh = (v: number | null) => (v === null ? '—' : `${fmt(v, Math.abs(v % 1) > 0.05 ? 1 : 0)}h`)
  const span = rep.weeks.length + 2
  const groupCell = (row: EmpRow) => (row.group ? { colSpan: 0 } : {})
  const columns: ColumnsType<EmpRow> = [
    {
      title: t('Nhân viên'), key: 'name', width: 280, fixed: 'left',
      onCell: (row) => (row.group ? { colSpan: span, className: `rp-grp tg-${row.group.key}` } : {}),
      render: (_, row) => {
        if (row.group) {
          const g = row.group
          return (
            <span className="rp-grp-l">
              <b>{t(g.label)}</b>
              <span>{t('{n} nhân viên', { n: g.n })} · {t('dự kiến {h}', { h: hh(g.total) })}</span>
              {g.bhxh > 0 && <Tag color="red">{t('{n} BHXH', { n: g.bhxh })}</Tag>}
            </span>
          )
        }
        const x = row.x!
        return (
          <span className="rp-emp-name">
            <span>{x.r.employeeName ?? x.r.employeeId}</span>
            <small>{[x.r.employmentType, x.r.position, x.g === 'support' && x.r.homeStore ? t('mượn {s}', { s: x.r.homeStore }) : null].filter(Boolean).join(' · ')}</small>
          </span>
        )
      },
    },
    ...rep.weeks.map((w, i) => ({
      key: `w${i}`, align: 'right' as const, width: 96, onCell: groupCell,
      className: w.start <= today && today <= w.end ? 'rp-cur-col' : undefined,
      title: <span className="rp-dayh"><span>{t('Tuần {n}', { n: isoWeek(w.start) })}</span><small>{ddmm(w.start)} – {ddmm(w.end)}</small></span>,
      render: (_: unknown, row: EmpRow) => {
        const c = row.x?.weeks[i]
        if (!c || c.v === null) return <span className="rp-note">—</span>
        return <span className={`rp-wk rp-wk-${c.src}`}>{c.src === 'est' ? '~' : ''}{hh(c.v)}</span>
      },
    })),
    {
      title: <Tooltip title={t('Tuần đã qua = chấm công, còn lại = lịch; tuần chưa có lịch tính theo bình quân ngày')}>{t('Dự kiến cả kỳ')}</Tooltip>,
      key: 'proj', width: 200, onCell: groupCell,
      render: (_, row) => {
        // antd still calls render for the cells hidden by the group row's colSpan
        const x = row.x
        if (!x) return null
        const v = x.projected
        if (x.r.employmentType !== 'PT' || x.g === 'support' || v === null) return <b className="rp-proj">{hh(v)}</b>
        const pct = Math.min(100, (v / BHXH_PT_HOURS) * 100)
        const over = v >= BHXH_PT_HOURS
        return (
          <Tooltip title={over ? t('PT dự kiến {h}h trong kỳ, từ {n}h trở lên phải đóng BHXH', { h: fmt(v, 0), n: BHXH_PT_HOURS })
            : t('Còn {h}h nữa tới ngưỡng BHXH {n}h', { h: fmt(BHXH_PT_HOURS - v, 0), n: BHXH_PT_HOURS })}>
            <span className="rp-proj-pt">
              <span className="rp-meter"><i style={{ width: `${pct}%` }} className={over ? 'bad' : pct >= 80 ? 'warn' : undefined} /></span>
              <b className={over ? 'rp-bad' : undefined}>{hh(v)}</b>
              {over && <Tag color={x.actual !== null && x.actual >= BHXH_PT_HOURS ? 'red' : 'orange'}>BHXH</Tag>}
            </span>
          </Tooltip>
        )
      },
    },
  ]
  return (
    <div className="rp-emp-period">
      <div className="rp-mtw-head">
        <b>{t('Giờ trả lương từng nhân viên trong kỳ')}</b>
        <span className="rp-note">{t('{n} nhân viên', { n: all.length })}</span>
        {flagged > 0 && <Tag color="red">{t('{n} PT dự kiến từ {h}h (BHXH)', { n: flagged, h: BHXH_PT_HOURS })}</Tag>}
        <span className="rp-legend">
          <span className="rp-wk rp-wk-act">{t('Chấm công')}</span>
          <span className="rp-wk rp-wk-plan">{t('Lịch')}</span>
          <span className="rp-wk rp-wk-est">~ {t('ước tính')}</span>
          {!hasActual && <span className="rp-note">· {t('kỳ này chưa có chấm công')}</span>}
        </span>
      </div>
      <Table<EmpRow> size="small" bordered pagination={false} rowKey="key" columns={columns} dataSource={rows}
        scroll={{ x: 'max-content' }} rowClassName={(row) => (row.group ? 'rp-grp-row' : row.x && bhxh(row.x) ? 'rp-bhxh' : '')} />
    </div>
  )
}

function Mtw({ store, week, t }: { store: string; week: string; t: T }) {
  const options = useMemo(() => periodOptions(week), [week])
  const [picked, setPicked] = useState<string | null>(null)
  const sel = options.find((o) => o.value === picked) ?? options[0]
  const isCurrent = sel === options[0]
  // the selected week's period reads the page's report; another period reads the report of a week inside it
  const anchor = isCurrent ? week : periodWeek(sel.end)
  const q = useStoreReport(store, anchor)
  const r = q.data && q.data.storeCode === store && q.data.weekStart === anchor ? q.data : undefined
  const to = isCurrent && addDays(week, 6) < sel.end ? addDays(week, 6) : sel.end
  const rows: PeriodRow[] = r ? weeksIn(sel.start, to).map((w) => ({
    key: w.start,
    label: <span>{t('Tuần {n}', { n: isoWeek(w.monday) })} <span className="rp-note">{ddmm(w.start)} – {ddmm(w.end)}</span></span>,
    a: aggregate(r.days, w.start, w.end),
  })) : []
  if (r) rows.push({ key: 'mtw', total: true, label: <b>MTW</b>, a: aggregate(r.days, sel.start, to) })
  return (
    <div className="rp-body">
      <ReportHeader
        period={<Select value={sel.value} onChange={setPicked} style={{ width: 300 }} showSearch optionFilterProp="label"
          prefix={<span className="rp-prefix">{t('Kỳ lương')}</span>}
          options={options.map((o) => ({ value: o.value, label: `T${o.month}/${o.year} · ${ddmm(o.start)} – ${ddmm(o.end)}` }))} />}
        note={<>{t('Cộng dồn đến {c}', { c: `${ddmm(to)}/${to.slice(0, 4)}` })} · {t('bấm vào tuần để xem từng nhân viên')}</>} />
      {!r ? <Spin /> : (
        <PeriodTable rows={rows} t={t}
          expand={(x) => <WeekEmployees store={store} month={sel.value} weekStart={x.key} t={t} />} />
      )}
      <PeriodEmployees store={store} month={sel.value} t={t} />
    </div>
  )
}

function Ytw({ store, week, t }: { store: string; week: string; t: T }) {
  const curYear = payrollPeriod(week).year
  const [picked, setPicked] = useState<number | null>(null)
  const year = picked ?? curYear
  const isCurrent = year === curYear
  // the selected week's payroll year reads the page's report; another year reads the report of its last period (tháng 12)
  const anchor = isCurrent ? week : periodWeek(`${year}-12-25`)
  const q = useStoreReport(store, anchor)
  const r = q.data && q.data.storeCode === store && q.data.weekStart === anchor ? q.data : undefined
  const end = isCurrent ? addDays(week, 6) : `${year}-12-25`
  const months = payrollMonthsUpTo(anchor).map((m) => ({ ...m, end: m.end < end ? m.end : end }))
  const rows: PeriodRow[] = r ? months.map((m) => ({
    key: m.start,
    label: <span>{t('Tháng {m}', { m: m.month })} <span className="rp-note">{ddmm(m.start)} – {ddmm(m.end)}</span></span>,
    a: aggregate(r.days, m.start, m.end),
  })) : []
  if (r) rows.push({ key: 'ytw', total: true, label: <b>YTW</b>, a: aggregate(r.days, months[0].start, end) })
  const data = rows.filter((x) => !x.total)
  const option = {
    tooltip: { trigger: 'axis' },
    legend: { top: 0 },
    grid: { left: 56, right: 56, top: 36, bottom: 28 },
    xAxis: { type: 'category', data: months.map((m) => t('Tháng {m}', { m: m.month })) },
    yAxis: [{ type: 'value', name: t('Sales (tr)') }, { type: 'value', name: 'CPCH / COL %' }],
    series: [
      { name: t('Sales (tr)'), type: 'bar', color: '#A5D6A7', data: data.map((x) => (x.a.sales === null ? null : +(x.a.sales / 1e6).toFixed(1))) },
      { name: 'CPCH', type: 'line', yAxisIndex: 1, color: '#1565C0', data: data.map((x) => { const v = cpch(x.a); return v === null ? null : +v.toFixed(2) }) },
      { name: 'COL %', type: 'line', yAxisIndex: 1, color: '#E65100', data: data.map((x) => { const v = colPct(x.a); return v === null ? null : +v.toFixed(1) }) },
    ],
  }
  /** weeks of one payroll period (clipped to it), same columns */
  const weeksOf = (m: PeriodRow) => {
    const p = months.find((x) => x.start === m.key)
    if (!p || !r) return null
    const wk: PeriodRow[] = weeksIn(p.start, p.end).map((w) => ({
      key: w.start,
      label: <span>{t('Tuần {n}', { n: isoWeek(w.monday) })} <span className="rp-note">{ddmm(w.start)} – {ddmm(w.end)}</span></span>,
      a: aggregate(r.days, w.start, w.end),
    }))
    return <div className="rp-sub"><PeriodTable rows={wk} t={t} /></div>
  }
  return (
    <div className="rp-body">
      <ReportHeader
        period={<Select value={year} onChange={setPicked} style={{ width: 190 }}
          prefix={<span className="rp-prefix">{t('Năm lương')}</span>}
          options={[curYear, curYear - 1, curYear - 2].map((y) => ({ value: y, label: String(y) }))} />}
        note={<>{ddmm(months[0].start)}/{months[0].start.slice(0, 4)} – {ddmm(end)}/{end.slice(0, 4)} · {t('mỗi dòng là 1 kỳ lương 26 → 25, bấm vào để xem từng tuần')}</>} />
      {!r ? <Spin /> : <>
        <PeriodTable rows={rows} t={t} expand={weeksOf} />
        <ReactECharts option={option} style={{ height: 280 }} notMerge />
      </>}
    </div>
  )
}

/** "Báo cáo khác": the 3 older reports of one stored schedule, with their own week filter. */
function Other({ store, thisMonday, t }: { store: string; thisMonday: string; t: T }) {
  const [week, setWeek] = useState(thisMonday)
  return (
    <div className="rp-body">
      <ReportHeader
        period={
          <div className="rp-weeknav">
            <Button icon={<LeftOutlined />} onClick={() => setWeek(addDays(week, -7))} aria-label={t('Tuần trước')} />
            <span className="rp-chip"><CalendarOutlined /><b>{t('Tuần {n}', { n: isoWeek(week) })}</b>{weekRange(week)}</span>
            <Button icon={<RightOutlined />} onClick={() => setWeek(addDays(week, 7))} aria-label={t('Tuần sau')} />
            <Button type="link" onClick={() => setWeek(thisMonday)} disabled={week === thisMonday}>{t('Tuần này')}</Button>
          </div>
        }
        note={t('Lịch theo kỳ lương, đánh giá ngân sách, xu hướng chung của lịch đã lưu')} />
      <OtherReports store={store} week={week} />
    </div>
  )
}

// ---------- page ----------

export function ReportPage() {
  const { t } = useI18n()
  const [{ store }] = useUrlFilters()
  const today = localIso()
  // [DECISION 18-Dec-2026, Thanh] the report always starts from this week (Kế hoạch tuần = this week; MTW / YTW / Báo cáo
  // khác pick their period in their own header)
  const thisMonday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))
  const [tab, setTab] = useState('week')
  const q = useStoreReport(store, thisMonday)
  const r = q.data && q.data.storeCode === store && q.data.weekStart === thisMonday ? q.data : undefined
  const body = useMemo(() => {
    if (!r) return null
    return {
      week: <WeekPlan r={r} week={thisMonday} today={today} t={t} />,
      mtw: <Mtw store={r.storeCode} week={thisMonday} t={t} />,
      ytw: <Ytw store={r.storeCode} week={thisMonday} t={t} />,
    }
  }, [r, thisMonday, today, t])

  return (
    <main className="page page-wide">
      <div className="card rp-card">
        <Tabs className="rp-tabs" activeKey={tab} onChange={setTab} tabBarExtraContent={<StoreSelect t={t} />} items={[
          { key: 'week', label: 'Weekly' },
          { key: 'mtw', label: 'Month to Week' },
          { key: 'ytw', label: 'Year to Week' },
          { key: 'other', label: t('Báo cáo khác') },
        ]} />
        {tab === 'other'
          ? (store ? <Other store={store} thisMonday={thisMonday} t={t} /> : null)
          : q.isLoading || (!r && q.isFetching) ? <PageLoading />
            : !body ? <Empty description={t('Chưa có dữ liệu')} />
              : body[tab as 'week' | 'mtw' | 'ytw']}
      </div>
    </main>
  )
}
