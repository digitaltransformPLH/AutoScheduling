// Giờ công theo tháng (kỳ lương 26 -> 25) trong báo cáo Khu vực, kiểu "Báo cáo thời gian làm việc" Palexy:
// OM -> AM -> store (bấm mở từng nhân viên), cột kỳ lương + từng tuần của kỳ; nguồn Lịch / Chấm công / So sánh.
import { DownloadOutlined } from '@ant-design/icons'
import { Button, Empty, Segmented, Spin, Table, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import type { AreaStoreRow, WorkingTimeCells, WorkingTimeReport, WorkingTimeRow } from '../../api/client'
import { useWorkingTime } from '../../api/hooks'
import { downloadCsv } from '../../lib/csv'
import { ddmm, fmt, isoWeek } from '../../lib/format'

type Mode = 'plan' | 'actual' | 'compare'
const DAY_HOURS = 8                      // 1 công = 8h (như Palexy)
const FT_WEEK_MAX = 48

type Node = {
  key: string
  level: 0 | 1 | 2 | 3
  name: string
  sub?: string
  plan: WorkingTimeCells | null
  actual: WorkingTimeCells | null
  storeCode?: string
  isFt?: boolean
  children?: Node[]
}

/** sum of cells; a week stays null when no part has data that week */
function sumCells(list: (WorkingTimeCells | null | undefined)[], weeks: number): WorkingTimeCells | null {
  const xs = list.filter((x): x is WorkingTimeCells => !!x)
  if (!xs.length) return null
  return {
    paidHours: xs.reduce((a, x) => a + x.paidHours, 0),
    paidLeaveHours: xs.reduce((a, x) => a + x.paidLeaveHours, 0),
    workHours: xs.reduce((a, x) => a + x.workHours, 0),
    otHours: xs.reduce((a, x) => a + x.otHours, 0),
    coveredDays: Math.max(...xs.map((x) => x.coveredDays)),
    weekPaidHours: Array.from({ length: weeks }, (_, i) => {
      const v = xs.map((x) => x.weekPaidHours[i]).filter((y): y is number => y !== null && y !== undefined)
      return v.length ? v.reduce((a, y) => a + y, 0) : null
    }),
  }
}

const pctDiff = (plan?: number | null, actual?: number | null) => (plan == null || actual == null || !plan ? null : (100 * (actual - plan)) / plan)

function Hours({ v, warn }: { v: number | null | undefined; warn?: boolean }) {
  if (v === null || v === undefined) return <span className="wt-none">—</span>
  return (
    <span className={`wt-h ${warn ? 'warn' : ''}`}>
      <b>{fmt(v, v % 1 ? 1 : 0)}</b>
      <small>{fmt(v / DAY_HOURS, 1)} công</small>
    </span>
  )
}

function Compare({ plan, actual }: { plan: number | null | undefined; actual: number | null | undefined }) {
  if (plan == null && actual == null) return <span className="wt-none">—</span>
  const d = pctDiff(plan, actual)
  return (
    <span className="wt-h">
      <b>{plan == null ? '—' : fmt(plan)} / {actual == null ? '—' : fmt(actual)}</b>
      <small className={d !== null && Math.abs(d) > 10 ? 'off' : ''}>{d === null ? 'lịch / chấm công' : `${d > 0 ? '+' : ''}${fmt(d, 1)}%`}</small>
    </span>
  )
}

function buildTree(stores: AreaStoreRow[], report: WorkingTimeReport): Node[] {
  const byStore = new Map(report.rows.map((r) => [r.storeCode, r]))
  const n = report.weeks.length
  const storeNode = (s: AreaStoreRow): Node => {
    const r = byStore.get(s.storeCode)
    return { key: s.storeCode, level: 2, name: `${s.storeCode} · ${s.storeName}`, plan: r?.plan ?? null, actual: r?.actual ?? null, storeCode: s.storeCode }
  }
  const oms = [...new Set(stores.map((s) => s.operationManager))]
  return oms.map((om) => {
    const omStores = stores.filter((s) => s.operationManager === om)
    const ams = [...new Set(omStores.map((s) => s.areaManager))].map((am) => {
      const children = omStores.filter((s) => s.areaManager === am).map(storeNode)
      return { key: `am:${om}:${am}`, level: 1, name: `AM ${am}`, sub: `${children.length} store`, children,
        plan: sumCells(children.map((c) => c.plan), n), actual: sumCells(children.map((c) => c.actual), n) } as Node
    })
    return { key: `om:${om}`, level: 0, name: `OM ${om}`, sub: `${omStores.length} store`, children: ams,
      plan: sumCells(ams.map((c) => c.plan), n), actual: sumCells(ams.map((c) => c.actual), n) } as Node
  })
}

function columns(report: WorkingTimeReport, mode: Mode, nameTitle: string): ColumnsType<Node> {
  const cell = (x: Node, get: (c: WorkingTimeCells) => number | null | undefined, ftWeek = false) => {
    const p = x.plan ? get(x.plan) : null
    const a = x.actual ? get(x.actual) : null
    if (mode === 'compare') return <Compare plan={p} actual={a} />
    const v = mode === 'plan' ? p : a
    return <Hours v={v} warn={ftWeek && !!x.isFt && v !== null && v !== undefined && v > FT_WEEK_MAX} />
  }
  const width = mode === 'compare' ? 130 : 104
  const col = (title: string, key: string, get: (c: WorkingTimeCells) => number | null | undefined, ftWeek = false) =>
    ({ title, key, align: 'right' as const, width, render: (_: unknown, x: Node) => cell(x, get, ftWeek) })
  return [
    { title: nameTitle, key: 'name', fixed: 'left', width: 300,
      render: (_, x) => <span className={`wt-name lvl-${x.level}`}>{x.name}{x.sub && <small> · {x.sub}</small>}</span> },
    { title: `Kỳ lương ${ddmm(report.periodStart)} – ${ddmm(report.periodEnd)}`, children: [
      col('Giờ trả lương', 'paid', (c) => c.paidHours),
      col('Giờ nghỉ có lương', 'leave', (c) => c.paidLeaveHours),
      ...(mode === 'plan' ? [] : [col('OT', 'ot', (c) => c.otHours)]),
    ] },
    { title: 'Giờ trả lương theo tuần', children: report.weeks.map((w, i) =>
      col(`W-${isoWeek(w.start)} (${ddmm(w.start)}–${ddmm(w.end)})`, `w${i}`, (c) => c.weekPaidHours[i], true)) },
  ]
}

/** OM / AM rows stay visible as group rows; only store rows open to the employees */
const flatten = (tree: Node[]): Node[] =>
  tree.flatMap((om) => [{ ...om, children: undefined }, ...(om.children ?? []).flatMap((am) => [{ ...am, children: undefined }, ...(am.children ?? [])])])

function EmployeeTable({ store, month, mode }: { store: string; month: string; mode: Mode }) {
  const q = useWorkingTime(month, [store], store)
  const report = q.data && q.data.month === month ? q.data : undefined
  if (!report) return <Spin size="small" />
  if (!report.rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có lịch / chấm công của nhân viên trong kỳ" />
  const nodes: Node[] = report.rows.map((r: WorkingTimeRow) => ({
    key: `${store}:${r.employeeId}`, level: 3, name: r.employeeName ?? r.employeeId ?? '',
    sub: [r.employeeId, r.employmentType, r.position].filter(Boolean).join(' · '),
    plan: r.plan ?? null, actual: r.actual ?? null, isFt: r.employmentType === 'FT',
  }))
  return (
    <Table<Node> size="small" bordered pagination={false} rowKey="key" dataSource={nodes} scroll={{ x: 'max-content' }}
      columns={columns(report, mode, `Nhân viên store ${store}`)} className="wt-emp" />
  )
}

export function WorkingTime({ stores, month }: { stores: AreaStoreRow[]; month: string }) {
  const codes = useMemo(() => stores.map((s) => s.storeCode), [stores])
  const q = useWorkingTime(month, codes)
  const report = q.data && q.data.month === month ? q.data : undefined
  const hasActual = !!report?.rows.some((r) => r.actual)
  const [picked, setMode] = useState<Mode | null>(null)
  const mode: Mode = picked ?? (hasActual ? 'actual' : 'plan')
  const tree = useMemo(() => (report ? buildTree(stores, report) : []), [stores, report])
  const total = useMemo(() => report ? {
    key: 'total', level: 0 as const, name: 'Tổng phạm vi lọc', sub: `${stores.length} store`,
    plan: sumCells(report.rows.map((r) => r.plan), report.weeks.length), actual: sumCells(report.rows.map((r) => r.actual), report.weeks.length),
  } : null, [report, stores.length])

  const exportCsv = () => {
    if (!report) return
    const wk = report.weeks.map((w) => `W-${isoWeek(w.start)} ${ddmm(w.start)}-${ddmm(w.end)}`)
    const byStore = new Map(report.rows.map((r) => [r.storeCode, r]))
    downloadCsv(`gio-cong_${report.month}.csv`,
      ['OM', 'AM', 'Mã store', 'Tên store', 'Nguồn', 'Giờ trả lương', 'Công (8h)', 'Giờ nghỉ có lương', 'OT', ...wk],
      stores.flatMap((s) => (['plan', 'actual'] as const).map((k) => {
        const c = byStore.get(s.storeCode)?.[k]
        return [s.operationManager, s.areaManager, s.storeCode, s.storeName, k === 'plan' ? 'Lịch' : 'Chấm công',
          c?.paidHours, c ? c.paidHours / DAY_HOURS : null, c?.paidLeaveHours, k === 'plan' ? null : c?.otHours, ...(c?.weekPaidHours ?? [])]
      })))
  }

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <div>
          <div className="card-title">Giờ công theo tháng</div>
          <div className="card-sub">
            {report ? `Kỳ lương ${ddmm(report.periodStart)} – ${ddmm(report.periodEnd)}/${report.periodEnd.slice(0, 4)} · ` : ''}
            giờ trả lương gồm phép có lương · 1 công = 8h · người mượn tính cho store nhận · bấm store để xem từng nhân viên ·
            "—" = chưa có dữ liệu · ô đỏ = FT quá {FT_WEEK_MAX}h / tuần
          </div>
        </div>
        <div className="wt-tools">
          <Tooltip title={hasActual ? '' : 'Chưa nạp chấm công cho các store / kỳ này'}>
            <Segmented size="small" value={mode} onChange={(v) => setMode(v as Mode)}
              options={[{ label: 'Theo lịch', value: 'plan' }, { label: 'Chấm công', value: 'actual', disabled: !hasActual },
                { label: 'So sánh', value: 'compare', disabled: !hasActual }]} />
          </Tooltip>
          <Button size="small" icon={<DownloadOutlined />} onClick={exportCsv} disabled={!report}>Xuất Excel (.csv)</Button>
        </div>
      </div>
      {!report ? <Spin /> : (
        <Table<Node> className="area-tree wt-table" size="small" bordered pagination={false} rowKey="key" dataSource={flatten(tree)}
          columns={columns(report, mode, 'OM / AM / Store')} scroll={{ x: 'max-content' }} rowClassName={(x) => `lvl-${x.level}`}
          expandable={{
            rowExpandable: (x) => !!x.storeCode,
            expandedRowRender: (x) => (x.storeCode ? <EmployeeTable store={x.storeCode} month={month} mode={mode} /> : null),
          }}
          summary={() => total && (
            <Table.Summary fixed="top">
              <Table.Summary.Row className="lvl-0">
                {columns(report, mode, '').flatMap((c) => ('children' in c && c.children ? c.children : [c])).map((c, i) => (
                  <Table.Summary.Cell key={i} index={i} align={(c as { align?: 'right' }).align}>
                    {i === 0 ? <b>Tổng phạm vi lọc · {stores.length} store</b>
                      : (c as { render?: (v: unknown, n: Node, i: number) => React.ReactNode }).render?.(null, total, 0)}
                  </Table.Summary.Cell>
                ))}
              </Table.Summary.Row>
            </Table.Summary>
          )} />
      )}
    </div>
  )
}

/** Payroll month (yyyy-MM) of a date: from the 26th on it belongs to the next month. */
export function payrollMonthOf(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`)
  if (d.getUTCDate() >= 26) d.setUTCMonth(d.getUTCMonth() + 1, 1)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
