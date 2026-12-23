// Báo cáo khu vực (OM / AM) [DECISION 23-Dec-2026, Thanh]: same measures and periods as trang "Báo cáo" (Weekly / Month to Week /
// Year to Week) for every store of the user: cards, one chart, one table OM -> AM -> store with the stores not scheduled yet.
// Weekly = plan of the chosen week (this week, W+1, W+2) + actual so far; MTW / YTW = actual, forecast for the days without.
import { CalendarOutlined, DownloadOutlined } from '@ant-design/icons'
import { Alert, Button, Collapse, Empty, Segmented, Select, Switch, Table, Tabs, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAreaReport } from '../api/hooks'
import { WorkingTime } from '../components/area/WorkingTime'
import { PeriodChart } from '../components/reports/PeriodChart'
import { ReportHeader } from '../components/reports/ReportHeader'
import { type GroupAgg, groupAgg, segmentAggs, type StoreAgg, storeAgg } from '../lib/area'
import { downloadCsv } from '../lib/csv'
import { addDays, ddmm, fmt, fmtMillion, isoWeek } from '../lib/format'
import { ads, type Agg, colShown, CPCH_MAX, CPCH_MIN, cpch, overHours, payrollMonthsUpTo, payrollPeriod, pctChange, weeksIn } from '../lib/report'
import { localIso, periodOptions, periodWeek, signed, type T } from '../lib/reportPeriods'
import { PageLoading } from '../../../shared/components/PageLoading'
import { useI18n } from '../../../shared/i18n/I18nContext'

type Tab = 'week' | 'mtw' | 'ytw'
type Segment = { start: string; end: string; label: string }
type Period = {
  tab: Tab
  /** Monday whose labor rate / bill value are used (as the store report) */
  anchor: string
  segments: Segment[]
  /** week of "Lịch đã xếp": the chosen week, or the last week of the period */
  refWeek: string
  /** Mondays of the period (MTW: which weeks a store misses) */
  weeks: string[]
}

const monday = (iso: string) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7))
const money = (v: number | null) => (v !== null && Math.abs(v) >= 1e9 ? `${fmt(v / 1e9, 2)} tỷ` : fmtMillion(v))
const cpchBad = (a: Agg) => { const v = cpch(a); return v !== null && (v < CPCH_MIN - 1e-9 || v > CPCH_MAX + 1e-9) }

function sourceText(a: Agg, t: T) {
  const est = a.estAttDays + a.estSchDays
  if (!a.costDays) return ''
  return !est ? 'SAP' : !a.sapDays ? t('Ước tính') : t('SAP {p}% số ngày + ước tính', { p: Math.min(99, Math.round((100 * a.sapDays) / a.costDays)) })
}
function overText(a: Agg, t: T) {
  const o = overHours(a)
  return o === null ? '' : o === 0 ? t('Trong khoảng') : `${o > 0 ? t('Vượt') : t('Thiếu')} ${fmt(Math.abs(o))}h`
}

// ---------- cards ----------

