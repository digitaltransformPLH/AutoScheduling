// "Duyệt lịch": every schedule of the user's stores (this week and later), edited or not, inside or outside the CPCH target.
import { CheckOutlined, RollbackOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { Button, Empty, Select, Space, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fmt } from '../scheduling/lib/format'
import { CPCH_MAX, CPCH_MIN } from '../scheduling/lib/report'
import { SCHEDULE_STATUS, type ScheduleApproval, listScheduleApprovals } from './api'
import { type ScheduleDecision, ScheduleDecisionModal } from './ScheduleDecisionModal'

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const keyOf = (r: ScheduleApproval) => `${r.storeCode}|${r.weekStart}`
const sunday = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 6)
  return d.toISOString().slice(0, 10)
}

const pct = (v?: number | null) => (v == null ? '—' : `${fmt(v, 1)}%`)
/** "lịch / target": target of the store by ISB, acceptable range (CPCH 8-10) below; red only outside the range */
const Pair = ({ a, b, own, out }: { a: string; b: string; own?: string | null; out: boolean }) => (
  <span><b className={out ? 'approval-out' : ''}>{a}</b>{own && <div className="roster-emp-meta approval-own">target {own}</div>}
    <div className="roster-emp-meta">{own ? 'chấp nhận' : 'target'} {b}</div></span>
)

