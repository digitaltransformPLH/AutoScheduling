// "Báo cáo pilot" (18-Dec-2026, menu Quản trị hệ thống, Administrator only): follow the pilot stores week by week.
// - Forecast: TC / cups forecast (the stored schedule's forecast) vs actual, on the days that have actual sales; MAPE of the daily TC.
// - Hours: schedule (Regular) vs chấm công (else schedule), target = actual cups ÷ 10 .. ÷ 8, CPCH, COL % (SAP / estimate, as the
//   Weekly tab) vs 12% and vs the store's SAP COL of the 12 months before the pilot.
// - Edits: hand edits of the SM (set / off) per employee-day ÷ working shifts, hours added / removed, last-minute edits, reasons;
//   "Cập nhật lịch" (update) is counted apart (busy / leave changes, not a judgement on the engine).
import { Empty, Select, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import type { PilotReport as Report, PilotWeek, StoreReportDay } from '../../api/client'
import { usePilotReport, useStores } from '../../api/hooks'
import { addDays, ddmm, fmt, fmtMillion, isoWeek } from '../../lib/format'
import { type Agg, aggregate, colPct, CPCH_MAX, CPCH_MIN, cpch, overHours } from '../../lib/report'
import { PageLoading } from '../../../../shared/components/PageLoading'

type T = (vi: string, p?: Record<string, string | number>) => string

/** Pilot thresholds (docs/pilot/PILOT_PLAN.md §1, to be confirmed). */
const BIAS_MAX = 10
const MAPE_MAX = 15
const COL_MAX = 12
const EDIT_MAX = 20
const STORAGE = 'sched.pilot.stores'

const signed = (v: number | null, d = 1, unit = '') => (v === null ? '—' : `${v > 0 ? '+' : ''}${fmt(v, d)}${unit}`)
const good = (ok: boolean | null) => (ok === null ? undefined : ok ? 'pl-ok' : 'pl-bad')

type Forecast = { fTc: number; aTc: number; fCups: number; aCups: number; fSales: number; aSales: number; salesDays: number; apes: number[]; days: number }

/** Forecast vs actual on the days that have both (actual sales already loaded). */
function forecastFit(days: StoreReportDay[], from: string, to: string): Forecast {
  const r: Forecast = { fTc: 0, aTc: 0, fCups: 0, aCups: 0, fSales: 0, aSales: 0, salesDays: 0, apes: [], days: 0 }
  for (const d of days) {
    if (d.date < from || d.date > to || d.actualTc == null || d.forecastTc == null || !d.actualTc) continue
    r.days++
    r.fTc += d.forecastTc
    r.aTc += d.actualTc
    r.apes.push(Math.abs(d.forecastTc - d.actualTc) / d.actualTc)
    if (d.forecastCups != null && d.actualCups != null) { r.fCups += d.forecastCups; r.aCups += d.actualCups }
    if (d.forecastSales != null && d.actualSales) { r.fSales += d.forecastSales; r.aSales += d.actualSales; r.salesDays++ }
  }
  return r
}
const bias = (f: number, a: number) => (a ? (100 * (f - a)) / a : null)
const mape = (x: Forecast) => (x.apes.length ? (100 * x.apes.reduce((s, v) => s + v, 0)) / x.apes.length : null)

type Edits = Pick<PilotWeek, 'workShifts' | 'editedShifts' | 'updatedShifts' | 'editHoursAdded' | 'editHoursRemoved' | 'sameDayEdits'
  | 'pendingRequests'> & { weeks: number; scheduled: number; onTime: number }

function sumEdits(weeks: PilotWeek[]): Edits {
  const r: Edits = { workShifts: 0, editedShifts: 0, updatedShifts: 0, editHoursAdded: 0, editHoursRemoved: 0, sameDayEdits: 0,
    pendingRequests: 0, weeks: 0, scheduled: 0, onTime: 0 }
  for (const w of weeks) {
    r.weeks++
    if (w.hasSchedule) r.scheduled++
    if (onTime(w)) r.onTime++
    r.workShifts += w.workShifts
    r.editedShifts += w.editedShifts
    r.updatedShifts += w.updatedShifts
    r.editHoursAdded += w.editHoursAdded
    r.editHoursRemoved += w.editHoursRemoved
    r.sameDayEdits += w.sameDayEdits
    r.pendingRequests += w.pendingRequests
  }
  return r
}
/** Schedule made by the Friday before the week (SM routine: Thứ Sáu tạo lịch tuần sau). */
const onTime = (w: PilotWeek) => !!w.createdAt && w.createdAt.slice(0, 10) <= addDays(w.weekStart, -3)
const editPct = (e: Edits) => (e.workShifts ? (100 * e.editedShifts) / e.workShifts : null)

type Row = {
  key: string
  label: React.ReactNode
  fc: Forecast
  plan: Agg
  act: Agg
  edits: Edits
  baseline?: number | null
  week?: PilotWeek
  children?: Row[]
}

function makeRow(key: string, label: React.ReactNode, days: StoreReportDay[], from: string, to: string, weeks: PilotWeek[],
  baseline?: number | null, week?: PilotWeek): Row {
  return {
    key, label, baseline, week,
    fc: forecastFit(days, from, to),
    plan: aggregate(days, from, to, 'forecast'),
    act: aggregate(days, from, to, 'actual'),
    edits: sumEdits(weeks),
  }
}

function mondays(thisMonday: string) {
  const out: string[] = []
  for (let i = -25; i <= 2; i++) out.push(addDays(thisMonday, 7 * i))
  return out
}

function Kpi({ label, value, note, cls, tip }: { label: string; value: string; note?: string; cls?: string; tip?: string }) {
  return (
    <Tooltip title={tip}>
      <div className={`pl-kpi ${cls ?? ''}`}>
        <div className="pl-kpi-l">{label}</div>
        <div className="pl-kpi-v">{value}</div>
        {note && <div className="pl-kpi-n">{note}</div>}
      </div>
    </Tooltip>
  )
}

export function PilotReport({ thisMonday, t }: { thisMonday: string; t: T }) {
  const stores = useStores(false)
  const [picked, setPicked] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(STORAGE) ?? '[]') as string[] } catch { return [] }
  })
  const [from, setFrom] = useState(addDays(thisMonday, -21))
  const [to, setTo] = useState(thisMonday)
  useEffect(() => { localStorage.setItem(STORAGE, JSON.stringify(picked)) }, [picked])
  // nothing chosen yet: start with the user's first store (the pilot list is chosen here and remembered in the browser)
  useEffect(() => {
    if (!picked.length && stores.data?.length) setPicked([stores.data[0].storeCode])
  }, [picked.length, stores.data])
  const q = usePilotReport(picked, from, to)
  const r: Report | undefined = q.data
  const weekOpts = mondays(thisMonday).map((m) => ({ value: m, label: `W${isoWeek(m)} · ${ddmm(m)} – ${ddmm(addDays(m, 6))}` }))

  const { rows, total } = useMemo(() => {
    if (!r) return { rows: [] as Row[], total: null as Row | null }
    const end = addDays(r.to, 6)
    const rows = r.stores.map((s) => {
      const row = makeRow(s.storeCode, <b>{s.storeCode} · {s.storeName}</b>, s.days, r.from, end, s.weeks, s.baselineColPct)
      row.children = s.weeks.map((w) => makeRow(`${s.storeCode}|${w.weekStart}`,
        <span>W{isoWeek(w.weekStart)} · {ddmm(w.weekStart)}</span>, s.days, w.weekStart, addDays(w.weekStart, 6), [w], s.baselineColPct, w))
      return row
    })
    const total = makeRow('total', <b>{t('Tổng {n} store', { n: r.stores.length })}</b>, r.stores.flatMap((s) => s.days), r.from, end,
      r.stores.flatMap((s) => s.weeks))
    return { rows, total }
  }, [r, t])

  const columns: ColumnsType<Row> = [
    { title: t('Store / tuần'), key: 'label', fixed: 'left', width: 230, render: (_, x) => x.label },
    {
      title: t('Dự báo vs thực tế'), children: [
        { title: <Tooltip title={t('TC dự báo → thực tế, trên các ngày đã có sales; % = (dự báo − thực tế) ÷ thực tế')}>TC</Tooltip>, key: 'tc', width: 150, align: 'right',
          render: (_, x) => {
            const b = bias(x.fc.fTc, x.fc.aTc)
            return x.fc.days ? <span>{fmt(x.fc.fTc)} → {fmt(x.fc.aTc)} <span className={good(b === null ? null : Math.abs(b) <= BIAS_MAX)}>{signed(b, 1, '%')}</span></span> : '—'
          } },
        { title: <Tooltip title={t('Sai số tuyệt đối trung bình của TC từng ngày')}>MAPE</Tooltip>, key: 'mape', width: 70, align: 'right',
          render: (_, x) => { const m = mape(x.fc); return <span className={good(m === null ? null : m <= MAPE_MAX)}>{m === null ? '—' : `${fmt(m, 1)}%`}</span> } },
        { title: t('Số ly'), key: 'cups', width: 80, align: 'right',
          render: (_, x) => { const b = x.fc.aCups ? bias(x.fc.fCups, x.fc.aCups) : null; return <span className={good(b === null ? null : Math.abs(b) <= BIAS_MAX)}>{signed(b, 1, '%')}</span> } },
        { title: <Tooltip title={t('Average Daily Sales: sales chưa VAT bình quân 1 store 1 ngày, dự báo → thực tế, trên các ngày có cả hai')}>ADS</Tooltip>, key: 'ads', width: 180, align: 'right',
          render: (_, x) => {
            const n = x.fc.salesDays
            const b = n ? bias(x.fc.fSales, x.fc.aSales) : null
            return n ? <span>{fmtMillion(x.fc.fSales / n)} → {fmtMillion(x.fc.aSales / n)} <span className={good(b === null ? null : Math.abs(b) <= BIAS_MAX)}>{signed(b, 1, '%')}</span></span> : '—'
          } },
      ],
    },
    {
      title: t('Giờ công'), children: [
        { title: <Tooltip title={t('Giờ Regular của lịch đang lưu, cả kỳ')}>{t('Lịch')}</Tooltip>, key: 'plan', width: 80, align: 'right', render: (_, x) => fmt(x.plan.hours, 1) },
        { title: <Tooltip title={t('Ngày đã có sales: giờ chấm công, chưa có chấm công thì giờ lịch')}>{t('Thực tế')}</Tooltip>, key: 'act', width: 80, align: 'right',
          render: (_, x) => <span>{fmt(x.act.hours, 1)}{x.act.source === 'mixed' || x.act.source === 'schedule' ? <span className="rp-note"> ~</span> : null}</span> },
        { title: <Tooltip title={t('Số ly thực tế ÷ 10 đến ÷ 8 (CPCH 8–10)')}>{t('Target')}</Tooltip>, key: 'target', width: 110, align: 'right',
          render: (_, x) => (x.act.hourCups ? `${fmt(x.act.hourCups / CPCH_MAX, 0)}–${fmt(x.act.hourCups / CPCH_MIN, 0)}` : '—') },
        { title: <Tooltip title={t('Giờ thực tế ngoài khoảng target: + dư, − thiếu')}>{t('Lệch')}</Tooltip>, key: 'over', width: 70, align: 'right',
          render: (_, x) => { const o = overHours(x.act); return <span className={good(o === null ? null : o === 0)}>{signed(o, 0)}</span> } },
        { title: <Tooltip title={t('Số ly thực tế ÷ giờ thực tế')}>CPCH</Tooltip>, key: 'cpch', width: 70, align: 'right',
          render: (_, x) => { const c = cpch(x.act); return <span className={good(c === null ? null : c >= CPCH_MIN && c <= CPCH_MAX)}>{fmt(c, 2)}</span> } },
      ],
    },
    { title: <Tooltip title={t('Chi phí nhân sự ÷ sales chưa VAT của ngày đã có sales (SAP khi tháng đã có, còn lại ước tính). Dòng dưới: COL SAP của store 12 tháng trước pilot')}>COL %</Tooltip>,
      key: 'col', width: 100, align: 'right',
      render: (_, x) => {
        const c = colPct(x.act)
        return (
          <span>
            <span className={good(c === null ? null : c <= COL_MAX && (x.baseline == null || c <= x.baseline))}>{c === null ? '—' : `${fmt(c, 1)}%`}</span>
            {c !== null && x.act.costDays < x.act.actualDays && <div className="rp-note pl-bad">{t('chỉ {n}/{m} ngày', { n: x.act.costDays, m: x.act.actualDays })}</div>}
            {x.baseline != null && <div className="rp-note">{t('trước')} {fmt(x.baseline, 1)}%</div>}
          </span>
        )
      } },
    {
      title: t('Sửa ca'), children: [
        { title: <Tooltip title={t('NV-ngày SM sửa tay ÷ số ca Làm của lịch')}>{t('Ca SM sửa')}</Tooltip>, key: 'edit', width: 120, align: 'right',
          render: (_, x) => { const p = editPct(x.edits); return <span>{x.edits.editedShifts}/{x.edits.workShifts} <span className={good(p === null ? null : p <= EDIT_MAX)}>{p === null ? '' : `${fmt(p, 1)}%`}</span></span> } },
        { title: <Tooltip title={t('Giờ ca thêm / bớt do SM sửa tay')}>{t('Giờ +/−')}</Tooltip>, key: 'eh', width: 100, align: 'right',
          render: (_, x) => (x.edits.editedShifts ? `+${fmt(x.edits.editHoursAdded, 1)} / −${fmt(x.edits.editHoursRemoved, 1)}` : '—') },
        { title: <Tooltip title={t('Ca sửa trong ngày làm hoặc sau đó (sửa phút chót)')}>{t('Trong ngày')}</Tooltip>, key: 'sd', width: 80, align: 'right', render: (_, x) => x.edits.sameDayEdits || '—' },
        { title: <Tooltip title={t('Ca đổi do "Cập nhật lịch" (lịch bận / phép / đi hỗ trợ đổi), không tính vào % SM sửa')}>{t('Cập nhật lịch')}</Tooltip>, key: 'up', width: 90, align: 'right', render: (_, x) => x.edits.updatedShifts || '—' },
      ],
    },
    { title: <Tooltip title={t('Lịch tạo trước hoặc trong thứ Sáu tuần trước = đúng hạn (tạo lại lịch thì tính lần tạo cuối)')}>{t('Tạo lịch')}</Tooltip>, key: 'made', width: 120,
      render: (_, x) => x.week
        ? (x.week.hasSchedule
          ? <span className={good(onTime(x.week))}>{x.week.createdAt ? `${ddmm(x.week.createdAt.slice(0, 10))} ${x.week.createdAt.slice(11, 16)}` : '✓'}</span>
          : <Tag color="red">{t('Chưa có lịch')}</Tag>)
        : `${x.edits.onTime}/${x.edits.weeks} ${t('đúng hạn')}` },
  ]

  const reasonRows = useMemo(() => {
    if (!r) return []
    const label = new Map(r.reasons.map((x) => [x.code, x.label]))
    const all = new Map<string, { code: string; shifts: number; hours: number; byStore: Record<string, number> }>()
    for (const s of r.stores) {
      for (const w of s.weeks) {
        for (const x of w.reasons) {
          const e = all.get(x.code) ?? { code: x.code, shifts: 0, hours: 0, byStore: {} }
          e.shifts += x.shifts
          e.hours += x.hoursDelta
          e.byStore[s.storeCode] = (e.byStore[s.storeCode] ?? 0) + x.shifts
          all.set(x.code, e)
        }
      }
    }
    const total = [...all.values()].reduce((a, x) => a + x.shifts, 0)
    return [...all.values()].sort((a, b) => b.shifts - a.shifts).map((x) => ({
      ...x, total, label: x.code ? t(label.get(x.code) ?? x.code) : t('Chưa có lý do (sửa trước khi bắt buộc)'),
    }))
  }, [r, t])

  if (stores.isLoading) return <PageLoading />
  const e = total?.edits
  const ep = e ? editPct(e) : null
  const tb = total ? bias(total.fc.fTc, total.fc.aTc) : null
  const cb = total && total.fc.aCups ? bias(total.fc.fCups, total.fc.aCups) : null
  const tm = total ? mape(total.fc) : null
  const tc = total ? cpch(total.act) : null
  const tcol = total ? colPct(total.act) : null

  return (
    <div className="pl">
      <div className="rp-bar">
        <div className="rp-bar-period">
          <Select mode="multiple" style={{ minWidth: 360, maxWidth: 640 }} maxTagCount={4} placeholder={t('Chọn store pilot')}
            value={picked} onChange={setPicked} showSearch optionFilterProp="label" loading={stores.isLoading}
            options={(stores.data ?? []).map((x) => ({ value: x.storeCode, label: `${x.storeCode} · ${x.storeName}` }))} />
          <Select style={{ width: 220 }} value={from} onChange={(v) => { setFrom(v); if (v > to) setTo(v) }} options={weekOpts} prefix={t('Từ')} />
          <Select style={{ width: 220 }} value={to} onChange={(v) => { setTo(v); if (v < from) setFrom(v) }} options={weekOpts} prefix={t('đến')} />
        </div>
        <div className="rp-bar-note">{t('Danh sách store được nhớ trên trình duyệt. Số thực tế chỉ tính ngày đã có sales (đến hôm qua).')}</div>
      </div>

      {!picked.length ? <Empty description={t('Chọn store pilot')} />
        : q.isLoading || !r ? <PageLoading />
          : (
            <>
              <div className="pl-kpis">
                <Kpi label={t('Lệch TC dự báo')} value={signed(tb, 1, '%')} cls={good(tb === null ? null : Math.abs(tb) <= BIAS_MAX)}
                  note={`${t('ngưỡng')} ±${BIAS_MAX}% · ${t('số ly')} ${signed(cb, 1, '%')}`} tip={t('(Dự báo − thực tế) ÷ thực tế, các ngày đã có sales')} />
                <Kpi label={t('MAPE TC ngày')} value={tm === null ? '—' : `${fmt(tm, 1)}%`} cls={good(tm === null ? null : tm <= MAPE_MAX)}
                  note={`${t('ngưỡng')} ≤ ${MAPE_MAX}% · ${total?.fc.days ?? 0} ${t('store-ngày')}`} />
                <Kpi label={t('ADS thực tế')} value={total?.fc.salesDays ? fmtMillion(total.fc.aSales / total.fc.salesDays) : '—'}
                  note={total?.fc.salesDays ? `${t('dự báo')} ${fmtMillion(total.fc.fSales / total.fc.salesDays)} (${signed(bias(total.fc.fSales, total.fc.aSales), 1, '%')})` : undefined}
                  tip={t('Average Daily Sales: sales chưa VAT bình quân 1 store 1 ngày, các ngày có cả thực tế và dự báo')} />
                <Kpi label={t('CPCH thực tế')} value={fmt(tc, 2)} cls={good(tc === null ? null : tc >= CPCH_MIN && tc <= CPCH_MAX)}
                  note={`${t('khoảng')} ${CPCH_MIN}–${CPCH_MAX} · ${t('lịch')} ${fmt(total ? cpch(total.plan) : null, 2)}`} tip={t('Số ly thực tế ÷ giờ chấm công (chưa có chấm công: giờ lịch)')} />
                <Kpi label="COL %" value={tcol === null ? '—' : `${fmt(tcol, 1)}%`} cls={good(tcol === null ? null : tcol <= COL_MAX)}
                  note={`${t('trần')} ${COL_MAX}%${total && total.act.costDays < total.act.actualDays ? ` · ${t('chỉ {n}/{m} ngày', { n: total.act.costDays, m: total.act.actualDays })}` : ''}`} tip={t('Chi phí nhân sự ÷ sales chưa VAT, các ngày đã có sales')} />
                <Kpi label={t('% ca SM sửa')} value={ep === null ? '—' : `${fmt(ep, 1)}%`} cls={good(ep === null ? null : ep <= EDIT_MAX)}
                  note={e ? `${e.editedShifts}/${e.workShifts} ${t('ca')} · ${t('ngưỡng')} ≤ ${EDIT_MAX}%` : undefined} />
                <Kpi label={t('Lịch đúng hạn')} value={e ? `${e.onTime}/${e.weeks}` : '—'} cls={good(e ? e.onTime === e.weeks : null)}
                  note={e ? `${t('chờ AM duyệt')}: ${e.pendingRequests} ${t('lịch')}` : undefined} tip={t('Store-tuần có lịch tạo trước hoặc trong thứ Sáu tuần trước (tạo lại lịch thì tính lần tạo cuối)')} />
              </div>

              <Table<Row> size="small" bordered pagination={false} rowKey="key" columns={columns} dataSource={rows}
                scroll={{ x: 1880 }} expandable={{ defaultExpandAllRows: false }}
                summary={() => total && (
                  <Table.Summary fixed="bottom">
                    <Table.Summary.Row className="rp-total">
                      {columns.flatMap((c) => ('children' in c && c.children ? c.children : [c])).map((c, i) => {
                        const col = c as { render?: (v: unknown, x: Row, i: number) => React.ReactNode; align?: 'right' }
                        return <Table.Summary.Cell key={i} index={i} align={col.align}>{col.render ? col.render(null, total, 0) : null}</Table.Summary.Cell>
                      })}
                    </Table.Summary.Row>
                  </Table.Summary>
                )} />

              <h4 className="pl-h">{t('Lý do sửa ca')}</h4>
              {!reasonRows.length ? <Empty description={t('Chưa có ca nào được sửa tay')} /> : (
                <Table size="small" bordered pagination={false} rowKey="code" dataSource={reasonRows} scroll={{ x: 900 }}
                  columns={[
                    { title: t('Lý do'), key: 'label', width: 300, render: (_, x) => x.label },
                    { title: t('Số ca'), key: 'n', width: 220, render: (_, x) => (
                      <div className="pl-bar"><span style={{ width: `${(100 * x.shifts) / Math.max(1, x.total)}%` }} /><b>{x.shifts}</b>
                        <span className="rp-note"> · {fmt((100 * x.shifts) / Math.max(1, x.total), 0)}%</span></div>
                    ) },
                    { title: <Tooltip title={t('Giờ ca thêm (+) / bớt (−) của các ca sửa vì lý do này')}>{t('Giờ +/−')}</Tooltip>, key: 'h', width: 90, align: 'right', render: (_, x) => signed(x.hours, 1) },
                    ...r.stores.map((s) => ({ title: s.storeCode, key: s.storeCode, width: 70, align: 'right' as const, render: (_: unknown, x: { byStore: Record<string, number> }) => x.byStore[s.storeCode] || '—' })),
                  ]} />
              )}
            </>
          )}
    </div>
  )
}