function Cards({ g, p, t, only, setOnly }: { g: GroupAgg; p: Period; t: T; only: boolean; setOnly: (v: boolean) => void }) {
  const { a, act } = g
  const n = g.stores.length
  const last = g.stores.map((s) => s.lastActual).filter((x): x is string => !!x).sort().pop()
  // weekly: actual so far vs the forecast of the same days; MTW / YTW: how far the actual goes
  const sub = (get: (x: Agg) => number | null, getF: (x: Agg) => number | null, show: (v: number | null) => string, shown = get) => {
    if (p.tab !== 'week') return last ? t('Thực tế đến {d}', { d: ddmm(last) }) : t('Chưa có số thực tế')
    if (!act?.days || !last) return t('Dự báo cả tuần')
    // only the stores with both numbers on every actual day: a store without a forecast would look like growth
    const both = g.stores.map((s) => s.act).filter((x): x is Agg => !!x && x.actualDays > 0 && x.forecastDays === x.actualDays && get(x) !== null && getF(x) !== null)
    const total = (f: (x: Agg) => number | null) => both.reduce((n0, x) => n0 + (f(x) ?? 0), 0)
    const raw = both.length ? pctChange(total(get), total(getF)) : null
    const d = raw !== null && Math.abs(raw) < 0.05 ? 0 : raw
    return `${t('Thực tế đến {d}', { d: ddmm(last) })}: ${show(shown(act))}${d === null ? '' : ` (${signed(d, 1, '%')} ${t('so với dự báo')})`}`
  }
  const hourNote = t('{a}/{n} store có giờ công', { a: fmt(g.hourStores), n })
  const fcNote = p.tab === 'week' ? t('{a}/{n} store có dự báo. % so với dự báo chỉ tính store có cả dự báo và thực tế', { a: g.stores.filter((s) => s.a.forecastDays > 0).length, n }) : undefined
  const cards: { key: string; label: string; value: string; sub: string; bad?: boolean; tip?: string }[] = [
    { key: 'sales', label: t('Sales (chưa VAT)'), value: money(a.sales), sub: sub((x) => x.sales, (x) => x.forecastSales, money), tip: fcNote },
    // same stores and days on both sides: the ADS gap to the forecast is the sales gap
    { key: 'ads', label: 'ADS', value: fmtMillion(ads(a)), sub: sub((x) => x.sales, (x) => x.forecastSales, fmtMillion, ads), tip: t('Average Daily Sales: sales chưa VAT bình quân 1 store 1 ngày (chỉ tính ngày có sales)') },
    { key: 'tc', label: 'TC', value: fmt(a.tc), sub: sub((x) => x.tc, (x) => x.forecastTc, fmt), tip: fcNote },
    { key: 'cups', label: t('Số ly'), value: fmt(a.cups), sub: sub((x) => x.cups, (x) => x.forecastCups, fmt), tip: fcNote },
    { key: 'hours', label: t('Giờ công'), value: a.hours === null ? '—' : `${fmt(a.hours)}h`, sub: [overText(a, t), hourNote].filter(Boolean).join(' · '),
      tip: t('Lệch so với giờ target (số ly ÷ 10 đến số ly ÷ 8) của các store có giờ công') },
    { key: 'cpch', label: 'CPCH', value: fmt(cpch(a), 2), bad: cpchBad(a), sub: `${t('Target')} 8–10 · ${hourNote}`, tip: t('Số ly ÷ giờ công, chỉ tính các store có giờ công') },
    { key: 'col', label: 'COL %', value: colShown(a) === null ? '—' : `${fmt(colShown(a), 1)}%`,
      sub: [sourceText(a, t), t('{a}/{n} store có chi phí', { a: fmt(g.colStores), n })].filter(Boolean).join(' · '),
      tip: [t('Chi phí nhân sự ÷ sales chưa VAT, chỉ tính các store có chi phí từ nửa số ngày trở lên. SAP = tháng đã chốt sổ'),
        a.salesDays && a.costDays < a.salesDays ? t('{p}% số ngày có chi phí', { p: Math.min(99, Math.round((100 * a.costDays) / a.salesDays)) }) : ''].filter(Boolean).join('. ') },
  ]
  return (
    <section className="ar-cards">
      {cards.map((c) => (
        <Tooltip key={c.key} title={c.tip}>
          <article className="ar-card">
            <label>{c.label}</label>
            <b className={c.bad ? 'rp-bad' : undefined}>{c.value}</b>
            <small>{c.sub}</small>
          </article>
        </Tooltip>
      ))}
      <button type="button" className={`ar-card ar-card-btn ${g.missing.length ? 'warn' : ''}`} onClick={() => setOnly(!only)} aria-pressed={only}>
        <label>{t('Lịch đã xếp / tổng store')} · {t('Tuần {n}', { n: isoWeek(p.refWeek) })}</label>
        <b>{fmt(g.scheduled)}<span> / {fmt(n)}</span></b>
        <small>{g.missing.length ? `${t('{n} store chưa xếp', { n: fmt(g.missing.length) })} · ${only ? t('bấm để xem tất cả') : t('bấm để lọc')}` : t('Tất cả store đã có lịch')}</small>
      </button>
    </section>
  )
}

// ---------- table OM -> AM -> store ----------

