import type { BoardDay, Overview } from '../../api/client'
import { ddmm, fmt, fmtMillion } from '../../lib/format'
import { eventLabel } from '../../lib/rosterBoard'

export function KpiTiles({ ov }: { ov: Overview }) {
  const w = ov.week
  const days = ov.days.filter((d) => d.dayStatus === 'Mở cửa')
  const n = Math.max(days.length, 1)
  const sum = (f: (d: (typeof days)[number]) => number | null | undefined) => days.reduce((a, d) => a + (f(d) ?? 0), 0)
  const missing = sum((d) => d.missingStaffHours)
  const noMgr = sum((d) => d.hoursWithoutManager)
  const tMin = sum((d) => d.targetHoursMin)
  const tMax = sum((d) => d.targetHoursMax)
  const daysIn = days.filter((d) => d.tcphInTarget).length
  const floor = w.tcphMin ?? (w.tcphTarget ?? 0) * 0.95
  const ceil = w.tcphMax ?? (w.tcphTarget ?? 0) * 1.05
  const tiles: [string, string, string, string][] = [
    ['key', 'TC dự báo tuần', fmt(w.forecastTc), `Bình quân ${fmt((w.forecastTc ?? 0) / n)} bill/ngày · tc_p50`],
    [(w.laborHours ?? 0) > tMax ? 'alert' : '', 'Giờ công / vùng target', `${fmt(w.laborHours)}<small>h</small>`,
      `Target ${fmt(tMin)}–${fmt(tMax)}h · NSO thêm ${fmt(w.nsoHours)}h`],
    [w.tcphInTarget ? '' : 'alert', 'TCPH tuần', `${fmt(w.weeklyTcph, 2)} <small>/ ${fmt(floor, 2)}–${fmt(ceil, 2)}</small>`,
      `Target ${fmt(w.tcphTarget, 2)} ± 5% · ${daysIn}/${days.length} ngày trong khoảng`],
    [(w.staffCoveragePct ?? 0) < 95 ? 'alert' : '', 'Đủ người / có quản lý', `${fmt(w.staffCoveragePct)}% <small>/ ${fmt(w.managerCoveragePct)}%</small>`,
      `Thiếu ${fmt(missing)} giờ-người · ${noMgr} giờ không quản lý`],
    [w.skillCoveragePct != null && w.skillCoveragePct < 80 ? 'alert' : '', 'Skill quầy',
      w.skillCoveragePct == null ? '—' : `${fmt(w.skillCoveragePct)}%`,
      w.skillCoveragePct == null ? 'Chưa có Proficiency Chart' : 'Giờ quầy bắt buộc có nhân viên level 3'],
    ['', 'Chi phí nhân sự ước tính', w.estLaborCost == null ? '—'
      : `${fmtMillion(w.estLaborCost)}${w.estLaborCostPct == null ? '' : ` <small>/ ${fmt(w.estLaborCostPct, 1)}%</small>`}`,
      w.estLaborCost == null ? 'Chưa có đơn giá (labor-rates)'
        : `FT/QL ${fmtMillion(w.estFtCost)} · PT ${fmtMillion(w.estPtCost)} · % doanh thu dự báo · đơn giá bình quân SAP`],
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

/** WD / WK averages; holiday and double days (forecast day type) get their own card and are left out of WD / WK. */
export function DayTypeSummary({ ov, board = [] }: { ov: Overview; board?: BoardDay[] }) {
  const target = ov.week.tcphMin ?? (ov.week.tcphTarget ?? 0) * 0.95
  const ceil = ov.week.tcphMax ?? (ov.week.tcphTarget ?? 0) * 1.05
  const ev = new Map(board.map((b) => [b.workDate, eventLabel(b.dayType, b.eventKey)]))
  const kind = (date: string) => ev.get(date)?.tone ?? null          // 'mega' = double day, 'holiday'
  const grp = (f: (date: string, i: number) => boolean) => {
    const r = ov.days.filter((d, i) => f(d.workDate, i) && d.dayStatus === 'Mở cửa')
    const n = Math.max(r.length, 1)
    const tc = r.reduce((a, d) => a + (d.forecastTc ?? 0), 0)
    const h = r.reduce((a, d) => a + (d.regularHours ?? 0) + (d.trainingHours ?? 0), 0)
    const cost = r.some((d) => d.estLaborCost != null) ? r.reduce((a, d) => a + (d.estLaborCost ?? 0), 0) / n : null
    const names = r.map((d) => `${ev.get(d.workDate)?.label ?? ''} ${ddmm(d.workDate)}`.trim())
    return { cost, tc: tc / n, h: h / n, tcph: h ? tc / h : null, miss: r.reduce((a, d) => a + (d.missingStaffHours ?? 0), 0) / n,
      inT: r.filter((d) => d.tcphInTarget).length, n: r.length, names }
  }
  const all: [string, string, ReturnType<typeof grp>, boolean][] = [
    ['WD', 'Ngày thường (T2–T6)', grp((d, i) => i < 5 && !kind(d)), false],
    ['WK', 'Cuối tuần (T7–CN)', grp((d, i) => i >= 5 && !kind(d)), false],
    ['HD', 'Ngày lễ (Holiday)', grp((d) => kind(d) === 'holiday'), true],
    ['DD', 'Double day', grp((d) => kind(d) === 'mega'), true],
  ]
  const groups = all.filter(([, , g, special]) => !special || g.n > 0)
  return (
    <div className={`daytype n${groups.length}`}>
      {groups.map(([code, name, g, special]) => (
        <div key={code} className={`dt ${special ? `dt-${code.toLowerCase()}` : ''}`}>
          <span className="code">{code}</span>
          <div className="name">{name}{special && <small>{g.names.join(' · ')}</small>}</div>
          <div className="r"><span>TC dự báo</span><b>{fmt(g.tc)}</b></div>
          <div className="r"><span>Giờ công</span><b>{fmt(g.h, 1)}h</b></div>
          <div className="r"><span>TCPH</span>
            <b style={{ color: g.tcph !== null && g.tcph >= target && g.tcph <= ceil ? 'var(--brand)' : 'var(--rust)' }}>{fmt(g.tcph, 2)}</b></div>
          <div className="r"><span>Ngày đạt TCPH</span><b>{g.inT}/{g.n}</b></div>
          <div className="r"><span>Thiếu người</span><b>{fmt(g.miss, 1)} giờ-người</b></div>
          {g.cost != null && <div className="r"><span>Chi phí NS ước tính</span><b>{fmtMillion(g.cost)}/ngày</b></div>}
        </div>
      ))}
    </div>
  )
}
