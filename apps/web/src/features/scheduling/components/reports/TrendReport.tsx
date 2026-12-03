// "Báo cáo xu hướng chung" of a store around the selected week (like Palexy): KPI of the week, TCPH and hours by day
// (vs the same day last week), weekly trends of TCPH (all / weekdays / weekend), labour hours, transactions and sales.
import type { Overview, WeekTrend } from '../../api/client'
import { ddmm, fmt, isoWeek } from '../../lib/format'
import { plh } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = { ov: Overview; trend?: WeekTrend[]; prev?: Overview }

export function TrendReport({ ov, trend, prev }: Props) {
  const { t } = useI18n()
  const w = ov.week
  const days = ov.days
  const leave = ov.roster.filter((r) => r.dayType === 'Nghỉ phép').reduce((a, r) => a + r.hours, 0)
  const working = (w.laborHours ?? 0) + (w.nsoHours ?? 0)
  const cur = trend?.find((t) => t.weekStart === w.weekStart)
  const actualFull = !!cur && cur.actualDays >= 7 && cur.actualTc != null

  const labels = days.map((d) => `${t(d.weekday).replace('Thứ ', 'T')}\n${ddmm(d.workDate)}`)
  const all = trend ?? []
  const tr = all.filter((t) => t.hasSchedule)
  const trLabels = tr.map((x) => `${t('T{n}', { n: isoWeek(x.weekStart) })}\n${ddmm(x.weekStart)}`)
  const trSel = tr.findIndex((t) => t.weekStart === w.weekStart)
  const tcLabels = all.map((x) => `${t('T{n}', { n: isoWeek(x.weekStart) })}\n${ddmm(x.weekStart)}`)
  const tcSel = all.findIndex((t) => t.weekStart === w.weekStart)
  // weeks of a chart = first..last week with a value in one of its series
  const span = (series: (number | null)[][]) => {
    const has = all.map((_, i) => series.some((x) => x[i] != null))
    const a = has.indexOf(true)
    const b = has.lastIndexOf(true)
    const keep = (xs: (number | null)[] | string[]) => (a < 0 ? [] : xs.slice(a, b + 1))
    return { labels: keep(tcLabels) as string[], series: series.map((x) => keep(x) as (number | null)[]), sel: a < 0 ? -1 : tcSel - a }
  }
  const tc = span([
    all.map((x) => x.forecastTc ?? null),
    all.map((x) => (x.actualDays >= 7 ? x.actualTc ?? null : null)),
  ])
  const sales = span([
    all.map((x) => (x.estRevenue != null ? x.estRevenue / 1e6 : null)),
    all.map((x) => ((x.salesDays ?? 0) >= 7 && x.actualSales != null ? x.actualSales / 1e6 : null)),
  ])
  const band = { min: w.tcphMin, max: w.tcphMax, label: t('khung TCPH') }
  // Regular + Training hours by day vs the same weekday of last week; budget = forecast TC / TCPH target
  const work = (d?: { regularHours?: number | null; trainingHours?: number | null }) => (d ? (d.regularHours ?? 0) + (d.trainingHours ?? 0) : null)
  const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay()
  const prevByDow = new Map((prev?.days ?? []).map((d) => [dow(d.workDate), work(d)]))
  const open = (d: (typeof days)[number]) => d.dayStatus === 'Mở cửa'
  const budget = days.map((d) => (open(d) && w.tcphTarget && d.forecastTc ? Math.round((d.forecastTc / w.tcphTarget) * 10) / 10 : null))

  return (
    <div className="rp-body">
      <div className="rp-kpis">
        <div><label>Transaction (TC)</label><b>{fmt(actualFull ? cur!.actualTc : w.forecastTc)}</b>
          <small>{actualFull ? t('thực tế · dự báo {n}', { n: fmt(w.forecastTc) }) : t('dự báo trong giờ mở cửa')}</small></div>
        <div><label>{t('Giờ làm việc')}</label><b>{fmt(working)}h</b><small>Regular + Training {fmt(w.laborHours)}h · NSO {fmt(w.nsoHours)}h</small></div>
        <div><label>{t('Giờ trả lương')}</label><b>{fmt(working + leave)}h</b><small>{t('giờ làm + nghỉ phép {n}h', { n: fmt(leave) })}</small></div>
        <div><label>{t('TCPH (transaction / giờ công)')}</label><b className={w.tcphInTarget === false ? 'rp-bad' : ''}>{fmt(w.weeklyTcph, 2)}</b>
          <small>{t('khung {min}–{max}', { min: fmt(w.tcphMin, 2), max: fmt(w.tcphMax, 2) })}{actualFull && cur?.actualTcph != null ? ` · ${t('thực tế {n}', { n: fmt(cur.actualTcph, 2) })}` : ''}</small></div>
      </div>

      {/* pairs per row: TCPH day / week · TCPH weekdays / weekend · hours day / week · transactions / sales */}
      <div className="rp-grid">
        <ChartCard title={t('TCPH theo ngày')} categories={labels} digits={2} fromZero={false} band={band}
          series={[{ name: t('TCPH theo lịch'), data: days.map((d) => (open(d) ? d.tcph ?? null : null)), color: plh.green }]} />
        <ChartCard title={t('Xu hướng TCPH theo tuần')} categories={trLabels} sel={trSel} digits={2} fromZero={false} band={band}
          series={[
            { name: t('TCPH theo lịch'), data: tr.map((t) => t.tcph ?? null), color: plh.green },
            { name: t('TCPH thực tế'), data: tr.map((t) => t.actualTcph ?? null), color: plh.overText },
          ]} />
        <ChartCard title={t('Xu hướng TCPH ngày thường (Thứ 2 – Thứ 6)')} categories={trLabels} sel={trSel} digits={2} fromZero={false} band={band}
          series={[{ name: t('TCPH ngày thường'), data: tr.map((t) => t.weekdayTcph ?? null), color: plh.green }]} />
        <ChartCard title={t('Xu hướng TCPH cuối tuần (Thứ 7 – Chủ nhật)')} categories={trLabels} sel={trSel} digits={2} fromZero={false} band={band}
          series={[{ name: t('TCPH cuối tuần'), data: tr.map((t) => t.weekendTcph ?? null), color: plh.rust }]} />
        <ChartCard title={t('Giờ làm theo ngày so với cùng ngày tuần trước')} sub={t('Regular + Training · ngân sách = TC dự báo ÷ TCPH target')}
          categories={labels} series={[
            { name: t('Tuần {n}', { n: isoWeek(w.weekStart) }), data: days.map((d) => work(d)), color: plh.green, type: 'bar' },
            { name: t('Tuần trước'), data: days.map((d) => prevByDow.get(dow(d.workDate)) ?? null), color: plh.bar, type: 'bar' },
            { name: t('Ngân sách'), data: budget, color: plh.rust, dashed: true, labels: false },
          ]} />
        <ChartCard title={t('Xu hướng giờ lao động theo tuần')} categories={trLabels} sel={trSel}
          series={[
            { name: t('Giờ theo lịch (Reg + Train)'), data: tr.map((t) => t.laborHours ?? null), color: plh.green },
            { name: 'NSO', data: tr.map((t) => t.nsoHours ?? null), color: plh.barPeak, labels: false },
            { name: t('Trần khung TCPH'), data: tr.map((t) => t.targetHoursMax ?? null), color: plh.rust, dashed: true, labels: false },
          ]} />
        {/* TC / sales: no value labels (two close lines overlapped), y axis fitted to the data, empty weeks trimmed */}
        <ChartCard title={t('Xu hướng transaction theo tuần')} categories={tc.labels} sel={tc.sel} fromZero={false}
          series={[
            { name: t('TC dự báo'), data: tc.series[0], color: plh.green, labels: false },
            { name: t('TC thực tế'), data: tc.series[1], color: plh.overText, labels: false },
          ]} />
        <ChartCard title={t('Xu hướng sales theo tuần (triệu đồng)')} categories={sales.labels} sel={sales.sel} digits={1} fromZero={false}
          series={[
            { name: t('Sales dự báo'), data: sales.series[0], color: plh.green, labels: false },
            { name: t('Sales thực tế'), data: sales.series[1], color: plh.overText, labels: false },
          ]} />
      </div>
    </div>
  )
}