type Node = { key: string; level: 0 | 1 | 2; name: string; g: GroupAgg; store?: StoreAgg; children?: Node[] }

function buildTree(stores: StoreAgg[], onlyMissing: boolean): Node[] {
  const by = (list: StoreAgg[], get: (s: StoreAgg) => string) => [...new Set(list.map(get))].map((k) => [k, list.filter((s) => get(s) === k)] as const)
  // the filter hides rows only: OM / AM numbers stay those of all their stores
  const shown = (list: StoreAgg[]) => (onlyMissing ? list.filter((s) => !s.scheduled) : list)
  return by(stores, (s) => s.row.operationManager).filter(([, l]) => shown(l).length).map(([om, omStores]) => ({
    key: `om:${om}`, level: 0, name: om, g: groupAgg(omStores),
    children: by(omStores, (s) => s.row.areaManager).filter(([, l]) => shown(l).length).map(([am, amStores]) => ({
      key: `am:${om}:${am}`, level: 1, name: am, g: groupAgg(amStores),
      children: shown(amStores).map((s) => ({ key: s.row.storeCode, level: 2, name: `${s.row.storeCode} · ${s.row.storeName}`, g: groupAgg([s]), store: s })),
    })),
  }))
}

const STATUS_COLOR: Record<string, string> = { 'Có lịch': 'green', 'Lịch cũ': 'gold', 'Không xếp được': 'red', 'Chưa xếp': 'default' }
const SHOW_CODES = 6

function MissingCell({ x, p, t }: { x: Node; p: Period; t: T }) {
  if (x.store) {
    const s = x.store
    const miss = p.tab === 'mtw' ? p.weeks.filter((w) => !s.row.weeks.some((k) => k.weekStart === w && k.status !== 'Không xếp được')) : []
    const parts = [miss.length === p.weeks.length && miss.length ? t('Chưa có lịch tuần nào') : miss.length ? t('Thiếu {w}', { w: miss.map((w) => `W${isoWeek(w)}`).join(', ') }) : '', s.scheduled ? '' : s.row.notReadyReason ?? '']
    return <span className="rp-note">{parts.filter(Boolean).join(' · ') || (s.scheduled ? '' : t('Đủ dữ liệu, có thể xếp lịch'))}</span>
  }
  const m = x.g.missing
  if (!m.length) return <span className="rp-ok">{t('Đã xếp đủ')}</span>
  return (
    <Tooltip title={<div className="ar-tip">{m.map((s) => <div key={s.row.storeCode}>{s.row.storeCode} · {s.row.storeName}</div>)}</div>}>
      <span className="ar-miss"><b>{m.length} store</b>: {m.slice(0, SHOW_CODES).map((s) => s.row.storeCode).join(', ')}{m.length > SHOW_CODES ? ` +${m.length - SHOW_CODES}` : ''}</span>
    </Tooltip>
  )
}

