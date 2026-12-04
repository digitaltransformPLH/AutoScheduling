// Proficiency Chart of the store: SM imports the monthly chart (or the template with "Mã NV"), or edits one employee.
// The engine uses it to check that every hour has level-3 staff on the mandatory stations (check + warnings only).
import { DownloadOutlined, EditOutlined, UploadOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, DatePicker, Empty, Form, Modal, Select, Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { PermissionCodes } from '../../../shared/api/types'
import { PageLoading } from '../../../shared/components/PageLoading'
import { useAuth } from '../../auth/AuthContext'
import type { ProficiencyImportResult, ProficiencyRow, UpdateProficiency } from '../api/proficiency'
import { STATIONS, importProficiency, listProficiency, templateUrl, updateProficiency } from '../api/proficiency'
import { StoreWeekPicker } from '../components/StoreWeekPicker'
import { useUrlFilters } from '../lib/useUrlFilters'

const Level = ({ v }: { v?: number | null }) =>
  v ? <span className={`lv lv-${v}`}>{v}</span> : <span className="lv lv-none">–</span>

export function ProficiencyPage() {
  const { message } = App.useApp()
  const [{ store }] = useUrlFilters()
  const qc = useQueryClient()
  const { hasPermission } = useAuth()
  const canManage = hasPermission(PermissionCodes.EmployeeManage)
  const fileRef = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<ProficiencyImportResult | null>(null)
  const [editing, setEditing] = useState<ProficiencyRow | null>(null)
  const [form] = Form.useForm()

  const list = useQuery({
    queryKey: ['proficiency', store],
    queryFn: () => listProficiency(store!),
    enabled: !!store,
  })
  const imp = useMutation({
    mutationFn: (file: File) => importProficiency(store!, file),
    onSuccess: (r) => {
      setResult(r)
      if (!r.errors.length) message.success(`Đã cập nhật ${r.employeesUpdated} nhân viên`)
      qc.invalidateQueries({ queryKey: ['proficiency'] })
    },
    onError: (e) => message.error((e as Error).message),
  })
  const save = useMutation({
    mutationFn: (body: UpdateProficiency) => updateProficiency(editing!.employeeDbId, body),
    onSuccess: () => {
      message.success('Đã lưu')
      setEditing(null)
      qc.invalidateQueries({ queryKey: ['proficiency'] })
    },
    onError: (e) => message.error((e as Error).message),
  })

  const rows = list.data ?? []
  const assessed = rows.filter((r) => STATIONS.some((s) => r[s.key])).length

  const openEdit = (r: ProficiencyRow) => {
    setEditing(r)
    form.setFieldsValue({
      ...Object.fromEntries(STATIONS.map((s) => [s.key, r[s.key] ?? null])),
      assessedOn: r.assessedOn ? dayjs(r.assessedOn) : null,
    })
  }
  const submit = async () => {
    const v = await form.validateFields()
    save.mutate({
      ...Object.fromEntries(STATIONS.map((s) => [s.key, v[s.key] ?? null])),
      assessedOn: v.assessedOn ? (v.assessedOn as dayjs.Dayjs).format('YYYY-MM-DD') : null,
    })
  }

  const columns: ColumnsType<ProficiencyRow> = [
    {
      title: 'Nhân viên', dataIndex: 'employeeName', fixed: 'left', width: 240,
      sorter: (a, b) => a.employeeName.localeCompare(b.employeeName),
      render: (v: string, r) => <><b>{v}</b><div className="roster-emp-meta">{r.employeeId} · {r.position} · {r.employmentType}</div></>,
    },
    ...STATIONS.map((s) => ({
      title: s.label, dataIndex: s.key, key: s.key, align: 'center' as const, width: 110,
      sorter: (a: ProficiencyRow, b: ProficiencyRow) => (a[s.key] ?? 0) - (b[s.key] ?? 0),
      render: (v: number | null) => <Level v={v} />,
    })),
    { title: 'Ngày đánh giá', dataIndex: 'assessedOn', width: 120 },
    { title: 'Cập nhật', dataIndex: 'updatedAt', width: 170, render: (v: string | null, r) => v ? <span title={r.updatedBy ?? ''}>{v}</span> : '—' },
    ...(canManage ? [{
      title: '', key: 'edit', width: 60, render: (_: unknown, r: ProficiencyRow) =>
        <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} />,
    }] : []),
  ]

  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">Bảng kỹ năng theo quầy{store ? ` · Store ${store}` : ''}</div>
          <h1 className="action-title">{list.data ? `${assessed}/${rows.length} nhân viên đã được đánh giá kỹ năng` : 'Kỹ năng nhân viên theo quầy'}</h1>
          <div className="sub">
            Mức 1–3 cho 6 quầy (3 = đạt ISB mức 3) · cập nhật trước ngày 15 hàng tháng · dùng để kiểm tra mỗi giờ có nhân viên mức 3 ở quầy bắt buộc:
            ≥ 6 người thì đủ 6 quầy; &lt; 6 người thì Cashier &gt; Topping &gt; Presenter
          </div>
        </div>
        <StoreWeekPicker showActions={false} showWeek={false} readyOnly={false} />
      </div>
      <Space style={{ marginBottom: 12 }}>
        <Button icon={<DownloadOutlined />} disabled={!store} href={store ? templateUrl(store) : undefined}>Tải file mẫu (có Mã NV)</Button>
        {canManage && (
          <>
            <Button type="primary" icon={<UploadOutlined />} disabled={!store} loading={imp.isPending} onClick={() => fileRef.current?.click()}>
              Nhập bảng kỹ năng
            </Button>
            <input ref={fileRef} type="file" accept=".xlsx,.xlsm" hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) imp.mutate(f); e.target.value = '' }} />
          </>
        )}
      </Space>
      {result && (
        <Alert closable onClose={() => setResult(null)} style={{ marginBottom: 14 }}
          type={result.errors.length ? 'error' : result.unmatched.length ? 'warning' : 'success'} showIcon
          message={result.errors.length
            ? `File có ${result.errors.length} lỗi — chưa ghi dữ liệu nào, sửa file rồi import lại`
            : `Đọc ${result.rowsRead} dòng · cập nhật ${result.employeesUpdated} nhân viên (${result.matchedByName} dòng khớp theo tên) · ${result.unmatched.length} dòng không khớp`}
          description={
            <div style={{ maxHeight: 220, overflow: 'auto' }}>
              {[...result.errors, ...result.unmatched].map((x) => <div key={x}>{x}</div>)}
              {!!result.notInFile.length && <div style={{ marginTop: 6 }}>Không có trong file (giữ nguyên): {result.notInFile.join(', ')}</div>}
            </div>
          } />
      )}
      {list.isLoading ? <PageLoading /> : !rows.length ? (
        <div className="card"><Empty description="Chưa chọn store hoặc store chưa có nhân viên" /></div>
      ) : (
        <div className="card">
          <Table<ProficiencyRow> size="small" rowKey="employeeDbId" columns={columns} dataSource={rows} pagination={false} scroll={{ x: 1100 }} />
        </div>
      )}
      <Modal open={!!editing} title={editing ? `Kỹ năng · ${editing.employeeName}` : ''} onCancel={() => setEditing(null)}
        onOk={submit} okText="Lưu" cancelText="Hủy" confirmLoading={save.isPending} destroyOnHidden>
        <Form form={form} layout="vertical">
          {STATIONS.map((s) => (
            <Form.Item key={s.key} name={s.key} label={s.label} style={{ marginBottom: 10 }}>
              <Select allowClear placeholder="Chưa đánh giá" options={[1, 2, 3].map((n) => ({ value: n, label: `Mức ${n}` }))} />
            </Form.Item>
          ))}
          <Form.Item name="assessedOn" label="Ngày được đánh giá">
            <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </main>
  )
}