export function SchedulesTab({ canApprove }: { canApprove: boolean }) {
  const [status, setStatus] = useState(canApprove ? 'Pending' : '')
  const [picked, setPicked] = useState<string[]>([])
  const [decision, setDecision] = useState<ScheduleDecision | null>(null)
  const q = useQuery({ queryKey: ['approvals', 'schedules', status], queryFn: () => listScheduleApprovals({ status: status || undefined }) })
  const rows = q.data ?? []
  const selected = rows.filter((r) => picked.includes(keyOf(r)))

  const columns: ColumnsType<ScheduleApproval> = [
    {
      title: 'Store · tuần', key: 'sw', width: 180, fixed: 'left', render: (_, r) => (
        <><b>{r.storeCode}</b>{r.storeName ? ` · ${r.storeName}` : ''}
          <div className="roster-emp-meta"><Link to={`/scheduling/roster?store=${r.storeCode}&week=${r.weekStart}`}>Xem lịch tuần {ddmm(r.weekStart)} – {ddmm(sunday(r.weekStart))}</Link></div></>
      ),
    },
    {
      title: <Tooltip title="Giờ công theo lịch (gồm Training, không gồm NSO) / target = số ly dự báo ÷ CPCH target. Khoảng chấp nhận = số ly ÷ 10 đến ÷ 8">Giờ công lịch / target</Tooltip>, key: 'hours', width: 112, align: 'right',
      render: (_, r) => {
        const lo = r.demandMethod === 'cpch' && r.forecastCups ? r.forecastCups / CPCH_MAX : null
        const hi = r.demandMethod === 'cpch' && r.forecastCups ? r.forecastCups / CPCH_MIN : null
        const h = r.regularHours
        return <Pair a={`${fmt(h, 0)}h`} b={lo == null ? '—' : `${fmt(lo, 0)}–${fmt(hi, 0)}h`}
          own={lo != null && r.forecastCups && r.cpchTarget && r.storeIsb != null ? `${fmt(r.forecastCups / r.cpchTarget, 0)}h` : null} out={h != null && lo != null && hi != null && (h < lo - 1e-9 || h > hi + 1e-9)} />
      },
    },
    {
      title: <Tooltip title="Số ly dự báo ÷ giờ công. Target theo ISB của cửa hàng, khoảng chấp nhận 8–10">CPCH lịch / target</Tooltip>, dataIndex: 'cpch', width: 132, align: 'right',
      render: (v: number | null | undefined, r) => <Pair a={fmt(v, 2)} b={`${CPCH_MIN}–${CPCH_MAX}`}
        own={r.cpchTarget != null && r.storeIsb != null ? `${fmt(r.cpchTarget, 2)} (ISB ${fmt(r.storeIsb, 2)})` : null} out={v != null && (v < CPCH_MIN - 1e-9 || v > CPCH_MAX + 1e-9)} />,
    },
    { title: <Tooltip title="Chi phí nhân sự ước tính ÷ sales dự báo">COL %</Tooltip>, dataIndex: 'colPct', width: 66, align: 'right', render: pct },
    {
      title: <Tooltip title="Giờ làm theo lịch, FT gồm quản lý, không gồm NSO">Giờ công FT / PT</Tooltip>, key: 'ftpt', width: 112, align: 'right',
      render: (_, r) => (r.ftHours == null ? '—' : `${fmt(r.ftHours, 0)}h / ${fmt(r.ptHours, 0)}h`),
    },
    {
      title: '% giờ dư người', dataIndex: 'overPct', width: 78, align: 'right',
      render: (v: number | null | undefined, r) => <Tooltip title={v == null ? '' : `${fmt(r.overHours, 1)} giờ-người xếp vượt số cần`}>{pct(v)}</Tooltip>,
    },
    {
      title: '% giờ thiếu người', dataIndex: 'underPct', width: 80, align: 'right',
      render: (v: number | null | undefined, r) => <Tooltip title={v == null ? '' : `${fmt(r.underHours, 1)} giờ-người còn thiếu so với số cần`}>{pct(v)}</Tooltip>,
    },
    {
      title: <Tooltip title="Số giờ mở cửa không có quản lý (MOD) trong ca">Giờ thiếu quản lý</Tooltip>, dataIndex: 'hoursWithoutManager', width: 80, align: 'right',
      render: (v?: number | null) => (v == null ? '—' : <span className={v > 0 ? 'approval-out' : ''}>{fmt(v)}h</span>),
    },
    { title: 'Tạo bởi', key: 'by', width: 140, render: (_, r) => <span>{r.createdBy ?? '—'}<div className="roster-emp-meta">{r.createdAt}</div></span> },
    {
      title: 'Trạng thái', key: 'st', width: 160, render: (_, r) => {
        const st = SCHEDULE_STATUS[r.status] ?? { label: r.status, color: 'default' }
        return <span><Tag color={st.color}>{st.label}</Tag>
          {r.decidedBy && <div className="roster-emp-meta" style={{ whiteSpace: 'normal' }}>{r.status === 'Pending' ? 'Đổi sau khi xử lý: ' : ''}{r.decidedBy} · {r.decidedAt}</div>}
          {r.decisionNote && <div className="roster-emp-meta" style={{ whiteSpace: 'normal' }}>“{r.decisionNote}”</div>}</span>
      },
    },
    ...(canApprove ? [{
      title: '', key: 'act', width: 170, align: 'right' as const, fixed: 'right' as const, render: (_: unknown, r: ScheduleApproval) => (
        <Space size={6}>
          {r.status !== 'Approved' && <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => setDecision({ approve: true, items: [r] })}>Duyệt</Button>}
          {r.status !== 'Returned' && <Button size="small" icon={<RollbackOutlined />} onClick={() => setDecision({ approve: false, items: [r] })}>Trả lại</Button>}
        </Space>
      ),
    }] : []),
  ]

  return (
    <>
      <div className="input-toolbar">
        <span className="input-hint">
          {canApprove
            ? 'Mọi lịch từ tuần này trở đi, dù có sửa ca hay không. Lịch đổi sau khi duyệt sẽ quay lại chờ duyệt'
            : 'Lịch của cửa hàng từ tuần này trở đi. AM trả lại thì sửa theo lý do rồi lưu, lịch tự chuyển về chờ duyệt'}
        </span>
        <Space>
          {canApprove && (
            <Button type="primary" icon={<CheckOutlined />} disabled={!selected.length}
              onClick={() => setDecision({ approve: true, items: selected })}>Duyệt lịch đã chọn{selected.length ? ` (${selected.length})` : ''}</Button>
          )}
          <Select style={{ width: 170 }} value={status} onChange={(v) => { setStatus(v); setPicked([]) }}
            options={[{ value: '', label: 'Tất cả' }, ...Object.entries(SCHEDULE_STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
        </Space>
      </div>
      <div className="card">
        <Table<ScheduleApproval> size="small" rowKey={keyOf} columns={columns} dataSource={rows} loading={q.isFetching}
          pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 1340 }}
          rowSelection={canApprove ? {
            selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]),
            getCheckboxProps: (r) => ({ disabled: r.status === 'Approved' }),
          } : undefined}
          locale={{ emptyText: <Empty description={status === 'Pending' ? 'Không có lịch nào chờ duyệt' : 'Không có lịch'} /> }} />
      </div>
      <ScheduleDecisionModal decision={decision} onClose={() => setDecision(null)} onDone={() => setPicked([])} />
    </>
  )
}
