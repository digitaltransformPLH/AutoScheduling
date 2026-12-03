// "Báo cáo lịch làm việc theo kỳ lương" (like Palexy): hours of each employee of the store in the payroll period 26 -> 25,
// period totals then one column per week. Source: the schedules (sched.ScheduleRoster) or HR attendance.
import { DownloadOutlined } from '@ant-design/icons'
import { Button, Empty, Segmented, Select, Spin, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import type { WorkingTimeCells, WorkingTimeRow } from '../../api/client'
import { useWorkingTime } from '../../api/hooks'
import { addDays, ddmm, fmt, isoWeek } from '../../lib/format'
import { payrollMonthOf } from '../area/WorkingTime'
import { useI18n } from '../../../../shared/i18n/I18nContext'

const DAY_HOURS = 8                 // 1 công = 8h
type Source = 'plan' | 'actual'

function Hrs({ v }: { v?: number | null }) {
  if (v == null) return <span className="wt-none">—</span>
  return <span className="rp-hrs">{fmt(v, v % 1 ? 1 : 0)} <small>({fmt(v / DAY_HOURS, (v / DAY_HOURS) % 1 ? 1 : 0)}d)</small></span>
}

function monthOptions(around: string, t: ReturnType<typeof useI18n>['t']) {
  const [y, m] = around.split('-').map(Number)
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 + 3 - i, 1))
    const yy = d.getUTCFullYear()
    const mm = d.getUTCMonth() + 1
    const prev = new Date(Date.UTC(yy, mm - 2, 26)).toISOString().slice(0, 10)
    return { value: `${yy}-${String(mm).padStart(2, '0')}`, label: t('Kỳ T{m}/{y} · {from} – 25/{mm}', { m: mm, y: yy, from: ddmm(prev), mm: String(mm).padStart(2, '0') }) }
  })
}

const sum = (rows: (WorkingTimeCells | null | undefined)[], n: number): WorkingTimeCells => ({
  paidHours: rows.reduce((a, c) => a + (c?.paidHours ?? 0), 0),
  paidLeaveHours: rows.reduce((a, c) => a + (c?.paidLeaveHours ?? 0), 0),
  workHours: rows.reduce((a, c) => a + (c?.workHours ?? 0), 0),
  otHours: rows.reduce((a, c) => a + (c?.otHours ?? 0), 0),
  coveredDays: 0,
  weekPaidHours: Array.from({ length: n }, (_, i) => {
    const vals = rows.map((c) => c?.weekPaidHours[i]).filter((v): v is number => v != null)
    return vals.length ? vals.reduce((a, v) => a + v, 0) : null
  }),
})

