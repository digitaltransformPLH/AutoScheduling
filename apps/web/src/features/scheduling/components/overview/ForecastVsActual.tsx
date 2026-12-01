// Forecast vs actual bills per day of the week + TCPH the schedule really got (actual bills / scheduled hours).
import type { BoardDay, Overview } from '../../api/client'
import { ddmm, fmt } from '../../lib/format'

export function ForecastVsActual({ ov, board }: { ov: Overview; board?: BoardDay[] }) {
  const act = new Map((board ?? []).map((b) => [b.workDate, b.actualTc ?? null]))
  const min = ov.week.tcphMin
  const max = ov.week.tcphMax
  const rows = ov.days.filter((d) => d.dayStatus === 'Mở cửa').map((d) => {
    const h = (d.regularHours ?? 0) + (d.trainingHours ?? 0)
    const a = act.get(d.workDate) ?? null
    return { d, a, dev: a != null && d.forecastTc ? (100 * (a - d.forecastTc)) / d.forecastTc : null, atcph: a != null && h ? a / h : null }
  })
  const has = rows.some((r) => r.a != null)
  const sumF = rows.reduce((s, r) => s + (r.a != null ? r.d.forecastTc ?? 0 : 0), 0)
  const sumA = rows.reduce((s, r) => s + (r.a ?? 0), 0)
  const inBand = (v: number | null) => v != null && min != null && max != null && v >= min && v <= max
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <div className="card-title">Dự báo vs thực tế theo ngày</div>
          <div className="card-sub">
            {has ? `Bill thực tế (các ngày đã có): ${fmt(sumA)} vs dự báo ${fmt(sumF)} · lệch ${fmt(sumF ? (100 * (sumA - sumF)) / sumF : null, 1)}%`
              : 'Chưa có TC thực tế của tuần này (tuần tương lai hoặc chưa nạp bill)'}
          </div>
        </div>
      </div>
      <table className="mini-table">
        <thead>
          <tr><th>Ngày</th><th>TC dự báo</th><th>TC thực tế</th><th>Lệch</th><th>TCPH lịch</th><th>TCPH thực tế</th></tr>
        </thead>
        <tbody>
          {rows.map(({ d, a, dev, atcph }) => (
            <tr key={d.workDate}>
              <td>{d.weekday} {ddmm(d.workDate)}</td>
              <td>{fmt(d.forecastTc)}</td>
              <td>{fmt(a)}</td>
              <td style={{ color: dev != null && Math.abs(dev) > 10 ? 'var(--rust)' : undefined }}>
                {dev == null ? '—' : `${dev > 0 ? '+' : ''}${fmt(dev, 1)}%`}</td>
              <td style={{ color: inBand(d.tcph ?? null) ? 'var(--brand)' : 'var(--rust)', fontWeight: 700 }}>{fmt(d.tcph, 2)}</td>
              <td style={{ color: atcph == null ? undefined : inBand(atcph) ? 'var(--brand)' : 'var(--rust)', fontWeight: 700 }}>{fmt(atcph, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