function AreaTable({ stores, total, p, only, setOnly, t }: {
  stores: StoreAgg[]; total: GroupAgg; p: Period; only: boolean; setOnly: (v: boolean) => void; t: T
}) {
  const tree = useMemo(() => buildTree(stores, only), [stores, only])
  const groups = useMemo(() => tree.flatMap((o) => [o.key, ...(o.children ?? []).map((c) => c.key)]), [tree])
  const [open, setOpen] = useState<string[]>([])
  const week = p.tab === 'week'
  const withAct = (get: (a: Agg) => number | null, show: (v: number | null) => string) => (g: GroupAgg) => (
    <span className="rp-diff"><b>{show(get(g.a))}</b>{week && g.act !== null && g.act.days > 0 && <small>{t('Thực tế')} {show(get(g.act))}</small>}</span>
  )
  const part = (k: number, g: GroupAgg) => (g.stores.length > 1 && k < g.stores.length ? `${k}/${g.stores.length} store` : '')
  const cells: { key: string; title: string; tip?: string; width: number; val: (g: GroupAgg) => number | null; show: (g: GroupAgg) => React.ReactNode }[] = [
    { key: 'sales', title: t('Sales (chưa VAT)'), width: 135, val: (g) => g.a.sales, show: withAct((a) => a.sales, money) },
    { key: 'ads', title: 'ADS', tip: t('Average Daily Sales: sales chưa VAT bình quân 1 store 1 ngày (chỉ tính ngày có sales)'), width: 110, val: (g) => ads(g.a), show: withAct(ads, fmtMillion) },
    { key: 'tc', title: 'TC', width: 100, val: (g) => g.a.tc, show: withAct((a) => a.tc, fmt) },
    { key: 'cups', title: t('Số ly'), width: 105, val: (g) => g.a.cups, show: withAct((a) => a.cups, fmt) },
    { key: 'hours', title: t('Giờ công'), tip: t('Chấm công, ngày chưa có thì giờ Regular trên lịch. Lệch so với giờ target (số ly ÷ 10 đến số ly ÷ 8)'), width: 130, val: (g) => g.a.hours,
      show: (g) => {
        if (g.a.hours === null) return '—'
        const o = overHours(g.a)
        return <span className="rp-diff"><b>{fmt(g.a.hours)}h</b><small className={o ? (o > 0 ? 'rp-bad' : 'rp-warn') : undefined}>{overText(g.a, t)}</small></span>
      } },
    { key: 'cpch', title: 'CPCH', tip: t('Số ly ÷ giờ công, chỉ tính các store có giờ công'), width: 95, val: (g) => cpch(g.a),
      show: (g) => <span className="rp-diff"><b className={cpchBad(g.a) ? 'rp-bad' : undefined}>{fmt(cpch(g.a), 2)}</b><small>{g.hourStores ? part(g.hourStores, g) : ''}</small></span> },
    { key: 'col', title: 'COL %', tip: t('Chi phí nhân sự ÷ sales chưa VAT, chỉ tính các store có chi phí từ nửa số ngày trở lên. SAP = tháng đã chốt sổ'), width: 135, val: (g) => colShown(g.a),
      show: (g) => { const v = colShown(g.a); return v === null ? '—' : <span className="rp-diff"><b>{fmt(v, 1)}%</b><small>{[sourceText(g.a, t), part(g.colStores, g)].filter(Boolean).join(' · ')}</small></span> } },
  ]
  const columns: ColumnsType<Node> = [
    { title: 'OM / AM / Store', key: 'name', fixed: 'left', width: 285,
      render: (_, x) => <span className={`ar-name l${x.level}`} title={x.name}>{x.level === 0 ? <i>OM</i> : x.level === 1 ? <i>AM</i> : null}{x.name}{!x.store && <small>{x.g.stores.length} store</small>}</span> },
    ...cells.map((c) => ({
      key: c.key, width: c.width, align: 'right' as const, title: c.tip ? <Tooltip title={c.tip}>{c.title}</Tooltip> : c.title,
      sorter: (a: Node, b: Node) => (c.val(a.g) ?? -1) - (c.val(b.g) ?? -1), render: (_: unknown, x: Node) => c.show(x.g),
    })),
    { title: <Tooltip title={t('Lịch của tuần {n} đã lưu trên platform', { n: isoWeek(p.refWeek) })}>{t('Lịch đã xếp')}</Tooltip>, key: 'sched', width: 115, align: 'center',
      sorter: (a, b) => a.g.scheduled / a.g.stores.length - b.g.scheduled / b.g.stores.length,
      render: (_, x) => (x.store ? <span className="rp-diff"><Tag color={STATUS_COLOR[x.store.status]}>{t(x.store.status)}</Tag>
        {p.tab === 'mtw' && <small>{t('{a}/{n} tuần', { a: x.store.weeksDone, n: p.weeks.length })}</small>}</span>
        : <b className={x.g.missing.length ? 'rp-warn' : 'rp-ok'}>{x.g.scheduled}/{x.g.stores.length}</b>) },
    { title: t('Store chưa xếp lịch'), key: 'missing', width: 280, render: (_, x) => <MissingCell x={x} p={p} t={t} /> },
  ]
  const exportCsv = () => downloadCsv(`khu-vuc_${p.tab}_${p.segments[0].start}_${p.segments[p.segments.length - 1].end}.csv`,
    ['OM', 'AM', 'Mã store', 'Tên store', 'Sales chưa VAT', 'ADS', 'TC', 'Số ly', 'Giờ công', 'CPCH', 'COL %', `Lịch tuần ${isoWeek(p.refWeek)}`, 'Thiếu dữ liệu'],
    stores.filter((s) => !only || !s.scheduled).map((s) => [s.row.operationManager, s.row.areaManager, s.row.storeCode, s.row.storeName, s.a.sales, ads(s.a), s.a.tc, s.a.cups, s.a.hours,
      cpch(s.a), colShown(s.a), s.status, s.row.notReadyReason]))
  return (
    <div>
      <div className="ar-table-head">
        <b>{t('Chi tiết theo OM → AM → Store')}</b>
        <label className="ar-switch"><Switch size="small" checked={only} onChange={setOnly} /> {t('Chỉ store chưa xếp lịch tuần {n}', { n: isoWeek(p.refWeek) })}</label>
        <span className="ar-tools">
          <Button size="small" onClick={() => setOpen(open.length ? [] : groups)}>{open.length ? t('Thu gọn') : t('Mở tất cả')}</Button>
          <Button size="small" icon={<DownloadOutlined />} onClick={exportCsv}>{t('Xuất Excel (.csv)')}</Button>
        </span>
      </div>
      <Table<Node> className="ar-table" size="small" bordered pagination={false} rowKey="key" columns={columns} dataSource={tree} scroll={{ x: 1490 }}
        expandable={{ expandedRowKeys: open, onExpandedRowsChange: (k) => setOpen(k as string[]), expandRowByClick: true, indentSize: 18 }}
        rowClassName={(x) => `ar-l${x.level}`} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('Tất cả store đã có lịch')} /> }}
        summary={() => (
          <Table.Summary.Row className="rp-total">
            <Table.Summary.Cell index={0}>{t('Tổng')} · {total.stores.length} store</Table.Summary.Cell>
            {cells.map((c, i) => <Table.Summary.Cell key={c.key} index={i + 1} align="right">{c.show(total)}</Table.Summary.Cell>)}
            <Table.Summary.Cell index={cells.length + 1} align="center">{total.scheduled}/{total.stores.length}</Table.Summary.Cell>
            <Table.Summary.Cell index={cells.length + 2}>{total.missing.length ? t('{n} store chưa xếp', { n: fmt(total.missing.length) }) : ''}</Table.Summary.Cell>
          </Table.Summary.Row>
        )} />
    </div>
  )
}

