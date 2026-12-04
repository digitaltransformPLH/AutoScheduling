// "Báo cáo đánh giá ngân sách" of one store-week (like Palexy): budget hours (forecast TC / TCPH target) vs scheduled hours
// per day, non-coverage, paid leave, hours by group, then pass / fail checks (charts: tab Xu hướng chung).
import { CheckCircleFilled, CloseCircleFilled } from '@ant-design/icons'
import { Table } from 'antd'
import type { ReactNode } from 'react'
import type { Overview } from '../../api/client'
import { ddmm, fmt } from '../../lib/format'
import { GROUPS, groupOf } from '../../lib/rosterBoard'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = { store: string; ov: Overview }

// TCPH hours = Regular only (NSO / Training outside TCPH, 04-Dec-2026)
const work = (d?: { regularHours?: number | null }) => d?.regularHours ?? 0

function Diff({ budget, schedule }: { budget: number; schedule: number }) {
  const diff = budget - schedule
  const pct = budget ? (100 * Math.abs(diff)) / budget : 0
  const cls = Math.abs(diff) < 0.05 ? '' : diff > 0 ? 'under' : 'over'
  return (
    <span className={`rp-diff ${cls}`}>
      <b>{fmt(diff, 1)}</b>
      <small>{cls === 'over' ? '↑' : cls === 'under' ? '↓' : ''} {fmt(pct, 1)}%</small>
    </span>
  )
}

function Check({ ok, title, children }: { ok: boolean; title: ReactNode; children?: ReactNode }) {
  return (
    <div className={`rp-check ${ok ? 'ok' : 'bad'}`}>
      <div className="rp-check-h">{ok ? <CheckCircleFilled /> : <CloseCircleFilled />}<b>{title}</b></div>
      {children && <div className="rp-check-b">{children}</div>}
    </div>
  )
}