export function PayrollReport({ store, week }: { store: string; week: string }) {
  const { t } = useI18n()
  const [month, setMonth] = useState(() => payrollMonthOf(week))
  const q = useWorkingTime(month, [store], store)
  const report = q.data
  const hasActual = !!report?.rows.some((r) => r.actual)
  const [src, setSrc] = useState<Source>('plan')
  const source: Source = src === 'actual' && !hasActual ? 'plan' : src
  const rows = useMemo(() => (report?.rows ?? []).filter((r) => r[source]), [report, source])
  const nWeeks = report?.weeks.length ?? 0
  const total = useMemo(() => sum(rows.map((r) => r[source]), nWeeks), [rows, source, nWeeks])
  // column of the week shown on the page (weeks are clipped to the period: overlap test)
  const current = report?.weeks.findIndex((w) => week <= w.end.slice(0, 10) && addDays(week, 6) >= w.start.slice(0, 10)) ?? -1

  type Row = { key: string; name: string; c: WorkingTimeCells; total?: boolean }
  const data: Row[] = [
    { key: 'total', name: t('Tổng'), c: total, total: true },
    ...rows.map((r: WorkingTimeRow) => ({ key: r.employeeId ?? r.employeeName ?? '', name: `${r.employeeName ?? r.employeeId} (${r.employmentType ?? '—'})`, c: r[source]! })),
  ]
  const columns: ColumnsType<Row> = [
    { title: t('Nhân viên'), dataIndex: 'name', fixed: 'left', width: 240, render: (v: string, r) => (r.total ? <b>{v}</b> : v) },
    {
      title: report ? t('Kỳ lương T{m}/{y} ({from} – {to})', { m: Number(report.month.slice(5, 7)), y: report.month.slice(0, 4), from: ddmm(report.periodStart), to: ddmm(report.periodEnd) }) : t('Kỳ lương'),
      children: [
        { title: t('Giờ làm được trả lương'), key: 'work', width: 130, align: 'center', render: (_, r) => <Hrs v={r.c.workHours} /> },
        { title: t('Giờ nghỉ có lương'), key: 'leave', width: 120, align: 'center', render: (_, r) => <Hrs v={r.c.paidLeaveHours} /> },
        ...(source === 'actual' ? [{ title: t('Giờ OT'), key: 'ot', width: 100, align: 'center' as const, render: (_: unknown, r: Row) => <Hrs v={r.c.otHours} /> }] : []),
      ],
    },
    ...(report?.weeks ?? []).map((w, i) => ({
      title: <span className={i === current ? 'rp-cur' : ''}>W-{isoWeek(w.start.slice(0, 10))} ({ddmm(w.start)} – {ddmm(w.end)})</span>,
      children: [{ title: <span className={i === current ? 'rp-cur' : ''}>{t('Giờ trả lương')}</span>, key: `w${i}`, width: 130, align: 'center' as const,
        className: i === current ? 'rp-cur-col' : '', render: (_: unknown, r: Row) => <Hrs v={r.c.weekPaidHours[i]} /> }],
    })),
  ]

  const exportCsv = () => {
    if (!report) return
    const head = [t('Nhân viên'), t('Giờ làm được trả lương'), t('Giờ nghỉ có lương'), ...(source === 'actual' ? [t('Giờ OT')] : []),
      ...report.weeks.map((w) => `W-${isoWeek(w.start.slice(0, 10))} ${ddmm(w.start)}-${ddmm(w.end)}`)]
    const lines = data.map((r) => [r.name, r.c.workHours, r.c.paidLeaveHours, ...(source === 'actual' ? [r.c.otHours] : []),
      ...r.c.weekPaidHours.map((v) => v ?? '')])
    const csv = [head, ...lines].map((l) => l.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\r\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `lich-lam-viec_ky-luong_${store}_${report.month}_${source === 'plan' ? 'lich' : 'cham-cong'}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="rp-body">
      <div className="rp-tools">
        <Select style={{ width: 250 }} value={month} options={monthOptions(payrollMonthOf(week), t)} onChange={setMonth} />
        <Segmented value={source} onChange={(v) => setSrc(v as Source)}
          options={[{ value: 'plan', label: t('Theo lịch') }, { value: 'actual', label: t('Chấm công'), disabled: !hasActual }]} />
        <span className="rp-note">{t('1d = 8 giờ · tuần đang xem được tô xanh')}</span>
        <Button icon={<DownloadOutlined />} onClick={exportCsv} disabled={!report || !rows.length} style={{ marginLeft: 'auto' }}>{t('Xuất Excel (.csv)')}</Button>
      </div>
      {q.isLoading ? <Spin /> : !rows.length ? (
        <Empty description={source === 'plan' ? t('Chưa có lịch nào của store trong kỳ lương này') : t('Chưa có chấm công của store trong kỳ lương này')} />
      ) : (
        <Table<Row> size="small" bordered rowKey="key" columns={columns} dataSource={data} pagination={false}
          scroll={{ x: 'max-content', y: 520 }} rowClassName={(r) => (r.total ? 'rp-total' : '')} />
      )}
    </div>
  )
}