// ---------- one period ----------

/** Segments where few stores have hours (no chấm công yet, not scheduled): the lines drop there, say why under the chart. */
function CoverageNote({ stores, p, t }: { stores: StoreAgg[]; p: Period; t: T }) {
  const by = new Map<number, string[]>()
  p.segments.forEach((s, i) => {
    const n = stores.filter((x) => x.segments[i].hours !== null).length
    if (n < stores.length * 0.8) by.set(n, [...(by.get(n) ?? []), s.label.split('\n')[0]])
  })
  if (!by.size) return null
  const text = [...by].map(([n, labels]) => `${labels.length === p.segments.length ? t('cả kỳ') : labels.join(', ')}: ${n}/${stores.length} store`).join(' · ')
  return <div className="rp-note">{t('Giờ công, CPCH và COL % chỉ gồm store có chấm công hoặc lịch')} ({text})</div>
}

function PeriodBody({ p, om, am, t, children }: { p: Period; om: string | null; am: string | null; t: T; children?: (stores: StoreAgg[]) => React.ReactNode }) {
  const q = useAreaReport(p.anchor, p.segments.map((s) => `${s.start}:${s.end}`).join(','), p.tab === 'week')
  const [only, setOnly] = useState(false)
  const stores = useMemo(() => (q.data?.stores ?? [])
    .filter((s) => (!om || s.operationManager === om) && (!am || s.areaManager === am)).map((s) => storeAgg(s, p.refWeek)), [q.data, om, am, p.refWeek])
  const total = useMemo(() => groupAgg(stores), [stores])
  const points = useMemo(() => segmentAggs(stores, p.segments.length), [stores, p.segments])
  if (q.error) return <Alert type="error" showIcon message={t('Không tải được báo cáo')} description={(q.error as Error).message} />
  if (!q.data) return <PageLoading />
  if (!stores.length) return <Empty description={t('Không có store nào trong phạm vi lọc')} />
  return (
    <>
      <Cards g={total} p={p} t={t} only={only} setOnly={setOnly} />
      <PeriodChart t={t} salesUnit={points.some((a) => (a.sales ?? 0) >= 1e9) ? 'tỷ' : 'tr'} points={points.map((a, i) => ({ label: p.segments[i].label, a }))} />
      <CoverageNote stores={stores} p={p} t={t} />
      <AreaTable stores={stores} total={total} p={p} only={only} setOnly={setOnly} t={t} />
      {children?.(stores)}
    </>
  )
}

