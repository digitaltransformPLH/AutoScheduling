// "Phê duyệt": (1) duyệt lịch: every schedule waits for the AM / OM, (2) đi hỗ trợ chờ store nhận duyệt.
import { CheckOutlined, CloseOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { App, Button, Empty, Input, Modal, Space, Table, Tabs } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import type { EmployeeSecondmentListItemDto } from '../../shared/api/types'
import { approveSecondment, listPendingSecondments, rejectSecondment, useApprovalSummary } from './api'
import { SchedulesTab } from './SchedulesTab'

type Decision = { id: number; approve: boolean; title: string }

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const fmtDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

export function ApprovalsPage() {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const summary = useApprovalSummary()
  const s = summary.data
  const [tab, setTab] = useState<string | null>(null)
  const [decision, setDecision] = useState<Decision | null>(null)
  const [note, setNote] = useState('')

  const secQ = useQuery({ queryKey: ['approvals', 'secondments'], queryFn: listPendingSecondments, enabled: !!s?.canApproveSecondments })

  const decide = useMutation({
    mutationFn: (d: Decision) => (d.approve ? approveSecondment : rejectSecondment)(d.id, note),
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
            onClick={() => setDecision({ id: r.id, approve: true, title: `Nhận ${r.fullName} ngày ${ddmm(r.startDate)}${r.endDate !== r.startDate ? ` – ${ddmm(r.endDate)}` : ''}` })}>Chấp nhận</Button>
          <Button size="small" danger icon={<CloseOutlined />}
            onClick={() => setDecision({ id: r.id, approve: false, title: `Từ chối ${r.fullName}` })}>Từ chối</Button>
        </Space>
      ),
    },
  ]

  const schedulesTab = {
    key: 'schedules', label: `Duyệt lịch${s?.schedules ? ` (${s.schedules}${s.canApproveSchedules ? '' : ' bị trả lại'})` : ''}`,
    children: <SchedulesTab canApprove={!!s?.canApproveSchedules} />,
  }
  const items = !s ? [] : [
    schedulesTab,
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
  ]

  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">Phê duyệt</div>
          <h1 className="action-title">
            {s ? `${(s.canApproveSecondments ? s.secondments : 0) + (s.canApproveSchedules ? s.schedules : 0)} việc chờ bạn duyệt` : 'Phê duyệt'}
          </h1>
          <div className="sub">
            Duyệt lịch: AM / OM duyệt lịch của mọi cửa hàng, dù có sửa ca hay không · Đi hỗ trợ: store gốc cho mượn → store nhận chấp nhận thì điều động mới có hiệu lực (engine mới xếp)
          </div>
        </div>
      </div>
      <Tabs activeKey={tab ?? items[0]?.key} onChange={setTab} items={items} />

      <Modal open={!!decision} title={decision?.title} onCancel={() => { setDecision(null); setNote('') }}
        okText={decision?.approve ? 'Duyệt' : 'Từ chối'} okButtonProps={{ danger: !decision?.approve }} cancelText="Đóng"
        confirmLoading={decide.isPending} onOk={() => decision && decide.mutate(decision)} destroyOnHidden>
        {decision?.approve && (
          <div className="input-hint" style={{ marginBottom: 8 }}>Sau khi nhận, lịch của 2 store sẽ báo "cần cập nhật": bấm "Cập nhật lịch" để xếp ca.</div>
        )}
        <Input.TextArea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder={decision?.approve ? 'Ghi chú (không bắt buộc)' : 'Lý do từ chối'} />
      </Modal>
    </main>
  )
}
