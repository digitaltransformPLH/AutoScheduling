// Báo cáo khu vực (cho OM / AM), lọc theo tháng (kỳ lương 26 -> 25): giờ công của kỳ, KPI của tuần gần nhất có lịch trong kỳ
// và xu hướng 8 tuần tới tuần đó, theo OM → AM → store.
// Store lấy theo quyền của user; OM / AM lấy từ dim_store_detail (trống = "Chưa phân công").
import { Alert, Empty, Select, Spin } from 'antd'
import { useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { AreaReport } from '../api/client'
import { useAreaReport, useSchedules } from '../api/hooks'
import { WeeklyTrends } from '../components/overview/WeeklyTrends'
import { WeekTable } from '../components/overview/WeekTable'
import { WorkingTime, payrollMonthOf } from '../components/area/WorkingTime'
import { type Agg, aggregate } from '../lib/areaAgg'
import { addDays, ddmm, fmt, fmtMillion, isoWeek } from '../lib/format'

const ALL = '*'   // API: om=* = tất cả OM; không gửi om = OM đầu tiên

/** Payroll period of a month (yyyy-MM): 26th of the previous month -> 25th. */
function periodOf(month: string) {
  const [y, m] = month.split('-').map(Number)
  return { start: new Date(Date.UTC(y, m - 2, 26)).toISOString().slice(0, 10), end: `${month}-25` }
}

/** Monday of the week of a date (yyyy-MM-dd). */
function mondayOf(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`)
  return addDays(iso, -((d.getUTCDay() + 6) % 7))
}

const pct = (a?: number | null, b?: number | null) => (a == null || !b ? null : (100 * (a - b)) / b)
const signed = (v: number | null, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmt(v, d)}%`)
const inBand = (v: number | null | undefined, a: Agg) => v != null && a.tcphMin != null && a.tcphMax != null && v >= a.tcphMin && v <= a.tcphMax

export function AreaPage() {
  const [sp, setSp] = useSearchParams()
  const om = sp.get('om')
  const am = sp.get('am')
  const monthParam = sp.get('month')
  const set = (next: Record<string, string | null>) =>
    setSp((prev) => {
      const p = new URLSearchParams(prev)
      for (const [k, v] of Object.entries(next)) {
        if (v) p.set(k, v)
        else p.delete(k)
      }
      return p
    }, { replace: true })

  const schedules = useSchedules(null)
  const scheduled = useMemo(() => (schedules.data ?? []).filter((s) => s.status === 'Nháp').map((s) => s.weekStart).sort(), [schedules.data])
  // default month: payroll month of the latest scheduled week (else today)
  const month = monthParam ?? payrollMonthOf(scheduled.length ? addDays(scheduled[scheduled.length - 1], 3) : new Date().toISOString().slice(0, 10))
  const period = periodOf(month)
  // week of the KPI / trend: latest scheduled week overlapping the payroll period, else the week of the period end
  const week = scheduled.filter((w) => w <= period.end && addDays(w, 6) >= period.start).pop() ?? mondayOf(period.end)
  const report = useAreaReport(week, om, am)
  const data = report.data && report.data.weekStart === week ? report.data : undefined

  useEffect(() => {
    if (monthParam || !schedules.data) return
    set({ month })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthParam, schedules.data])

  // payroll months (kỳ lương 26 -> 25): 12 months back from next month
  const monthOptions = useMemo(() => {
    const now = new Date()
    return Array.from({ length: 13 }, (_, i) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1 - i, 1))
      const y = d.getUTCFullYear()
      const m = d.getUTCMonth() + 1
      const prev = new Date(Date.UTC(y, m - 2, 26))
      return { value: `${y}-${String(m).padStart(2, '0')}`,
        label: `T${m}/${y} · ${ddmm(prev.toISOString().slice(0, 10))} – 25/${String(m).padStart(2, '0')}` }
    })
  }, [])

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
            {` · Kỳ lương T${Number(month.slice(5, 7))}/${month.slice(0, 4)} (${ddmm(period.start)} – ${ddmm(period.end)})`}
          </div>
        </div>
        <div className="area-filters">
          <Select style={{ width: 240 }} value={month} options={monthOptions} onChange={(v) => set({ month: v })}
            title="Tháng (kỳ lương 26 → 25)" />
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
        <AreaBody data={data} week={week!} month={month} fetching={report.isFetching} />
      )}
    </main>
  )
}

function AreaBody({ data, week, month, fetching }: { data: AreaReport; week: string; month: string; fetching: boolean }) {
  const band = data.tcphBandPct
  const total = useMemo(() => aggregate(data.stores, band), [data, band])
  const sel = data.trend.find((t) => t.weekStart === week)
  return (
    <div style={{ opacity: fetching ? 0.6 : 1 }}>
      <div className="area-week-note">
        Chỉ số tuần {isoWeek(week)} ({ddmm(week)} – {ddmm(addDays(week, 6))}): tuần gần nhất có lịch trong kỳ lương · xu hướng 8 tuần tới tuần này
      </div>
      <AreaKpis a={total} />
      <WorkingTime stores={data.stores} month={month} />
      <WeeklyTrends data={data.trend} loading={false} week={week} tcphMin={sel?.tcphMin} tcphMax={sel?.tcphMax} tcphTarget={sel?.tcphTarget} stacked />
      <WeekTable data={data.trend} week={week} area title="Số liệu khu vực theo tuần" fileName={`khu-vuc_tuan_${week}`} />
    </div>
  )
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
      `${fmt(a.staffGapSlots)} khung giờ thiếu người`],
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