type TabProps = { week: string; om: string | null; am: string | null; t: T }
const DAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']

function Weekly({ week, om, am, t }: TabProps) {
  const [i, setI] = useState(0)
  const w = addDays(week, 7 * i)
  const p = useMemo<Period>(() => ({
    tab: 'week', anchor: week, refWeek: w, weeks: [w],
    segments: DAYS.map((d, k) => { const x = addDays(w, k); return { start: x, end: x, label: `${t(d)}\n${ddmm(x)}` } }),
  }), [week, w, t])
  return (
    <div className="rp-body">
      <ReportHeader
        period={<>
          <Segmented value={i} onChange={(v) => setI(v as number)} options={[{ value: 0, label: t('Tuần này') }, { value: 1, label: 'W+1' }, { value: 2, label: 'W+2' }]} />
          <span className="rp-chip"><CalendarOutlined /><b>{t('Tuần {n}', { n: isoWeek(w) })}</b>{ddmm(w)} – {ddmm(addDays(w, 6))}/{addDays(w, 6).slice(0, 4)}</span>
        </>}
        note={t('Dự báo cả tuần (forecast + lịch), thực tế cộng dồn từng ngày')} />
      <PeriodBody p={p} om={om} am={am} t={t} />
    </div>
  )
}

function Mtw({ week, om, am, t }: TabProps) {
  const options = useMemo(() => periodOptions(week), [week])
  const [picked, setPicked] = useState<string | null>(null)
  const sel = options.find((o) => o.value === picked) ?? options[0]
  const isCurrent = sel === options[0]
  const to = isCurrent && addDays(week, 6) < sel.end ? addDays(week, 6) : sel.end
  const p = useMemo<Period>(() => {
    const wk = weeksIn(sel.start, to)
    return {
      tab: 'mtw', anchor: isCurrent ? week : periodWeek(sel.end), refWeek: wk[wk.length - 1].monday, weeks: wk.map((x) => x.monday),
      segments: wk.map((x) => ({ start: x.start, end: x.end, label: `${t('Tuần {n}', { n: isoWeek(x.monday) })}\n${ddmm(x.start)} – ${ddmm(x.end)}` })),
    }
  }, [sel, to, isCurrent, week, t])
  return (
    <div className="rp-body">
      <ReportHeader
        period={<Select value={sel.value} onChange={setPicked} style={{ width: 300 }} showSearch optionFilterProp="label"
          prefix={<span className="rp-prefix">{t('Kỳ lương')}</span>}
          options={options.map((o) => ({ value: o.value, label: `T${o.month}/${o.year} · ${ddmm(o.start)} – ${ddmm(o.end)}` }))} />}
        note={`${t('Cộng dồn đến {c}', { c: `${ddmm(to)}/${to.slice(0, 4)}` })} · ${t('ngày chưa có thực tế lấy dự báo')}`} />
      <PeriodBody p={p} om={om} am={am} t={t}>
        {(stores) => (
          <Collapse size="small" destroyOnHidden items={[{
            key: 'wt', label: <b>{t('Giờ công theo tháng (giờ trả lương, nghỉ có lương, OT từng store và nhân viên)')}</b>,
            children: <WorkingTime stores={stores.map((s) => s.row)} month={sel.value} />,
          }]} />
        )}
      </PeriodBody>
    </div>
  )
}

