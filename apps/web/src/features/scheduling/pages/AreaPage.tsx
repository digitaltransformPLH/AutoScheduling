// Báo cáo khu vực (cho OM / AM): tình hình xếp lịch và hiệu suất các store theo cơ cấu OM → AM → store.
// Store lấy theo quyền của user; OM / AM lấy từ dim_store_detail (trống = "Chưa phân công").
import { DownloadOutlined } from '@ant-design/icons'
import { Alert, Button, Empty, Select, Spin, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { SortOrder } from 'antd/es/table/interface'
import ReactECharts from 'echarts-for-react'
import { useEffect, useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { AreaReport, AreaStatus, AreaStoreRow } from '../api/client'
import { useAreaReport, useForecastWeeks, useSchedules } from '../api/hooks'
import { WeeklyTrends } from '../components/overview/WeeklyTrends'
import { WeekTable } from '../components/overview/WeekTable'
import { type Agg, aggregate } from '../lib/areaAgg'
import { downloadCsv } from '../lib/csv'
import { addDays, ddmm, fmt, fmtMillion, isoWeek } from '../lib/format'
import { fontFamily, plh } from '../theme/tokens'

const ALL = '*'   // API: om=* = tất cả OM; không gửi om = OM đầu tiên

type Node = {
  key: string
  level: 0 | 1 | 2
  name: string
  agg: Agg
  row?: AreaStoreRow
  children?: Node[]
}

const STATUS_CLASS: Record<AreaStatus, string> = { 'Có lịch': 'st-ok', 'Lịch cũ': 'st-stale', 'Không xếp được': 'st-fail', 'Chưa có lịch': 'st-none' }
const STATUS_MARK: Record<AreaStatus, string> = { 'Có lịch': '✓', 'Lịch cũ': '!', 'Không xếp được': '✗', 'Chưa có lịch': '–' }
const STATUS_TAG: Record<AreaStatus, string> = { 'Có lịch': 'green', 'Lịch cũ': 'gold', 'Không xếp được': 'red', 'Chưa có lịch': 'default' }

const pct = (a?: number | null, b?: number | null) => (a == null || !b ? null : (100 * (a - b)) / b)
const signed = (v: number | null, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmt(v, d)}%`)
const inBand = (v: number | null | undefined, a: Agg) => v != null && a.tcphMin != null && a.tcphMax != null && v >= a.tcphMin && v <= a.tcphMax

/** numeric sorter that keeps empty cells at the bottom in both directions */
const by = (f: (n: Node) => number | null | undefined) => (a: Node, b: Node, order?: SortOrder) => {
  const x = f(a)
  const y = f(b)
  if (x == null && y == null) return 0
  if (x == null) return order === 'ascend' ? 1 : -1
  if (y == null) return order === 'ascend' ? -1 : 1
  return x - y
}

export function AreaPage() {
  const [sp, setSp] = useSearchParams()
  const week = sp.get('week')
  const om = sp.get('om')
  const am = sp.get('am')
  const set = (next: Record<string, string | null>) =>
    setSp((prev) => {
      const p = new URLSearchParams(prev)
      for (const [k, v] of Object.entries(next)) {
        if (v) p.set(k, v)
        else p.delete(k)
      }
      return p
    }, { replace: true })

  const fweeks = useForecastWeeks()
  const schedules = useSchedules(null)
  const report = useAreaReport(week, om, am)
  const data = report.data && report.data.weekStart === week ? report.data : undefined

  // default week: latest week with a schedule (else latest forecast week)
  useEffect(() => {
    if (week || !schedules.data || !fweeks.data) return
    const w = schedules.data.filter((s) => s.status === 'Nháp')[0]?.weekStart ?? fweeks.data[0]?.weekStart
    if (w) set({ week: w })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week, schedules.data, fweeks.data])

  const weekOptions = useMemo(() => {
    const done = new Set((schedules.data ?? []).filter((s) => s.status === 'Nháp').map((s) => s.weekStart))
    const all = new Set([...(fweeks.data ?? []).map((f) => f.weekStart), ...done])
    return [...all].sort().reverse().map((w) => ({
      value: w, label: `Tuần ${isoWeek(w)} · ${ddmm(w)} – ${ddmm(addDays(w, 6))}${done.has(w) ? '' : ' · chưa có lịch'}`,
    }))
  }, [schedules.data, fweeks.data])

  // no OM on the URL: the API picks the first assigned OM of the user's stores (fast); "Tất cả OM" = every store of the user
  const org = report.data?.org
  const omShown = om ?? report.data?.operationManager ?? undefined
  const omOptions = [...new Set((org ?? []).map((o) => o.operationManager))].map((o) => ({
    value: o, label: `${o} · ${(org ?? []).filter((x) => x.operationManager === o).reduce((a, x) => a + x.storeCount, 0)} store`,
  }))
  const amOptions = (org ?? []).filter((o) => !omShown || omShown === ALL || o.operationManager === omShown)
    .map((o) => ({ value: o.areaManager, label: `${o.areaManager} · ${o.storeCount} store` }))

  return (
    <main className="page page-wide">
      <div className="head">
        <div>
          <h1 className="action-title">Báo cáo khu vực</h1>
          <div className="sub">
            {omShown && omShown !== ALL ? `OM ${omShown}` : 'Tất cả OM'}{am ? ` · AM ${am}` : ''}
            {week && ` · Tuần ${isoWeek(week)} · ${ddmm(week)} – ${ddmm(addDays(week, 6))}/${addDays(week, 6).slice(0, 4)}`}
          </div>
        </div>
        <div className="area-filters">
          <Select style={{ width: 280 }} value={week ?? undefined} options={weekOptions} placeholder="Chọn tuần"
            onChange={(v) => set({ week: v })} loading={fweeks.isLoading} />
          <Select style={{ width: 230 }} value={omShown ?? (report.data ? ALL : undefined)} placeholder="OM"
            options={[{ value: ALL, label: 'Tất cả OM' }, ...omOptions]} onChange={(v) => set({ om: v, am: null })} />
          <Select style={{ width: 230 }} value={am ?? ALL}
            options={[{ value: ALL, label: 'Tất cả AM' }, ...amOptions]} onChange={(v) => set({ am: v === ALL ? null : v })} />
        </div>
      </div>
      {report.error && <Alert type="error" showIcon message="Không tải được báo cáo" description={String((report.error as Error).message)} />}
      {!data ? (
        <div className="card"><Spin /> <span style={{ marginLeft: 8 }}>Đang tổng hợp số liệu khu vực…</span></div>
      ) : !data.stores.length ? (
        <div className="card"><Empty description="Không có store nào trong phạm vi lọc" /></div>
      ) : (
        <AreaBody data={data} week={week!} fetching={report.isFetching} />
      )}
    </main>
  )
}

function AreaBody({ data, week, fetching }: { data: AreaReport; week: string; fetching: boolean }) {
  const band = data.tcphBandPct
  const total = useMemo(() => aggregate(data.stores, band), [data, band])
  const tree = useMemo(() => buildTree(data.stores, band), [data, band])
  const sel = data.trend.find((t) => t.weekStart === week)
  return (
    <div style={{ opacity: fetching ? 0.6 : 1 }}>
      <AreaKpis a={total} />
      <PerformanceTable tree={tree} total={total} data={data} week={week} />
      <section className="row two">
        <SchedulingStatus data={data} week={week} />
        <WeekMatrix data={data} week={week} />
      </section>
      <section className="row two">
        <TcphDeviation rows={data.stores} />
        <Secondments data={data} />
      </section>
      <WeeklyTrends data={data.trend} loading={false} week={week} tcphMin={sel?.tcphMin} tcphMax={sel?.tcphMax} tcphTarget={sel?.tcphTarget} />
      <WeekTable data={data.trend} week={week} area title="Số liệu khu vực theo tuần" fileName={`khu-vuc_tuan_${week}`} />
    </div>
  )
}

function buildTree(rows: AreaStoreRow[], band: number): Node[] {
  const oms = [...new Set(rows.map((r) => r.operationManager))]
  return oms.map((o) => {
    const omRows = rows.filter((r) => r.operationManager === o)
    const ams = [...new Set(omRows.map((r) => r.areaManager))]
    return {
      key: `om:${o}`, level: 0, name: o, agg: aggregate(omRows, band),
      children: ams.map((a) => {
        const amRows = omRows.filter((r) => r.areaManager === a)
        return {
          key: `am:${o}:${a}`, level: 1, name: a, agg: aggregate(amRows, band),
          children: amRows.map((r) => ({ key: r.storeCode, level: 2, name: `${r.storeCode} · ${r.storeName}`, agg: aggregate([r], band), row: r })),
        } as Node
      }),
    } as Node
  })
}

function AreaKpis({ a }: { a: Agg }) {
  const dev = a.actualFull ? pct(a.actualTc, a.forecastTc) : null
  const tiles: [string, string, string, string][] = [
    [a.notScheduled + a.stale > 0 ? 'alert' : 'key', 'Store có lịch', `${a.scheduled + a.stale}<small> / ${a.stores}</small>`,
      `Chưa có lịch ${a.none} · Không xếp được ${a.failed} · Lịch cũ ${a.stale}`],
    ['', 'TC dự báo tuần', fmt(a.forecastTc), a.actualTc == null ? 'Chưa có TC thực tế'
      : `Thực tế ${fmt(a.actualTc)}${a.actualFull ? ` · lệch ${signed(dev)}` : ' (chưa đủ 7 ngày)'}`],
    [a.laborHours != null && a.targetHoursMax != null && a.laborHours > a.targetHoursMax ? 'alert' : '', 'Giờ công / vùng target',
      `${fmt(a.laborHours)}<small>h</small>`, `Target ${fmt(a.targetHoursMin)}–${fmt(a.targetHoursMax)}h · NSO ${fmt(a.nsoHours)}h · phép ${fmt(a.alHours)}h`],
    [inBand(a.tcph, a) ? '' : 'alert', 'TCPH khu vực', `${fmt(a.tcph, 2)} <small>/ ${fmt(a.tcphMin, 2)}–${fmt(a.tcphMax, 2)}</small>`,
      `${a.inBand}/${a.scheduled + a.stale} store trong khung${a.actualTcph != null ? ` · thực tế ${fmt(a.actualTcph, 2)}` : ''}`],
    [(a.staffCoveragePct ?? 100) < 95 ? 'alert' : '', 'Đủ người / có quản lý', `${fmt(a.staffCoveragePct)}% <small>/ ${fmt(a.managerCoveragePct)}%</small>`,
      `Thiếu ${fmt(a.missingStaffHours)} giờ-người · ${fmt(a.hoursWithoutManager)} giờ không quản lý`],
    ['', 'Chi phí nhân sự ước tính', a.estLaborCost == null ? '—'
      : `${fmtMillion(a.estLaborCost)}${a.estLaborCostPct == null ? '' : ` <small>/ ${fmt(a.estLaborCostPct, 1)}%</small>`}`,
      a.estLaborCost == null ? 'Chưa có đơn giá' : '% doanh thu dự báo · đơn giá bình quân SAP'],
  ]
  return (
    <section className="kpis six">
      {tiles.map(([cls, label, value, desc]) => (
        <article key={label} className={`kpi ${cls}`}>
          <div className="label">{label}</div>
          <div className="value" dangerouslySetInnerHTML={{ __html: value }} />
          <div className="desc">{desc}</div>
        </article>
      ))}
    </section>
  )
}

function PerformanceTable({ tree, total, data, week }: { tree: Node[]; total: Agg; data: AreaReport; week: string }) {
  const tcphCell = (v: number | null, n: Node) => (v == null ? '—' : <b style={{ color: inBand(v, n.agg) ? 'var(--brand)' : 'var(--rust)' }}>{fmt(v, 2)}</b>)
  const columns: ColumnsType<Node> = [
    { title: 'OM / AM / Store', key: 'name', fixed: 'left', width: 300,
      render: (_, n) => n.row
        ? <Link to={`/scheduling?store=${n.row.storeCode}&week=${week}`}>{n.name}</Link>
        : <span>{n.level === 0 ? 'OM ' : 'AM '}{n.name} <small style={{ color: 'var(--muted)', fontWeight: 600 }}>· {n.agg.stores} store</small></span> },
    { title: 'Lịch', key: 'status', width: 120,
      render: (_, n) => n.row
        ? <Tooltip title={n.row.notReadyReason ?? (n.row.createdAt ? `Tạo ${n.row.createdAt} · ${n.row.createdBy ?? ''}` : '')}>
            <Tag color={STATUS_TAG[n.row.status]}>{n.row.status}</Tag></Tooltip>
        : <span style={{ color: n.agg.notScheduled + n.agg.stale ? 'var(--rust)' : undefined }}>{n.agg.scheduled + n.agg.stale}/{n.agg.stores} có lịch</span> },
    { title: 'TC', children: [
      { title: 'Dự báo', key: 'fc', align: 'right', width: 84, sorter: by((n) => n.agg.forecastTc), render: (_, n) => fmt(n.agg.forecastTc) },
      { title: 'Thực tế', key: 'act', align: 'right', width: 84, sorter: by((n) => n.agg.actualTc),
        render: (_, n) => (n.agg.actualTc == null ? '—' : `${fmt(n.agg.actualTc)}${n.agg.actualFull ? '' : '*'}`) },
      { title: 'TT vs DB', key: 'dev', align: 'right', width: 80, sorter: by((n) => (n.agg.actualFull ? pct(n.agg.actualTc, n.agg.forecastTc) : null)),
        render: (_, n) => { const v = n.agg.actualFull ? pct(n.agg.actualTc, n.agg.forecastTc) : null
          return <span style={{ color: v != null && Math.abs(v) > 10 ? 'var(--rust)' : undefined }}>{signed(v)}</span> } },
    ] },
    { title: 'Giờ công theo lịch', children: [
      { title: 'Reg + Train', key: 'labor', align: 'right', width: 90, sorter: by((n) => n.agg.laborHours), render: (_, n) => fmt(n.agg.laborHours) },
      { title: 'Target', key: 'target', align: 'right', width: 96,
        render: (_, n) => (n.agg.targetHoursMin == null ? '—' : `${fmt(n.agg.targetHoursMin)}–${fmt(n.agg.targetHoursMax)}`) },
      { title: 'NSO', key: 'nso', align: 'right', width: 60, render: (_, n) => fmt(n.agg.nsoHours) },
      { title: 'Phép', key: 'al', align: 'right', width: 60, render: (_, n) => fmt(n.agg.alHours) },
    ] },
    { title: 'TCPH', children: [
      { title: 'Theo lịch', key: 'tcph', align: 'right', width: 80, sorter: by((n) => n.agg.tcph), render: (_, n) => tcphCell(n.agg.tcph, n) },
      { title: 'Thực tế', key: 'atcph', align: 'right', width: 76, sorter: by((n) => n.agg.actualTcph), render: (_, n) => tcphCell(n.agg.actualTcph, n) },
      { title: 'Target', key: 'tt', align: 'right', width: 70, render: (_, n) => fmt(n.agg.tcphTarget, 2) },
      { title: 'Lệch target', key: 'tdev', align: 'right', width: 86, sorter: by((n) => pct(n.agg.tcph, n.agg.tcphTarget)),
        render: (_, n) => signed(pct(n.agg.tcph, n.agg.tcphTarget)) },
    ] },
    { title: 'Độ phủ', children: [
      { title: 'Đủ người', key: 'staff', align: 'right', width: 76, sorter: by((n) => n.agg.staffCoveragePct),
        render: (_, n) => (n.agg.staffCoveragePct == null ? '—' : <span style={{ color: n.agg.staffCoveragePct < 95 ? 'var(--rust)' : undefined }}>{fmt(n.agg.staffCoveragePct)}%</span>) },
      { title: 'Có QL', key: 'mgr', align: 'right', width: 70, sorter: by((n) => n.agg.managerCoveragePct),
        render: (_, n) => (n.agg.managerCoveragePct == null ? '—' : `${fmt(n.agg.managerCoveragePct)}%`) },
      { title: 'Skill', key: 'skill', align: 'right', width: 64, sorter: by((n) => n.agg.skillCoveragePct),
        render: (_, n) => (n.agg.skillCoveragePct == null ? '—' : `${fmt(n.agg.skillCoveragePct)}%`) },
    ] },
    { title: 'Chi phí NS ước tính', children: [
      { title: 'VND', key: 'cost', align: 'right', width: 84, sorter: by((n) => n.agg.estLaborCost), render: (_, n) => fmtMillion(n.agg.estLaborCost) },
      { title: '% DT', key: 'costp', align: 'right', width: 64, sorter: by((n) => n.agg.estLaborCostPct), render: (_, n) => (n.agg.estLaborCostPct == null ? '—' : `${fmt(n.agg.estLaborCostPct, 1)}%`) },
    ] },
    { title: 'Lỗi / cảnh báo', key: 'issues', align: 'right', width: 96, sorter: by((n) => n.agg.errors * 1000 + n.agg.warnings),
      render: (_, n) => <span><b style={{ color: n.agg.errors ? 'var(--rust)' : undefined }}>{n.agg.errors}</b> / {n.agg.warnings}</span> },
  ]

  const exportCsv = () =>
    downloadCsv(`hieu-suat-khu-vuc_${week}.csv`,
      ['OM', 'AM', 'Mã store', 'Tên store', 'Trạng thái lịch', 'TC dự báo', 'TC thực tế', 'Số ngày có TC thực tế', 'Giờ Reg + Train',
        'Giờ target min', 'Giờ target max', 'Giờ NSO', 'Giờ phép', 'TCPH theo lịch', 'TCPH thực tế', 'TCPH target', 'Đủ người (%)',
        'Có quản lý (%)', 'Skill (%)', 'Chi phí NS ước tính (VND)', 'Chi phí / doanh thu (%)', 'Lỗi', 'Cảnh báo'],
      data.stores.map((r) => [r.operationManager, r.areaManager, r.storeCode, r.storeName, r.status, r.forecastTc, r.actualTc, r.actualDays,
        r.laborHours, r.targetHoursMin, r.targetHoursMax, r.nsoHours, r.alHours, r.tcph, r.actualTcph, r.tcphTarget, r.staffCoveragePct,
        r.managerCoveragePct, r.skillCoveragePct, r.estLaborCost, r.estLaborCostPct, r.errorCount, r.warningCount]))

  const totalNode: Node = { key: 'total', level: 0, name: 'Tổng phạm vi lọc', agg: total }
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <div>
          <div className="card-title">Hiệu suất theo cơ cấu quản lý</div>
          <div className="card-sub">
            OM → AM → store · số của OM / AM tính lại từ tổng (TCPH = TC dự báo ÷ giờ công của các store đã có lịch) · sắp xếp trong từng cấp,
            ô trống luôn ở cuối · TC thực tế có * = chưa đủ 7 ngày · bấm tên store để mở Tổng quan store
          </div>
        </div>
        <Button size="small" icon={<DownloadOutlined />} onClick={exportCsv}>Xuất Excel (.csv)</Button>
      </div>
      <Table<Node> className="area-tree" size="small" bordered pagination={false} rowKey="key" columns={columns} dataSource={tree}
        expandable={{ defaultExpandAllRows: true }} scroll={{ x: 'max-content' }} rowClassName={(n) => `lvl-${n.level}`}
        summary={() => (
          <Table.Summary fixed="top">
            <Table.Summary.Row className="lvl-0">
              {columns.flatMap((c) => ('children' in c && c.children ? c.children : [c])).map((c, i) => (
                <Table.Summary.Cell key={i} index={i} align={(c as { align?: 'right' }).align}>
                  {i === 0 ? <b>Tổng phạm vi lọc · {total.stores} store</b>
                    : (c as { render?: (v: unknown, n: Node, i: number) => React.ReactNode }).render?.(null, totalNode, 0)}
                </Table.Summary.Cell>
              ))}
            </Table.Summary.Row>
          </Table.Summary>
        )} />
    </div>
  )
}

function SchedulingStatus({ data, week }: { data: AreaReport; week: string }) {
  const rows = data.stores.filter((r) => r.status !== 'Có lịch')
  const reason = (r: AreaStoreRow) =>
    r.status === 'Lịch cũ' ? `Điều động đổi lúc ${r.staleChangedAt ?? ''}, cần chạy lại`
      : r.status === 'Không xếp được' ? `Engine báo ${r.errorCount} lỗi`
        : r.notReadyReason ?? 'Đủ input, chưa bấm Tạo lịch'
  const exportCsv = () =>
    downloadCsv(`store-chua-co-lich_${week}.csv`, ['STT', 'Mã store', 'Tên store', 'AM', 'OM', 'Tuần', 'Trạng thái', 'Lý do', 'Số tuần chưa có lịch / 8'],
      rows.map((r, i) => [i + 1, r.storeCode, r.storeName, r.areaManager, r.operationManager, week, r.status, reason(r), r.missingWeeks]))
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <div className="card-title">Store cần xếp / chạy lại lịch</div>
          <div className="card-sub">Tuần {isoWeek(week)} · chưa có lịch, không xếp được hoặc lịch cũ · kèm số tuần thiếu lịch trong 8 tuần gần nhất</div>
        </div>
        <Button size="small" icon={<DownloadOutlined />} onClick={exportCsv} disabled={!rows.length}>Xuất Excel (.csv)</Button>
      </div>
      {!rows.length ? <div className="empty" style={{ padding: 24 }}>Tất cả store trong phạm vi lọc đã có lịch tuần này.</div> : (
        <Table<AreaStoreRow> size="small" rowKey="storeCode" pagination={rows.length > 12 ? { pageSize: 12, size: 'small' } : false}
          dataSource={rows}
          columns={[
            { title: 'Store', key: 'store', render: (_, r) => <Link to={`/scheduling?store=${r.storeCode}&week=${week}`}>{r.storeCode} · {r.storeName}</Link> },
            { title: 'AM', dataIndex: 'areaManager', width: 140 },
            { title: 'Trạng thái', key: 'st', width: 120, render: (_, r) => <Tag color={STATUS_TAG[r.status]}>{r.status}</Tag> },
            { title: 'Lý do', key: 'reason', render: (_, r) => reason(r) },
            { title: 'Thiếu / 8 tuần', dataIndex: 'missingWeeks', align: 'right', width: 100,
              sorter: (a, b) => a.missingWeeks - b.missingWeeks },
          ]} />
      )}
    </div>
  )
}

function WeekMatrix({ data, week }: { data: AreaReport; week: string }) {
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <div className="card-title">Lịch 8 tuần gần nhất</div>
          <div className="card-sub">✓ có lịch · ! lịch cũ · ✗ không xếp được · – chưa có lịch</div>
        </div>
      </div>
      <Table<AreaStoreRow> size="small" rowKey="storeCode" pagination={data.stores.length > 12 ? { pageSize: 12, size: 'small' } : false}
        dataSource={data.stores} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Store', key: 'store', fixed: 'left', render: (_, r) => `${r.storeCode} · ${r.storeName}` },
          ...data.weeks.map((w, i) => ({
            title: <span style={{ fontWeight: w === week ? 800 : 600 }}>T{isoWeek(w)}<br /><small>{ddmm(w)}</small></span>,
            key: w, align: 'center' as const, width: 54,
            render: (_: unknown, r: AreaStoreRow) => {
              const s = r.weekStatus[i]
              return <Tooltip title={s}><span className={`status-cell ${STATUS_CLASS[s]}`}>{STATUS_MARK[s]}</span></Tooltip>
            },
          })),
          { title: 'Thiếu', dataIndex: 'missingWeeks', align: 'right', width: 60, sorter: (a, b) => a.missingWeeks - b.missingWeeks },
        ]} />
    </div>
  )
}

function TcphDeviation({ rows }: { rows: AreaStoreRow[] }) {
  const done = rows.filter((r) => r.tcph != null && r.tcphTarget)
    .map((r) => ({ r, plan: pct(r.tcph, r.tcphTarget)!, act: pct(r.actualTcph, r.tcphTarget) }))
    .sort((a, b) => a.plan - b.plan)
  const band = rows.find((r) => r.tcphTarget && r.tcphMax)
  const bp = band ? 100 * (band.tcphMax! / band.tcphTarget! - 1) : 5
  const labels = done.map((d) => d.r.storeCode)
  const option = {
    textStyle: { fontFamily },
    grid: { left: 60, right: 40, top: 30, bottom: 30 },
    legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { color: plh.muted, fontSize: 11 } },
    tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => (v == null ? '—' : `${fmt(v, 1)}%`) },
    xAxis: { type: 'value', axisLabel: { formatter: '{value}%', color: plh.muted }, splitLine: { lineStyle: { color: plh.warm } } },
    yAxis: { type: 'category', data: labels, axisTick: { show: false }, axisLabel: { color: plh.text, fontWeight: 700 } },
    series: [
      { name: 'TCPH theo lịch vs target', type: 'bar', barMaxWidth: 16,
        data: done.map((d) => ({ value: Math.round(d.plan * 10) / 10, itemStyle: { color: Math.abs(d.plan) <= bp ? plh.green : plh.rust } })),
        label: { show: true, position: 'right', color: plh.text, fontSize: 10.5, formatter: (p: { value: number }) => `${fmt(p.value, 1)}%` },
        markArea: { silent: true, itemStyle: { color: plh.tintGreen, opacity: 0.6 }, data: [[{ xAxis: -bp }, { xAxis: bp }]] } },
      { name: 'TCPH thực tế vs target', type: 'bar', barMaxWidth: 16,
        data: done.map((d) => (d.act == null ? null : Math.round(d.act * 10) / 10)), itemStyle: { color: plh.overText } },
    ],
  }
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <div className="card-title">Store lệch TCPH so với target</div>
          <div className="card-sub">% lệch của TCPH tuần so với target của store · vùng xanh = khung ± {fmt(bp, 0)}% · thanh xanh dương = TC thực tế ÷ giờ lịch</div>
        </div>
      </div>
      {done.length ? <ReactECharts option={option} style={{ height: Math.max(180, 60 + done.length * 34) }} notMerge />
        : <Empty description="Chưa có store nào có lịch tuần này" />}
    </div>
  )
}

function Secondments({ data }: { data: AreaReport }) {
  const groups = new Map<string, { from: string; to: string; direction: string; days: number; hours: number; people: Set<string> }>()
  for (const s of data.secondments) {
    const k = `${s.homeStore}>${s.receivingStore}`
    const g = groups.get(k) ?? { from: s.homeStore, to: s.receivingStore, direction: s.direction, days: 0, hours: 0, people: new Set<string>() }
    g.days += 1
    g.hours += s.hours
    g.people.add(s.employeeName)
    groups.set(k, g)
  }
  const rows = [...groups.values()]
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <div className="card-title">Điều động nhân viên trong tuần</div>
          <div className="card-sub">Giờ công tính cho store nhận · "Trong khu vực" = cả hai store thuộc phạm vi lọc</div>
        </div>
      </div>
      {!rows.length ? <div className="empty" style={{ padding: 24 }}>Không có điều động nhân viên trong tuần này.</div> : (
        <Table size="small" rowKey={(g) => `${g.from}>${g.to}`} pagination={false} dataSource={rows}
          columns={[
            { title: 'Store cho mượn', dataIndex: 'from' },
            { title: 'Store nhận', dataIndex: 'to' },
            { title: 'Loại', dataIndex: 'direction' },
            { title: 'Nhân viên', key: 'p', render: (_, g) => [...g.people].join(', ') },
            { title: 'Ngày', dataIndex: 'days', align: 'right' },
            { title: 'Giờ', dataIndex: 'hours', align: 'right', render: (v: number) => fmt(v, 1) },
          ]} />
      )}
    </div>
  )
}
