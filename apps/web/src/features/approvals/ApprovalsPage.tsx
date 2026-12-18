// "Phê duyệt": (1) đi hỗ trợ chờ store nhận duyệt, (2) sửa ca tay làm TCPH tuần ra ngoài band chờ AM / OM duyệt.
import { CheckOutlined, CloseOutlined, RollbackOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { App, Button, Empty, Input, Modal, Select, Space, Table, Tabs, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { EmployeeSecondmentListItemDto } from '../../shared/api/types'
import { useAuth } from '../auth/AuthContext'
import {
  EDIT_STATUS, type ScheduleEditRequest, approveScheduleEdit, approveSecondment, cancelScheduleEdit, listPendingSecondments,
  listScheduleEdits, rejectScheduleEdit, rejectSecondment, useApprovalSummary,
} from './api'

type Decision = { kind: 'secondment' | 'edit'; id: number; approve: boolean; title: string }

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const fmtDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const n2 = (v?: number | null) => (v == null ? '—' : v.toFixed(2))

export function ApprovalsPage() {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const { me } = useAuth()
  const summary = useApprovalSummary()
  const s = summary.data
  const [tab, setTab] = useState<string | null>(null)
  const [editStatus, setEditStatus] = useState('Pending')
  const [decision, setDecision] = useState<Decision | null>(null)
  const [note, setNote] = useState('')

  const secQ = useQuery({ queryKey: ['approvals', 'secondments'], queryFn: listPendingSecondments, enabled: !!s?.canApproveSecondments })
  const editQ = useQuery({ queryKey: ['approvals', 'edits', editStatus], queryFn: () => listScheduleEdits({ status: editStatus || undefined }) })

  const decide = useMutation({
    mutationFn: async (d: Decision) => {
      if (d.kind === 'secondment') return d.approve ? approveSecondment(d.id, note) : rejectSecondment(d.id, note)
      return d.approve ? approveScheduleEdit(d.id, note) : rejectScheduleEdit(d.id, note)
    },
    onSuccess: (_, d) => {
      message.success(d.approve ? 'Đã duyệt' : 'Đã từ chối')
      setDecision(null)
      setNote('')
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['employee-secondments'] })
      void qc.invalidateQueries({ queryKey: ['sched'] })
    },
    onError: (e) => message.error((e as Error).message),
  })
  const cancel = useMutation({
    mutationFn: (id: number) => cancelScheduleEdit(id),
    onSuccess: () => { message.success('Đã rút yêu cầu'); void qc.invalidateQueries({ queryKey: ['approvals'] }) },
    onError: (e) => message.error((e as Error).message),
  })

  const secColumns: ColumnsType<EmployeeSecondmentListItemDto> = [
    { title: 'Nhân viên', dataIndex: 'fullName', width: 230, render: (v: string, r) => <><b>{v}</b><div className="roster-emp-meta">{r.employeeNumber}</div></> },
    { title: 'Store gốc (cho mượn)', dataIndex: 'homePlantCode', width: 230, render: (v: string, r) => `${v}${r.homePlantName ? ` · ${r.homePlantName}` : ''}` },
    { title: 'Store nhận', dataIndex: 'receivingStoreCode', width: 200, render: (v: string, r) => `${v}${r.receivingStoreName ? ` · ${r.receivingStoreName}` : ''}` },
    { title: 'Ngày', key: 'dates', width: 170, render: (_, r) => r.startDate === r.endDate ? fmtDate(r.startDate) : `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}` },
    { title: 'Gửi bởi', key: 'by', width: 220, render: (_, r) => <span>{r.decisionBy ?? r.updatedBy}<div className="roster-emp-meta">{r.decisionAt}</div></span> },
    {
      title: '', key: 'act', width: 190, align: 'right', render: (_, r) => (
        <Space size={6}>
          <Button size="small" type="primary" icon={<CheckOutlined />}
            onClick={() => setDecision({ kind: 'secondment', id: r.id, approve: true, title: `Nhận ${r.fullName} ngày ${ddmm(r.startDate)}${r.endDate !== r.startDate ? ` – ${ddmm(r.endDate)}` : ''}` })}>Chấp nhận</Button>
          <Button size="small" danger icon={<CloseOutlined />}
            onClick={() => setDecision({ kind: 'secondment', id: r.id, approve: false, title: `Từ chối ${r.fullName}` })}>Từ chối</Button>
        </Space>
      ),
    },
  ]

  const editColumns: ColumnsType<ScheduleEditRequest> = [
    {
      title: 'Store · tuần', key: 'sw', width: 230, render: (_, r) => (
        <><b>{r.storeCode}</b>{r.storeName ? ` · ${r.storeName}` : ''}
          <div className="roster-emp-meta"><Link to={`/scheduling/roster?store=${r.storeCode}&week=${r.weekStart}`}>Tuần {ddmm(r.weekStart)} – {ddmm(addDays(r.weekStart, 6))}</Link></div></>
      ),
    },
    { title: 'Số ca', dataIndex: 'editCount', width: 70, align: 'center' },
    {
      title: <Tooltip title="Chỉ số của cách tính đang lưu trên lịch, trước → sau khi sửa">TCPH / CPCH</Tooltip>, key: 'tcph', width: 230,
      render: (_, r) => r.demandMethod === 'cpch' ? (
        <span>CPCH {n2(r.cpchBefore)} → <b style={{ color: '#b23a1d' }}>{n2(r.cpchAfter)}</b>
          <div className="roster-emp-meta">band {n2(r.cpchMin)} – {n2(r.cpchMax)} · target {n2(r.cpchTarget)}</div></span>
      ) : (
        <span>TCPH {n2(r.tcphBefore)} → <b style={{ color: '#b23a1d' }}>{n2(r.tcphAfter)}</b>
          <div className="roster-emp-meta">band {n2(r.tcphMin)} – {n2(r.tcphMax)} · target {n2(r.tcphTarget)}</div></span>
      ),
    },
    { title: 'Giờ công', key: 'hours', width: 120, render: (_, r) => `${r.laborHoursBefore ?? '—'} → ${r.laborHoursAfter ?? '—'}` },
    { title: 'Gửi bởi', key: 'by', width: 220, render: (_, r) => <span>{r.requestedBy}<div className="roster-emp-meta">{r.requestedAt}</div></span> },
    {
      title: 'Trạng thái', key: 'st', width: 190, render: (_, r) => {
        const st = EDIT_STATUS[r.status] ?? { label: r.status, color: 'default' }
        return <span><Tag color={st.color}>{st.label}</Tag>{r.decidedBy && <div className="roster-emp-meta">{r.decidedBy} · {r.decidedAt}</div>}
          {r.decisionNote && <div className="roster-emp-meta">“{r.decisionNote}”</div>}</span>
      },
    },
    {
      title: '', key: 'act', width: 190, align: 'right', render: (_, r) => r.status !== 'Pending' ? null : (
        <Space size={6}>
          {s?.canApproveScheduleEdits && <>
            <Button size="small" type="primary" icon={<CheckOutlined />}
              onClick={() => setDecision({ kind: 'edit', id: r.id, approve: true, title: `Duyệt ${r.editCount} ca của store ${r.storeCode}` })}>Duyệt</Button>
            <Button size="small" danger icon={<CloseOutlined />}
              onClick={() => setDecision({ kind: 'edit', id: r.id, approve: false, title: `Từ chối yêu cầu của store ${r.storeCode}` })}>Từ chối</Button>
          </>}
          {!s?.canApproveScheduleEdits && r.requestedBy.toLowerCase() === (me?.email ?? '').toLowerCase() && (
            <Button size="small" icon={<RollbackOutlined />} loading={cancel.isPending} onClick={() => cancel.mutate(r.id)}>Rút yêu cầu</Button>
          )}
        </Space>
      ),
    },
  ]

  const items = [
    ...(s?.canApproveSecondments ? [{
      key: 'secondments', label: `Đi hỗ trợ chờ nhận${s.secondments ? ` (${s.secondments})` : ''}`,
      children: (
        <div className="card">
          <Table<EmployeeSecondmentListItemDto> size="small" rowKey="id" columns={secColumns} dataSource={secQ.data ?? []}
            loading={secQ.isFetching} pagination={false} scroll={{ x: 1200 }}
            locale={{ emptyText: <Empty description="Không có nhân viên nào chờ store bạn nhận" /> }} />
        </div>
      ),
    }] : []),
    {
      key: 'edits', label: `Sửa lịch ngoài band TCPH${s?.canApproveScheduleEdits ? (s.scheduleEdits ? ` (${s.scheduleEdits})` : '') : s?.myRequests ? ` (${s.myRequests})` : ''}`,
      children: (
        <>
          <div className="input-toolbar">
            <span className="input-hint">
              {s?.canApproveScheduleEdits
                ? 'SM sửa ca làm TCPH tuần ra ngoài band (target ± 5%) và xa target hơn: lịch chỉ đổi khi bạn duyệt'
                : 'Yêu cầu sửa ca của bạn đang chờ AM / OM duyệt (TCPH tuần ngoài band target ± 5%)'}
            </span>
            <Select style={{ width: 200 }} value={editStatus} onChange={setEditStatus}
              options={[{ value: 'Pending', label: 'Chờ duyệt' }, { value: '', label: 'Tất cả' }, ...['Approved', 'Rejected', 'Cancelled', 'Superseded'].map((k) => ({ value: k, label: EDIT_STATUS[k].label }))]} />
          </div>
          <div className="card">
            <Table<ScheduleEditRequest> size="small" rowKey="id" columns={editColumns} dataSource={editQ.data ?? []}
              loading={editQ.isFetching} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 1250 }}
              locale={{ emptyText: <Empty description="Không có yêu cầu" /> }}
              expandable={{
                expandedRowRender: (r) => (
                  <div style={{ padding: '4px 8px' }}>
                    {r.requestNote && <div style={{ marginBottom: 6 }}>Lý do: “{r.requestNote}”</div>}
                    <Table size="small" rowKey={(x) => `${x.employeeId}-${x.workDate}`} pagination={false} dataSource={r.edits}
                      columns={[
                        { title: 'Ngày', dataIndex: 'workDate', width: 90, render: ddmm },
                        { title: 'Nhân viên', dataIndex: 'employeeName', width: 240 },
                        { title: 'Đang là', dataIndex: 'oldValue', width: 160 },
                        { title: 'Đổi thành', dataIndex: 'newValue', width: 160, render: (v: string) => <b>{v}</b> },
                        { title: 'Lý do sửa', dataIndex: 'reasonLabel', width: 220, render: (v?: string | null) => v ?? '—' },
                        { title: 'Ghi chú', dataIndex: 'note' },
                      ]} />
                  </div>
                ),
              }} />
          </div>
        </>
      ),
    },
  ]

  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">Phê duyệt</div>
          <h1 className="action-title">
            {s ? `${(s.canApproveSecondments ? s.secondments : 0) + (s.canApproveScheduleEdits ? s.scheduleEdits : 0)} việc chờ bạn duyệt` : 'Phê duyệt'}
          </h1>
          <div className="sub">
            Đi hỗ trợ: store gốc cho mượn → store nhận chấp nhận thì điều động mới có hiệu lực (engine mới xếp) · Sửa ca tay làm TCPH tuần
            ngoài band → AM / OM duyệt mới lưu
          </div>
        </div>
      </div>
      <Tabs activeKey={tab ?? items[0]?.key} onChange={setTab} items={items} />

      <Modal open={!!decision} title={decision?.title} onCancel={() => { setDecision(null); setNote('') }}
        okText={decision?.approve ? 'Duyệt' : 'Từ chối'} okButtonProps={{ danger: !decision?.approve }} cancelText="Đóng"
        confirmLoading={decide.isPending} onOk={() => decision && decide.mutate(decision)} destroyOnHidden>
        {decision?.kind === 'edit' && decision.approve && (
          <div className="input-hint" style={{ marginBottom: 8 }}>Các ca được lưu vào lịch như SM đã sửa (người sửa = SM gửi yêu cầu).</div>
        )}
        {decision?.kind === 'secondment' && decision.approve && (
          <div className="input-hint" style={{ marginBottom: 8 }}>Sau khi nhận, lịch của 2 store sẽ báo "cần cập nhật": bấm "Cập nhật lịch" để xếp ca.</div>
        )}
        <Input.TextArea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder={decision?.approve ? 'Ghi chú (không bắt buộc)' : 'Lý do từ chối'} />
      </Modal>
    </main>
  )
}

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