function Ytw({ week, om, am, t }: TabProps) {
  const curYear = payrollPeriod(week).year
  const [picked, setPicked] = useState<number | null>(null)
  const year = picked ?? curYear
  const isCurrent = year === curYear
  const anchor = isCurrent ? week : periodWeek(`${year}-12-25`)
  const end = isCurrent ? addDays(week, 6) : `${year}-12-25`
  const p = useMemo<Period>(() => {
    const months = payrollMonthsUpTo(anchor).map((m) => ({ ...m, end: m.end < end ? m.end : end }))
    const last = months[months.length - 1].end
    return { tab: 'ytw', anchor, refWeek: monday(last), weeks: [], segments: months.map((m) => ({ start: m.start, end: m.end, label: t('Tháng {m}', { m: m.month }) })) }
  }, [anchor, end, t])
  const from = p.segments[0].start
  const to = p.segments[p.segments.length - 1].end
  return (
    <div className="rp-body">
      <ReportHeader
        period={<Select value={year} onChange={setPicked} style={{ width: 190 }} prefix={<span className="rp-prefix">{t('Năm lương')}</span>}
          options={[curYear, curYear - 1, curYear - 2].map((y) => ({ value: y, label: String(y) }))} />}
        note={`${ddmm(from)}/${from.slice(0, 4)} – ${ddmm(to)}/${to.slice(0, 4)} · ${t('mỗi cột là 1 kỳ lương 26 → 25')}`} />
      <PeriodBody p={p} om={om} am={am} t={t} />
    </div>
  )
}

// ---------- page ----------

export function AreaPage() {
  const { t } = useI18n()
  const [sp, setSp] = useSearchParams()
  const week = monday(localIso())
  const tab: Tab = sp.get('tab') === 'mtw' ? 'mtw' : sp.get('tab') === 'ytw' ? 'ytw' : 'week'
  const om = sp.get('om') === '*' ? null : sp.get('om')
  const am = sp.get('am')
  const set = (next: Record<string, string | null>) => setSp((prev) => {
    const x = new URLSearchParams(prev)
    for (const [k, v] of Object.entries(next)) if (v) x.set(k, v); else x.delete(k)
    return x
  }, { replace: true })
  // OM / AM options: the stores of this week's report (the query of the Weekly tab, cached)
  const today = Array.from({ length: 7 }, (_, k) => addDays(week, k))
  const org = useAreaReport(week, today.map((d) => `${d}:${d}`).join(','), true).data?.stores ?? []
  const options = (get: (s: (typeof org)[number]) => string, list: typeof org) => [...new Set(list.map(get))]
    .map((x) => ({ value: x, label: `${x} · ${list.filter((s) => get(s) === x).length} store` }))
  const filters = (
    <div className="area-filters">
      <Select style={{ width: 250 }} value={om ?? ''} onChange={(v) => set({ om: v || null, am: null })} showSearch optionFilterProp="label"
        prefix={<span className="rp-prefix">OM</span>} options={[{ value: '', label: t('Tất cả OM') }, ...options((s) => s.operationManager, org)]} />
      <Select style={{ width: 250 }} value={am ?? ''} onChange={(v) => set({ am: v || null })} showSearch optionFilterProp="label"
        prefix={<span className="rp-prefix">AM</span>}
        options={[{ value: '', label: t('Tất cả AM') }, ...options((s) => s.areaManager, org.filter((s) => !om || s.operationManager === om))]} />
    </div>
  )
  const props = { week, om, am, t }
  return (
    <main className="page page-wide">
      <div className="card rp-card">
        <Tabs className="rp-tabs" activeKey={tab} onChange={(k) => set({ tab: k === 'week' ? null : k })} tabBarExtraContent={filters}
          items={[{ key: 'week', label: 'Weekly' }, { key: 'mtw', label: 'Month to Week' }, { key: 'ytw', label: 'Year to Week' }]} />
        {tab === 'week' ? <Weekly {...props} /> : tab === 'mtw' ? <Mtw {...props} /> : <Ytw {...props} />}
      </div>
    </main>
  )
}
