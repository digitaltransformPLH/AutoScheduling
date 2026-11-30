// Tracking giờ công mượn: hours lent to / borrowed from other stores in the selected week.
// The hours of a secondment day belong to the receiving store; they come from that store's roster.
import { Alert, Empty, Segmented, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import { PageLoading } from '../../../shared/components/PageLoading'
import type { SecondmentHoursRow } from '../api/client'
import { useSecondmentHours } from '../api/hooks'
import { StoreWeekPicker } from '../components/StoreWeekPicker'
import { addDays, ddmm, fmt, isoWeek } from '../lib/format'
import { useUrlFilters } from '../lib/useUrlFilters'

export function SecondmentHoursPage() {
  const [{ store, week }] = useUrlFilters()
  const q = useSecondmentHours(store, week)
  const [dir, setDir] = useState<string>('Tất cả')
  const data = q.data
  const rows = (data?.rows ?? []).filter((r) => dir === 'Tất cả' || r.direction === dir)
  const pending = (data?.rows ?? []).filter((r) => !r.receivingScheduled).length

  const columns: ColumnsType<SecondmentHoursRow> = [
    { title: 'Ngày', dataIndex: 'workDate', width: 110, render: (v: string, r) => `${r.weekday} ${ddmm(v)}` },
    {
      title: 'Loại', dataIndex: 'direction', width: 100,
      render: (v: string) => <Tag color={v === 'Cho mượn' ? 'orange' : 'blue'}>{v}</Tag>,
    },
    { title: 'Nhân viên', dataIndex: 'employeeName', render: (v: string, r) => <><b>{v}</b><div className="roster-emp-meta">{r.employeeId} · {r.position} · {r.employmentType}</div></> },
    { title: 'Store gốc', dataIndex: 'homeStore', width: 90 },
    { title: 'Store nhận', dataIndex: 'receivingStore', width: 95 },
    {
      title: 'Ca ở store nhận', key: 'shift', width: 170,
      render: (_, r) => !r.receivingScheduled
        ? <Tag>Store nhận chưa có lịch</Tag>
        : r.receivingDayType === 'Làm' ? `${r.startTime}–${r.endTime} · ${r.shiftCode ?? ''}` : (r.receivingDayType ?? '—'),
    },
    { title: 'Giờ công', dataIndex: 'hours', width: 90, align: 'right', render: (v: number) => <b>{fmt(v, 1)}</b> },
  ]

  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">Tracking giờ công mượn · {week ? `Tuần ${isoWeek(week)} · ${ddmm(week)} – ${ddmm(addDays(week, 6))}` : '—'}{store ? ` · Store ${store}` : ''}</div>
          <h1 className="action-title">
            {data ? `Cho mượn ${fmt(data.lentHours, 1)} giờ (${data.lentDays} ngày-người) · mượn về ${fmt(data.borrowedHours, 1)} giờ (${data.borrowedDays} ngày-người)` : 'Giờ công mượn trong tuần'}
          </h1>
          <div className="sub">Ngày đi hỗ trợ tính giờ công cho store nhận · File 2 chấm công do store gốc của nhân viên upload</div>
        </div>
        <StoreWeekPicker showActions={false} />
      </div>
      {pending > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 14 }}
          message={`${pending} ngày điều động chưa có giờ công vì store nhận chưa tạo lịch tuần này`} />
      )}
      <div style={{ marginBottom: 12 }}>
        <Segmented value={dir} onChange={(v) => setDir(String(v))} options={['Tất cả', 'Cho mượn', 'Mượn về']} />
      </div>
      {q.isLoading ? <PageLoading /> : !rows.length ? (
        <div className="card"><Empty description="Không có điều động nào trong tuần này (hoặc chưa tạo lịch)" /></div>
      ) : (
        <div className="card">
          <Table<SecondmentHoursRow> size="small" rowKey={(r) => `${r.direction}|${r.employeeId}|${r.workDate}`} columns={columns}
            dataSource={rows} pagination={false}
            summary={(rs) => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={6}><b>Tổng</b></Table.Summary.Cell>
                <Table.Summary.Cell index={6} align="right"><b>{fmt(rs.reduce((a, r) => a + r.hours, 0), 1)}</b></Table.Summary.Cell>
              </Table.Summary.Row>
            )} />
        </div>
      )}
    </main>
  )
}