export function BudgetReport({ store, ov }: Props) {
  const { t } = useI18n()
  const w = ov.week
  const target = w.tcphTarget ?? null
  const days = ov.days
  const open = (d: (typeof days)[number]) => d.dayStatus === 'Mở cửa'
  const budget = days.map((d) => (open(d) && target && d.forecastTc ? d.forecastTc / target : 0))
  const schedule = days.map((d) => work(d))
  const leaveBy = (date: string) => ov.roster.filter((r) => r.workDate === date && r.dayType === 'Nghỉ phép').reduce((a, r) => a + r.hours, 0)
  const leave = days.map((d) => leaveBy(d.workDate))
  const nonCov = days.map((d) => d.missingStaffHours ?? 0)
  const nso = days.map((d) => (d.nsoHours ?? 0) + (d.trainingHours ?? 0))    // NSO Training: outside TCPH
  const sumOf = (xs: number[]) => xs.reduce((a, v) => a + v, 0)
  const tBudget = sumOf(budget)
  const tSchedule = sumOf(schedule)
  const tLeave = sumOf(leave)
  const tNso = sumOf(nso)
  const bandMax = sumOf(days.map((d) => d.targetHoursMax ?? 0))

  // hours by group (Manager / FT / PT / NSO Training / Hỗ trợ) per day, from the roster
  const byGroup = GROUPS.map((g) => ({
    key: g.key, label: t(g.label),
    v: days.map((d) => ov.roster.filter((r) => r.workDate === d.workDate && r.dayType === 'Làm' && groupOf(r, store) === g.key)
      .reduce((a, r) => a + r.hours, 0)),
  }))

  type Row = { key: string; label: string; cells: ReactNode[]; total: ReactNode; strong?: boolean }
  const num = (v: number, d = 1) => fmt(v, v % 1 ? d : 0)
  const rows: Row[] = [
    { key: 'b', label: t('Ngân sách giờ (TC dự báo ÷ TCPH target)'), cells: budget.map((v) => num(v)), total: num(tBudget), strong: true },
    { key: 's', label: t('Giờ theo lịch (Regular)'), cells: schedule.map((v) => num(v)), total: num(tSchedule), strong: true },
    { key: 'd', label: t('Ngân sách − lịch'), cells: budget.map((b, i) => <Diff key={i} budget={b} schedule={schedule[i]} />),
      total: <Diff budget={tBudget} schedule={tSchedule} /> },
    { key: 'n', label: t('Giờ thiếu người (non-coverage)'), cells: nonCov.map((v) => <span className={v ? 'rp-bad' : ''}>{num(v)}</span>),
      total: <span className={sumOf(nonCov) ? 'rp-bad' : ''}>{num(sumOf(nonCov))}</span> },
    { key: 'l', label: t('Nghỉ phép có lương'), cells: leave.map((v) => num(v)), total: num(tLeave) },
  ]
  const groupRows: Row[] = byGroup.map((g) => ({ key: g.key, label: g.label, cells: g.v.map((v) => num(v)), total: num(sumOf(g.v)) }))
  const dayCols = (title: string) => [
    { title, dataIndex: 'label', width: 250, fixed: 'left' as const, render: (v: string, r: Row) => (r.strong ? <b>{v}</b> : v) },
    ...days.map((d, i) => ({
      title: <span className="rp-dayh">{t(d.weekday)}<small>{ddmm(d.workDate)}</small></span>, key: d.workDate, align: 'center' as const, width: 92,
      render: (_: unknown, r: Row) => r.cells[i],
    })),
    { title: t('Tổng'), key: 'total', align: 'center' as const, width: 100, render: (_: unknown, r: Row) => <b>{r.total}</b> },
  ]

  // checks
  const tcph = w.weeklyTcph ?? null
  const tcphOk = tcph != null && (w.tcphMin == null || tcph >= w.tcphMin - 1e-9)
  const budgetOk = tSchedule <= Math.max(tBudget, bandMax) + 0.05
  const gapHours = ov.hourly.filter((h) => h.missingStaff > 0)
  const errors = ov.issues.filter((i) => i.severity === 'Lỗi')

  return (
    <div className="rp-body">
      <div className="rp-kpis">
        <div><label>{t('Giờ làm việc')}</label><b>{num(tSchedule + tNso)}h</b><small>Regular {num(tSchedule)}h · NSO Training {num(tNso)}h</small></div>
        <div><label>{t('Giờ trả lương')}</label><b>{num(tSchedule + tNso + tLeave)}h</b><small>{t('giờ làm + nghỉ phép')}</small></div>
        <div><label>{t('Nghỉ phép và khác')}</label><b>{num(tLeave)}h</b></div>
        <div><label>TCPH</label><b className={tcphOk ? '' : 'rp-bad'}>{fmt(tcph, 2)}</b><small>{t('khung {min}–{max} · target {target}', { min: fmt(w.tcphMin, 2), max: fmt(w.tcphMax, 2), target: fmt(target, 2) })}</small></div>
      </div>

      <div className="card">
        <div className="card-title">{t('Chi tiết ngân sách và lịch làm việc')}</div>
        <Table<Row> size="small" bordered pagination={false} rowKey="key" columns={dayCols('')} dataSource={rows} scroll={{ x: 'max-content' }} />
      </div>
      <div className="card">
        <div className="card-title">{t('Giờ làm theo lịch theo nhóm nhân viên')}</div>
        <Table<Row> size="small" bordered pagination={false} rowKey="key" columns={dayCols(t('Nhóm'))} dataSource={groupRows} scroll={{ x: 'max-content' }} />
      </div>

      <div className="rp-checks">
        <Check ok={budgetOk} title={budgetOk ? t('Giờ làm việc trong phạm vi ngân sách') : t('Giờ làm việc vượt ngân sách')}>
          {t('{hours}h {op} ngân sách {budget}h (trần theo khung TCPH {cap}h)', { hours: num(tSchedule), op: budgetOk ? '≤' : '>', budget: num(tBudget), cap: num(bandMax) })}
        </Check>
        <Check ok={tcphOk} title={tcphOk ? t('TCPH đạt mức tối thiểu') : t('TCPH thấp hơn mức tối thiểu')}>
          TCPH {fmt(tcph, 2)} {tcphOk ? '≥' : '<'} {fmt(w.tcphMin, 2)}
        </Check>
        <Check ok={!gapHours.length} title={gapHours.length ? t('{n} giờ thiếu người so với nhu cầu', { n: gapHours.length }) : t('Đủ người theo giờ')}>
          {gapHours.length ? gapHours.slice(0, 6).map((h) => t('{day} {date} {slot}: thiếu {n}', { day: t(h.weekday), date: ddmm(h.workDate), slot: h.timeSlot, n: h.missingStaff })).join(' · ')
            + (gapHours.length > 6 ? ' …' : '') : t('Không có vi phạm')}
        </Check>
        <Check ok={!errors.length} title={errors.length ? t('{n} vi phạm quy định giờ làm', { n: errors.length }) : t('Tuân thủ quy định giờ làm')}>
          {errors.length ? <ul>{errors.slice(0, 6).map((e, i) => <li key={i}>{e.message}</li>)}</ul> : t('Không có vi phạm')}
        </Check>
      </div>
    </div>
  )
}
